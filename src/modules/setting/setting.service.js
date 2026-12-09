const Setting = require('./setting.model');
const topAnnouncementService = require('../topAnnouncement/topAnnouncement.service');

const STOREFRONT_SETTING_FIELDS =
  '-_id selectedFrontend seasonalEffect businessDetails.companyName businessDetails.emailAddress businessDetails.mobileNumber businessDetails.storeAddress businessDetails.playStoreUrl businessDetails.appStoreUrl businessDetails.googleReviewUrl businessDetails.trustpilotReviewUrl businessDetails.manufacturer businessDetails.countryOfOrigin logoImage.url mobileLogoImage.url certificateImage.url loginModalImage.url trustBadges.title trustBadges.image.url trustBadges.order themeColors socialProof socialMedia topAnnouncement featureFlags featuredIn happyClients footerLinks footerConfig';

const DEFAULT_FOOTER_CONFIG = {
  brandTitle: 'Explore',
  supportTitle: 'Customer Care',
  categoriesTitle: 'Categories',
  policiesTitle: 'Our Policies',
  tagline: 'Fine lab-grown & natural diamond jewellery crafted with ethical precision.',
  showCategories: true,
  showContactInfo: true,
  showSocialLinks: true,
  showNewsletter: true,
  showAppLinks: true,
  showPaymentBadges: true,
  copyrightText: '',
};

const normalizeFooterLinksColumn = (links = [], { activeOnly = false } = {}) =>
  (Array.isArray(links) ? links : [])
    .filter((item) => {
      if (!item || !String(item.name || '').trim() || !String(item.path || '').trim()) {
        return false;
      }
      return activeOnly ? item.status !== 'inactive' : true;
    })
    .map((item) => ({
      name: String(item.name).trim(),
      path: String(item.path).trim(),
      status: item.status === 'inactive' ? 'inactive' : 'active',
    }));

const normalizeFooterLinksPayload = (footerLinks = {}, options = {}) => {
  const result = {};
  if (footerLinks.brand !== undefined || options.includeEmptyColumns) {
    result.brand = normalizeFooterLinksColumn(footerLinks.brand, options);
  }
  if (footerLinks.support !== undefined || options.includeEmptyColumns) {
    result.support = normalizeFooterLinksColumn(footerLinks.support, options);
  }
  if (footerLinks.policies !== undefined || options.includeEmptyColumns) {
    result.policies = normalizeFooterLinksColumn(footerLinks.policies, options);
  }
  return result;
};

class SettingService {
  // ------------------------------- get settings ----------------------------
  async getSettings() {
    let setting = await Setting.findOne({ 'meta.deletedAt': null })
      .populate('currentThemeId', 'name code status description')
      .lean();

    if (!setting) return {};

    // If currentThemeId is not set, initialize it with first available theme
    if (!setting.currentThemeId) {
      try {
        const { Theme } = require('../theme/theme.model');
        const defaultTheme = await Theme.findOne({ 'meta.deletedAt': null }).select('name code description').lean();
        if (defaultTheme) {
          setting.currentThemeId = defaultTheme;
          await Setting.updateOne({ _id: setting._id }, { $set: { currentThemeId: defaultTheme._id } });
        }
      } catch (_) { }
    }

      // Fallback hydration if legacy top-level bankDetails exists
    if (setting.bankDetails && typeof setting.bankDetails === 'object') {
      setting.businessDetails = {
        ...setting.bankDetails,
        ...(setting.businessDetails || {}),
      };
    }

    return setting;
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
    const announcement = announcementRes.status === 'fulfilled' && announcementRes.value
      ? announcementRes.value
      : null;

    return {
      ...setting,
      selectedFrontend: setting.selectedFrontend || 'frontend-a',
      seasonalEffect: {
        enabled: setting.seasonalEffect?.enabled === true,
        type: setting.seasonalEffect?.type || 'snow',
        shape: setting.seasonalEffect?.shape || '',
        presetId: setting.seasonalEffect?.presetId || null,
        customSymbol: setting.seasonalEffect?.customSymbol || '❄',
        customImageUrl: setting.seasonalEffect?.customImageUrl || '',
        intensity: setting.seasonalEffect?.intensity || 'medium',
        speed: setting.seasonalEffect?.speed || 'normal',
        color: setting.seasonalEffect?.color || '#8b77f2',
        scope: 'home',
      },
      footerLinks: normalizeFooterLinksPayload(setting.footerLinks || {}, {
        activeOnly: true,
        includeEmptyColumns: true,
      }),
      footerConfig: {
        ...DEFAULT_FOOTER_CONFIG,
        ...(setting.footerConfig || {}),
        showCategories: setting.footerConfig?.showCategories !== false,
        showContactInfo: setting.footerConfig?.showContactInfo !== false,
        showSocialLinks: setting.footerConfig?.showSocialLinks !== false,
        showNewsletter: setting.footerConfig?.showNewsletter !== false,
        showAppLinks: setting.footerConfig?.showAppLinks !== false,
        showPaymentBadges: setting.footerConfig?.showPaymentBadges !== false,
      },
      featureFlags: {
        showCurrency: setting.featureFlags?.showCurrency !== false,
        showStoreLocator: setting.featureFlags?.showStoreLocator !== false,
        enableRegistrationOtp: setting.featureFlags?.enableRegistrationOtp !== false,
        enableOrderOtp: setting.featureFlags?.enableOrderOtp !== false,
      },
      featuredIn: {
        showOnStorefront: setting.featuredIn?.showOnStorefront !== false,
      },
      happyClients: {
        showOnStorefront: setting.happyClients?.showOnStorefront !== false,
      },
      topAnnouncement: {
        isEnabled: Boolean(announcement?.isEnabled ?? setting.topAnnouncement?.isEnabled),
        autoplayInterval: announcement?.autoplayInterval ?? setting.topAnnouncement?.autoplayInterval ?? 4000,
        displayDirection: announcement?.displayDirection ?? setting.topAnnouncement?.displayDirection ?? 'horizontal',
        items: Array.isArray(announcement?.items) ? announcement.items : [],
      },
    };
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
  async updateSettings(data) {
    if (data.footerLinks && typeof data.footerLinks === 'object') {
      data.footerLinks = normalizeFooterLinksPayload(data.footerLinks);
    }

    // Normalize any legacy bankDetails payloads into businessDetails
    const incomingLegacyBank = data.bankDetails || data.businessDetails?.bankDetails;
    if (incomingLegacyBank && typeof incomingLegacyBank === 'object') {
      data.businessDetails = {
        ...(data.businessDetails || {}),
        ...(incomingLegacyBank.bankName !== undefined ? { bankName: incomingLegacyBank.bankName } : {}),
        ...(incomingLegacyBank.bankAccountNumber !== undefined ? { bankAccountNumber: incomingLegacyBank.bankAccountNumber } : {}),
        ...(incomingLegacyBank.ifscCode !== undefined ? { ifscCode: incomingLegacyBank.ifscCode } : {}),
      };
      delete data.bankDetails;
      delete data.businessDetails.bankDetails;
    }

    let settings = await Setting.findOne({ 'meta.deletedAt': null });
    if (!settings) {
      settings = await Setting.create({
        ...data,
      });
    } else {
      // Cleanly merge nested subdocuments without overwriting untouched sibling fields
      const subdocFields = [
        'socialMedia',
        'socialProof',
        'businessDetails',
        'themeColors',
        'mediaCompression',
        'topAnnouncement',
        'featureFlags',
        'featuredIn',
        'happyClients',
        'footerLinks',
        'footerConfig',
        'newsletter',
        'seasonalEffect',
      ];

      subdocFields.forEach((field) => {
        if (data[field]) {
          settings[field] = {
            ...(settings[field]?.toObject ? settings[field].toObject() : (settings[field] || {})),
            ...data[field],
          };
          settings.markModified(field);
          delete data[field];
        }
      });

      // Flat form field aliases for businessDetails (including monetary settlement bank fields)
      if (
        data.companyName !== undefined ||
        data.emailAddress !== undefined ||
        data.mobileNumber !== undefined ||
        data.storeAddress !== undefined ||
        data.gstCode !== undefined ||
        data.panCode !== undefined ||
        data.playStoreUrl !== undefined ||
        data.appStoreUrl !== undefined ||
        data.googleReviewUrl !== undefined ||
        data.trustpilotReviewUrl !== undefined ||
        data.manufacturer !== undefined ||
        data.countryOfOrigin !== undefined ||
        data.bankName !== undefined ||
        data.bankAccountNumber !== undefined ||
        data.ifscCode !== undefined
      ) {
        settings.businessDetails = {
          ...(settings.businessDetails?.toObject ? settings.businessDetails.toObject() : (settings.businessDetails || {})),
          ...(data.companyName !== undefined ? { companyName: data.companyName } : {}),
          ...(data.emailAddress !== undefined ? { emailAddress: data.emailAddress } : {}),
          ...(data.mobileNumber !== undefined ? { mobileNumber: data.mobileNumber } : {}),
          ...(data.storeAddress !== undefined ? { storeAddress: data.storeAddress } : {}),
          ...(data.gstCode !== undefined ? { gstCode: data.gstCode } : {}),
          ...(data.panCode !== undefined ? { panCode: data.panCode } : {}),
          ...(data.playStoreUrl !== undefined ? { playStoreUrl: data.playStoreUrl } : {}),
          ...(data.appStoreUrl !== undefined ? { appStoreUrl: data.appStoreUrl } : {}),
          ...(data.googleReviewUrl !== undefined ? { googleReviewUrl: data.googleReviewUrl } : {}),
          ...(data.trustpilotReviewUrl !== undefined ? { trustpilotReviewUrl: data.trustpilotReviewUrl } : {}),
          ...(data.manufacturer !== undefined ? { manufacturer: data.manufacturer } : {}),
          ...(data.countryOfOrigin !== undefined ? { countryOfOrigin: data.countryOfOrigin } : {}),
          ...(data.bankName !== undefined ? { bankName: data.bankName } : {}),
          ...(data.bankAccountNumber !== undefined ? { bankAccountNumber: data.bankAccountNumber } : {}),
          ...(data.ifscCode !== undefined ? { ifscCode: data.ifscCode } : {}),
        };
        settings.markModified('businessDetails');
      }

      // Top-level fields (logoImage, mobileLogoImage, certificateImage, loginModalImage, trustBadges, paymentProvider, currentThemeId)
      Object.assign(settings, data);
      await settings.save();
    }

    const updated = await Setting.findById(settings._id)
      .populate('currentThemeId', 'name code status description')
      .lean();

    return updated;
  }
}

module.exports = new SettingService();
