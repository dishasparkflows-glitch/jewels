const Setting = require('./setting.model');
const topAnnouncementService = require('../topAnnouncement/topAnnouncement.service');
const env = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const {
  verifyAdminCredentialsSecret,
  encryptVaultForClient,
  decryptVaultFromClient,
} = require('../../utils/encryption');
const { invalidateTenantCredentialsCache } = require('../../utils/tenantCredentials');
const { invalidateShiprocketToken } = require('../logistics/providers/shiprocketToken.service');
const {
  STOREFRONT_SETTING_FIELDS,
  hydrateFrontendRefs,
  prepareThemeSettingsUpdate,
  normalizeBrandVision,
  mergeBrandVisionUpdate,
  normalizeFooterLinksPayload,
  formatStorefrontLookup,
  mergeSettingSubdocuments,
  buildIntegrationsStatus,
  decryptIntegrationsPayload,
  encryptIntegrationsPayload,
  sanitizeSettingsResponse,
} = require('./setting.utils');

class SettingService {
  // ------------------------------- get settings ----------------------------
  async getSettings() {
    let setting = await Setting.findOne({ 'meta.deletedAt': null })
      .populate('themeId', 'name code status description')
      .lean();

    if (!setting) return {};

    // If themeId is not set, initialize it with first available theme
    if (!setting.themeId) {
      try {
        const { Theme } = require('../theme/theme.model');
        const defaultTheme = await Theme.findOne({ 'meta.deletedAt': null }).select('name code description').lean();
        if (defaultTheme) {
          setting.themeId = defaultTheme;
          await Setting.updateOne({ _id: setting._id }, { $set: { themeId: defaultTheme._id } });
        }
      } catch (_) {}
    }

    await hydrateFrontendRefs(setting);
    return sanitizeSettingsResponse(setting);
  }

  // ------------------------------- get storefront setting lookup ----------------------------
  async getLookup() {
    const [settingRes, announcementRes] = await Promise.allSettled([
      Setting.findOne({ 'meta.deletedAt': null })
        .select(STOREFRONT_SETTING_FIELDS)
        .lean(),
      topAnnouncementService.getPublic(),
    ]);

    const setting = settingRes.status === 'fulfilled' && settingRes.value ? settingRes.value : {};
    await hydrateFrontendRefs(setting);
    const announcement = announcementRes.status === 'fulfilled' && announcementRes.value
      ? announcementRes.value
      : null;

    return formatStorefrontLookup(setting, announcement);
  }

  // ------------------------------- get common settings for bootstrap ----------------------------
  async getCommonSettings() {
    const lookup = await this.getLookup();
    return {
      settings: lookup,
      topAnnouncement: lookup.topAnnouncement || { isEnabled: false, items: [] },
    };
  }

  // ------------------------------- update settings ----------------------------
  async updateSettings(rawData = {}) {
    const data = rawData && typeof rawData === 'object' ? rawData : {};

    // Prevent direct plaintext/unverified writes to encrypted integration credentials
    delete data.integrations;
    delete data.integrationsStatus;
    delete data.selectedFrontend;

    const hadThirdPartyUpdate = Boolean(data.thirdPartyConfig);

    if (data.footerLinks && typeof data.footerLinks === 'object') {
      data.footerLinks = normalizeFooterLinksPayload(data.footerLinks);
    }

    let settings = await Setting.findOne({ 'meta.deletedAt': null });

    const hasThemePayload = Boolean(
      data.themeColors ||
      data.frontendId !== undefined ||
      Array.isArray(data.frontendConfigs)
    );

    if (hasThemePayload) {
      prepareThemeSettingsUpdate(data, settings);
    }

    if (!settings) {
      if (data.brandVision && typeof data.brandVision === 'object') {
        data.brandVision = normalizeBrandVision(data.brandVision);
      }
      settings = await Setting.create({
        ...data,
      });
    } else {
      if (Array.isArray(data.frontendConfigs)) {
        settings.frontendConfigs = data.frontendConfigs;
        settings.markModified('frontendConfigs');
        delete data.frontendConfigs;
      }

      if (data.brandVision && typeof data.brandVision === 'object') {
        settings.brandVision = mergeBrandVisionUpdate(settings.brandVision, data.brandVision);
        settings.markModified('brandVision');
        delete data.brandVision;
      }

      // Cleanly merge nested subdocuments without overwriting untouched sibling fields
      mergeSettingSubdocuments(settings, data);

      // Top-level fields (logoImage, mobileLogoImage, certificateImage, loginModalImage, trustBadges, themeId)
      Object.assign(settings, data);
      await settings.save();
    }

    const updated = await Setting.findById(settings._id)
      .populate('themeId', 'name code status description')
      .lean();

    await hydrateFrontendRefs(updated);

    if (hadThirdPartyUpdate) {
      invalidateTenantCredentialsCache();
      await invalidateShiprocketToken();
    }

    return sanitizeSettingsResponse(updated);
  }

  // ------------------------------- assert credentials admin secret ----------------------------
  assertCredentialsAdminSecret(adminSecret) {
    if (!env.CREDENTIALS_ADMIN_SECRET) {
      throw new ApiError(500, 'CREDENTIALS_ADMIN_SECRET is not configured on the server');
    }
    if (!verifyAdminCredentialsSecret(adminSecret, env.CREDENTIALS_ADMIN_SECRET)) {
      throw new ApiError(403, 'Invalid Admin Secret Key');
    }
  }

  // ------------------------------- unlock encrypted credentials vault ----------------------------
  async unlockCredentialsVault(adminSecret) {
    this.assertCredentialsAdminSecret(adminSecret);

    const setting = await Setting.findOne({ 'meta.deletedAt': null })
      .select('integrations')
      .lean();

    const integrations = setting?.integrations || {};
    const payload = decryptIntegrationsPayload(integrations);

    // Always re-encrypt for browser-side decryption with adminSecret; never return plaintext in API
    const vault = encryptVaultForClient(payload, adminSecret);

    return {
      vault,
      integrationsStatus: buildIntegrationsStatus(integrations),
    };
  }

  // ------------------------------- update encrypted credentials vault ----------------------------
  async updateEncryptedCredentials({ adminSecret, vault }) {
    this.assertCredentialsAdminSecret(adminSecret);

    let decrypted;
    try {
      decrypted = decryptVaultFromClient(vault, adminSecret);
    } catch {
      throw new ApiError(400, 'Unable to decrypt submitted credentials vault payload');
    }

    const encryptedIntegrations = encryptIntegrationsPayload(decrypted);

    let settings = await Setting.findOne({ 'meta.deletedAt': null });
    if (!settings) {
      settings = await Setting.create({
        integrations: encryptedIntegrations,
      });
    } else {
      settings.integrations = encryptedIntegrations;
      settings.markModified('integrations');
      await settings.save();
    }

    invalidateTenantCredentialsCache();
    await invalidateShiprocketToken();

    return {
      integrationsStatus: buildIntegrationsStatus(settings.integrations),
    };
  }
}

module.exports = new SettingService();
