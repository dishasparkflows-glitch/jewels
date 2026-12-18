const mongoose = require('mongoose');
const Setting = require('./setting.model');
const Frontend = require('../frontend/frontend.model');
const topAnnouncementService = require('../topAnnouncement/topAnnouncement.service');
const env = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const {
  encryptToken,
  safeDecryptToken,
  verifyAdminCredentialsSecret,
  encryptVaultForClient,
  decryptVaultFromClient,
} = require('../../utils/encryption');
const { invalidateTenantCredentialsCache } = require('../../utils/tenantCredentials');
const { invalidateShiprocketToken } = require('../logistics/providers/shiprocketToken.service');

const STOREFRONT_SETTING_FIELDS =
  '-_id selectedFrontend selectedFrontendId seasonalEffect businessDetails.companyName businessDetails.emailAddress businessDetails.mobileNumber businessDetails.storeAddress businessDetails.playStoreUrl businessDetails.appStoreUrl businessDetails.googleReviewUrl businessDetails.trustpilotReviewUrl businessDetails.manufacturer businessDetails.countryOfOrigin logoImage.url mobileLogoImage.url certificateImage.url loginModalImage.url trustBadges.title trustBadges.image.url trustBadges.order themeColors frontendConfigs socialProof socialMedia topAnnouncement featureFlags featuredIn happyClients footerLinks footerConfig brandVision';

const THEME_COLOR_KEYS = [
  'topBarBgColor',
  'topBarTextColor',
  'headerBgColor',
  'headerTextColor',
  'navBgColor',
  'navTextColor',
  'megaMenuBgColor',
  'megaMenuTextColor',
  'couponBgColor',
  'couponTextColor',
  'footerBgColor',
  'footerTextColor',
  'homeBgColor',
  'homeTextColor',
  'primaryAccentBgColor',
  'primaryAccentTextColor',
  'sectionBgColor',
  'sectionTextColor',
];

function toValidObjectId(val) {
  if (!val) return null;
  const raw = typeof val === 'object' && val._id ? val._id : val;
  const str = String(raw).trim();
  return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
}

function pickThemeColorValues(src = {}) {
  const out = {};
  THEME_COLOR_KEYS.forEach((key) => {
    if (typeof src?.[key] === 'string' && src[key].trim()) {
      out[key] = src[key].trim();
    }
  });
  return out;
}

async function resolveFrontendMeta({ frontendId, frontendKey } = {}) {
  let resolvedId = toValidObjectId(frontendId);
  let resolvedKey = typeof frontendKey === 'string' ? frontendKey.trim().toLowerCase() : '';
  try {
    if (resolvedId && !resolvedKey) {
      const doc = await Frontend.findById(resolvedId).select('_id key').lean();
      if (doc?.key) resolvedKey = doc.key;
    } else if (!resolvedId && resolvedKey) {
      const doc = await Frontend.findOne({ key: resolvedKey }).select('_id key').lean();
      if (doc?._id) resolvedId = doc._id;
    }
  } catch {
    // Master frontends lookup is optional inside tenant contexts
  }
  return {
    frontendId: resolvedId,
    frontendKey: resolvedKey,
  };
}

function sanitizeFrontendConfigEntry(entry = {}) {
  return {
    frontendId: toValidObjectId(entry.frontendId),
    frontendKey: typeof entry.frontendKey === 'string' ? entry.frontendKey.trim().toLowerCase() : '',
    ...pickThemeColorValues(entry),
  };
}

function upsertFrontendConfig(list = [], activeEntry = {}) {
  const normalized = (Array.isArray(list) ? list : [])
    .map(sanitizeFrontendConfigEntry)
    .filter((item) => item.frontendId || item.frontendKey);

  const next = sanitizeFrontendConfigEntry(activeEntry);
  if (!next.frontendId && !next.frontendKey) return normalized;

  const matchIdx = normalized.findIndex((item) => {
    if (next.frontendId && item.frontendId) {
      return String(item.frontendId) === String(next.frontendId);
    }
    return next.frontendKey && item.frontendKey === next.frontendKey;
  });

  if (matchIdx >= 0) {
    normalized[matchIdx] = { ...normalized[matchIdx], ...next };
  } else {
    normalized.push(next);
  }
  return normalized;
}

const DEFAULT_BRAND_VISION = {
  isEnabled: true,
  showOnAllTemplates: false,
  title: 'Your Vision. Our Craftsmanship',
  description:
    'We Offer Beautifully Crafted Fine Jewelry That Blends Timeless Elegance With Modern Sophistication. Each Piece Is Designed With Care To Mark Life\u2019s Special Occasions And Become Part Of Your Story.',
  titleStyle: {
    fontFamily: 'adelia',
    fontSize: 28,
    fontWeight: '400',
    fontStyle: 'normal',
    textAlign: 'center',
    textTransform: 'none',
    color: '#1a1a1a',
    letterSpacing: 0.5,
    lineHeight: 1.3,
  },
  descriptionStyle: {
    fontFamily: 'inherit',
    fontSize: 16,
    fontWeight: '400',
    fontStyle: 'normal',
    textAlign: 'center',
    textTransform: 'none',
    color: '#6D6D6D',
    letterSpacing: 0.3,
    lineHeight: 1.7,
  },
};

const ALLOWED_VISION_FONTS = new Set([
  'adelia',
  'great-vibes',
  'alex-brush',
  'allura',
  'parisienne',
  'sacramento',
  'pinyon-script',
  'dancing-script',
  'pacifico',
  'satisfy',
  'tangerine',
  'playfair',
  'cormorant',
  'cinzel',
  'cinzel-decorative',
  'bodoni-moda',
  'dm-serif',
  'eb-garamond',
  'lora',
  'merriweather',
  'libre-baskerville',
  'prata',
  'marcellus',
  'unna',
  'italiana',
  'poppins',
  'montserrat',
  'tenor',
  'mulish',
  'plus-jakarta',
  'inter',
  'lato',
  'raleway',
  'jost',
  'dm-sans',
  'josefin',
  'nunito',
  'open-sans',
  'roboto',
  'oswald',
  'inherit',
]);

const ALLOWED_FONT_WEIGHTS = new Set(['300', '400', '500', '600', '700']);
const ALLOWED_ALIGNS = new Set(['left', 'center', 'right', 'justify']);
const ALLOWED_TRANSFORMS = new Set(['none', 'uppercase', 'lowercase', 'capitalize']);
const ALLOWED_VISION_TAGS = new Set([
  'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike',
  'sub', 'sup', 'a', 'ul', 'ol', 'li', 'blockquote', 'font', 'h1', 'h2', 'h3', 'h4',
]);
const ALLOWED_INLINE_CSS_PROPS = new Set([
  'color', 'background-color', 'font-family', 'font-size', 'font-weight',
  'font-style', 'text-decoration', 'text-align', 'letter-spacing', 'line-height',
]);

const clampNumber = (val, min, max, fallback) => {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
};

const sanitizeColorString = (val, fallback) => {
  const str = String(val || '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(str)) return str;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(str)) {
    return str;
  }
  return fallback;
};

const sanitizeStyleAttr = (rawStyle = '') => {
  return String(rawStyle)
    .split(';')
    .map((decl) => {
      const colonIdx = decl.indexOf(':');
      if (colonIdx === -1) return '';
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const value = decl.slice(colonIdx + 1).trim();
      if (!ALLOWED_INLINE_CSS_PROPS.has(prop) || !value) return '';
      if (/url\s*\(|expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding|[<>]/i.test(value)) {
        return '';
      }
      return `${prop}: ${value.replace(/"/g, "'")}`;
    })
    .filter(Boolean)
    .join('; ');
};

const sanitizeBrandVisionHtml = (raw = '') => {
  if (typeof raw !== 'string') return '';
  let html = raw
    .replace(/<(script|style|iframe|object|embed|svg|link|meta|form)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|link|meta|form)[^>]*\/?>/gi, '');

  html = html.replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (full, tagRaw, attrsRaw) => {
    const tag = tagRaw.toLowerCase();
    if (!ALLOWED_VISION_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;

    const safeAttrs = [];
    const attrRegex = /([a-z0-9-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
    let match;
    while ((match = attrRegex.exec(attrsRaw)) !== null) {
      const attrName = match[1].toLowerCase();
      const attrVal = (match[2] ?? match[3] ?? match[4] ?? '').trim();
      if (attrName.startsWith('on')) continue;

      if (attrName === 'style') {
        const cleanedStyle = sanitizeStyleAttr(attrVal);
        if (cleanedStyle) safeAttrs.push(`style="${cleanedStyle}"`);
      } else if (attrName === 'href' && tag === 'a') {
        if (/^(https?:\/\/|\/|mailto:|tel:)/i.test(attrVal)) {
          safeAttrs.push(`href="${attrVal.replace(/"/g, '&quot;')}"`);
        }
      } else if (attrName === 'target' && tag === 'a') {
        if (attrVal === '_blank' || attrVal === '_self') safeAttrs.push(`target="${attrVal}"`);
      } else if (attrName === 'rel' && tag === 'a') {
        safeAttrs.push('rel="noopener noreferrer"');
      } else if (attrName === 'color' && tag === 'font') {
        const col = sanitizeColorString(attrVal, '');
        if (col) safeAttrs.push(`color="${col}"`);
      } else if (attrName === 'face' && tag === 'font') {
        const face = attrVal.replace(/[^a-z0-9\s,'"-]/gi, '');
        if (face) safeAttrs.push(`face="${face.replace(/"/g, "'")}"`);
      } else if (attrName === 'size' && tag === 'font') {
        const sz = clampNumber(attrVal, 1, 7, 3);
        safeAttrs.push(`size="${sz}"`);
      } else if (attrName === 'align') {
        const align = attrVal.toLowerCase();
        if (ALLOWED_ALIGNS.has(align)) safeAttrs.push(`align="${align}"`);
      }
    }

    if (tag === 'a' && !safeAttrs.some((a) => a.startsWith('rel='))) {
      safeAttrs.push('rel="noopener noreferrer"');
    }

    const attrStr = safeAttrs.length ? ` ${safeAttrs.join(' ')}` : '';
    return tag === 'br' ? '<br />' : `<${tag}${attrStr}>`;
  });

  return html.trim();
};

const normalizeTextStyle = (raw = {}, defaults = {}, { isTitle = false } = {}) => {
  const fontFamily = ALLOWED_VISION_FONTS.has(raw?.fontFamily) ? raw.fontFamily : defaults.fontFamily;
  const fontWeight = ALLOWED_FONT_WEIGHTS.has(String(raw?.fontWeight || '')) ? String(raw.fontWeight) : defaults.fontWeight;
  const fontStyle = raw?.fontStyle === 'italic' ? 'italic' : defaults.fontStyle;
  const rawAlign = String(raw?.textAlign || '').toLowerCase();
  const textAlign =
    ALLOWED_ALIGNS.has(rawAlign) && (!isTitle || rawAlign !== 'justify')
      ? rawAlign
      : defaults.textAlign;
  const rawTransform = String(raw?.textTransform || '').toLowerCase();
  const textTransform = ALLOWED_TRANSFORMS.has(rawTransform) ? rawTransform : defaults.textTransform;

  return {
    fontFamily,
    fontSize: clampNumber(raw?.fontSize, isTitle ? 12 : 10, isTitle ? 72 : 36, defaults.fontSize),
    fontWeight,
    fontStyle,
    textAlign,
    textTransform,
    color: sanitizeColorString(raw?.color, defaults.color),
    letterSpacing: clampNumber(raw?.letterSpacing, -2, isTitle ? 12 : 10, defaults.letterSpacing),
    lineHeight: clampNumber(raw?.lineHeight, isTitle ? 0.9 : 1.0, isTitle ? 2.5 : 2.8, defaults.lineHeight),
  };
};

const normalizeBrandVision = (raw = {}) => ({
  isEnabled: raw?.isEnabled !== false,
  showOnAllTemplates: raw?.showOnAllTemplates === true,
  title:
    typeof raw?.title === 'string'
      ? sanitizeBrandVisionHtml(raw.title)
      : DEFAULT_BRAND_VISION.title,
  description:
    typeof raw?.description === 'string'
      ? sanitizeBrandVisionHtml(raw.description)
      : DEFAULT_BRAND_VISION.description,
  titleStyle: normalizeTextStyle(raw?.titleStyle, DEFAULT_BRAND_VISION.titleStyle, { isTitle: true }),
  descriptionStyle: normalizeTextStyle(raw?.descriptionStyle, DEFAULT_BRAND_VISION.descriptionStyle, { isTitle: false }),
});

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

function buildIntegrationsStatus(integrations = {}) {
  const r2 = integrations.cloudflareR2 || {};
  const rp = integrations.payment?.razorpay || {};
  const cc = integrations.payment?.ccavenue || {};
  const go = integrations.googleOAuth || {};
  const sm = integrations.smtp || {};
  const or = integrations.ornate || {};
  const g4 = integrations.ga4 || {};
  const ipi = integrations.ipinfo || {};
  const sr = integrations.shiprocket || {};
  const hasVal = (v) => typeof v === 'string' && v.trim().length > 0;

  return {
    cloudflareR2: {
      configured: Boolean(
        hasVal(r2.accountId) &&
        hasVal(r2.accessKeyId) &&
        hasVal(r2.secretAccessKey) &&
        hasVal(r2.bucketName)
      ),
      hasAccountId: hasVal(r2.accountId),
      hasAccessKeyId: hasVal(r2.accessKeyId),
      hasSecretAccessKey: hasVal(r2.secretAccessKey),
      hasBucketName: hasVal(r2.bucketName),
      hasEndpoint: hasVal(r2.endpoint),
      hasPublicDomain: hasVal(r2.publicDomain),
    },
    payment: {
      razorpay: {
        configured: Boolean(hasVal(rp.keyId) && hasVal(rp.keySecret)),
        hasKeyId: hasVal(rp.keyId),
        hasKeySecret: hasVal(rp.keySecret),
        hasWebhookSecret: hasVal(rp.webhookSecret),
      },
      ccavenue: {
        configured: Boolean(hasVal(cc.merchantId) && hasVal(cc.accessCode) && hasVal(cc.workingKey)),
        hasMerchantId: hasVal(cc.merchantId),
        hasAccessCode: hasVal(cc.accessCode),
        hasWorkingKey: hasVal(cc.workingKey),
        hasEnvironment: hasVal(cc.environment),
        hasUrl: hasVal(cc.url),
      },
    },
    googleOAuth: {
      configured: Boolean(hasVal(go.clientId)),
      hasClientId: hasVal(go.clientId),
      hasClientSecret: hasVal(go.clientSecret),
      hasCallbackUrl: hasVal(go.callbackUrl),
    },
    smtp: {
      configured: Boolean(hasVal(sm.host) && hasVal(sm.user) && hasVal(sm.pass)),
      hasHost: hasVal(sm.host),
      hasPort: hasVal(sm.port),
      hasUser: hasVal(sm.user),
      hasPass: hasVal(sm.pass),
      hasStoreName: hasVal(sm.storeName),
      hasFrom: hasVal(sm.from),
    },
    ornate: {
      configured: Boolean(hasVal(or.baseUrl) && hasVal(or.username) && hasVal(or.password)),
      hasBaseUrl: hasVal(or.baseUrl),
      hasUsername: hasVal(or.username),
      hasPassword: hasVal(or.password),
      hasFtpHost: hasVal(or.ftpHost),
      hasFtpUser: hasVal(or.ftpUser),
      hasFtpPassword: hasVal(or.ftpPassword),
      hasFtpPort: hasVal(or.ftpPort),
      hasTimeout: hasVal(or.timeout),
      hasSyncEnabled: hasVal(or.syncEnabled),
      hasSyncCron: hasVal(or.syncCron),
    },
    ga4: {
      configured: Boolean(hasVal(g4.propertyId) && hasVal(g4.serviceAccountKey)),
      hasPropertyId: hasVal(g4.propertyId),
      hasServiceAccountKey: hasVal(g4.serviceAccountKey),
    },
    ipinfo: {
      configured: Boolean(hasVal(ipi.token)),
      hasToken: hasVal(ipi.token),
    },
    shiprocket: {
      configured: Boolean(hasVal(sr.email) && hasVal(sr.password)),
      hasEmail: hasVal(sr.email),
      hasPassword: hasVal(sr.password),
      hasPickupLocation: hasVal(sr.pickupLocation),
      hasPickupPincode: hasVal(sr.pickupPincode),
      hasMockMode: hasVal(sr.mockMode),
      hasWebhookToken: hasVal(sr.webhookToken),
    },
  };
}

function sanitizeSettingsResponse(setting) {
  if (!setting || typeof setting !== 'object') return setting;
  const { integrations, ...rest } = setting;
  return {
    ...rest,
    integrationsStatus: buildIntegrationsStatus(integrations || {}),
  };
}

function encryptFieldValue(val) {
  const clean = typeof val === 'string' ? val.trim() : '';
  return clean ? encryptToken(clean) : '';
}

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
        showFeaturedIn: setting.featureFlags?.showFeaturedIn !== false,
        showHappyClients: setting.featureFlags?.showHappyClients !== false,
      },
      brandVision: normalizeBrandVision(setting.brandVision || {}),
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
    // Prevent direct plaintext/unverified writes to encrypted integration credentials
    if (data && typeof data === 'object') {
      delete data.integrations;
      delete data.integrationsStatus;
    }

    const hadThirdPartyUpdate = Boolean(data?.thirdPartyConfig);

    if (data.footerLinks && typeof data.footerLinks === 'object') {
      data.footerLinks = normalizeFooterLinksPayload(data.footerLinks);
    }

    let settings = await Setting.findOne({ 'meta.deletedAt': null });

    const hasThemePayload = Boolean(
      data?.themeColors ||
      data?.selectedFrontend ||
      data?.selectedFrontendId !== undefined ||
      Array.isArray(data?.frontendConfigs)
    );

    if (hasThemePayload) {
      const existingThemeColors = settings?.themeColors?.toObject
        ? settings.themeColors.toObject()
        : (settings?.themeColors || {});

      const requestedFrontendId =
        data.themeColors?.frontendId ??
        data.selectedFrontendId ??
        existingThemeColors.frontendId ??
        settings?.selectedFrontendId;
      const requestedFrontendKey =
        data.themeColors?.frontendKey ??
        data.selectedFrontend ??
        existingThemeColors.frontendKey ??
        settings?.selectedFrontend ??
        'frontend-a';

      const { frontendId: resolvedFrontendId, frontendKey: resolvedKey } = await resolveFrontendMeta({
        frontendId: requestedFrontendId,
        frontendKey: requestedFrontendKey,
      });

      const finalFrontendKey = resolvedKey || String(requestedFrontendKey || 'frontend-a').trim().toLowerCase();
      data.selectedFrontend = finalFrontendKey;
      data.selectedFrontendId = resolvedFrontendId;

      if (data.themeColors && typeof data.themeColors === 'object') {
        data.themeColors = {
          ...existingThemeColors,
          ...pickThemeColorValues(data.themeColors),
          frontendId: resolvedFrontendId,
          frontendKey: finalFrontendKey,
        };
      } else if (resolvedFrontendId || finalFrontendKey) {
        data.themeColors = {
          ...existingThemeColors,
          frontendId: resolvedFrontendId,
          frontendKey: finalFrontendKey,
        };
      }

      const incomingConfigs = Array.isArray(data.frontendConfigs)
        ? data.frontendConfigs
        : (Array.isArray(settings?.frontendConfigs) ? settings.frontendConfigs : []);

      data.frontendConfigs = upsertFrontendConfig(incomingConfigs, {
        ...data.themeColors,
        frontendId: resolvedFrontendId,
        frontendKey: finalFrontendKey,
      });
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
        const existingVision = settings.brandVision?.toObject
          ? settings.brandVision.toObject()
          : (settings.brandVision || {});
        settings.brandVision = normalizeBrandVision({
          ...existingVision,
          ...data.brandVision,
          titleStyle: {
            ...(existingVision.titleStyle || {}),
            ...(data.brandVision.titleStyle || {}),
          },
          descriptionStyle: {
            ...(existingVision.descriptionStyle || {}),
            ...(data.brandVision.descriptionStyle || {}),
          },
        });
        settings.markModified('brandVision');
        delete data.brandVision;
      }

      // Cleanly merge nested subdocuments without overwriting untouched sibling fields
      const subdocFields = [
        'socialMedia',
        'socialProof',
        'businessDetails',
        'thirdPartyConfig',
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

      // Top-level fields (logoImage, mobileLogoImage, certificateImage, loginModalImage, trustBadges, currentThemeId)
      Object.assign(settings, data);
      await settings.save();
    }

    const updated = await Setting.findById(settings._id)
      .populate('currentThemeId', 'name code status description')
      .lean();

    if (hadThirdPartyUpdate) {
      invalidateTenantCredentialsCache();
      await invalidateShiprocketToken();
    }

    return sanitizeSettingsResponse(updated);
  }

  // ------------------------------- unlock encrypted credentials vault ----------------------------
  async unlockCredentialsVault(adminSecret) {
    if (!env.CREDENTIALS_ADMIN_SECRET) {
      throw new ApiError(500, 'CREDENTIALS_ADMIN_SECRET is not configured on the server');
    }
    if (!verifyAdminCredentialsSecret(adminSecret, env.CREDENTIALS_ADMIN_SECRET)) {
      throw new ApiError(403, 'Invalid Admin Secret Key');
    }

    const setting = await Setting.findOne({ 'meta.deletedAt': null })
      .select('integrations')
      .lean();

    const integrations = setting?.integrations || {};
    const r2 = integrations.cloudflareR2 || {};
    const rp = integrations.payment?.razorpay || {};
    const cc = integrations.payment?.ccavenue || {};
    const go = integrations.googleOAuth || {};
    const sm = integrations.smtp || {};
    const or = integrations.ornate || {};
    const g4 = integrations.ga4 || {};
    const ipi = integrations.ipinfo || {};
    const sr = integrations.shiprocket || {};

    const payload = {
      cloudflareR2: {
        accountId: safeDecryptToken(r2.accountId),
        accessKeyId: safeDecryptToken(r2.accessKeyId),
        secretAccessKey: safeDecryptToken(r2.secretAccessKey),
        bucketName: safeDecryptToken(r2.bucketName),
        endpoint: safeDecryptToken(r2.endpoint),
        publicDomain: safeDecryptToken(r2.publicDomain),
      },
      payment: {
        razorpay: {
          keyId: safeDecryptToken(rp.keyId),
          keySecret: safeDecryptToken(rp.keySecret),
          webhookSecret: safeDecryptToken(rp.webhookSecret),
        },
        ccavenue: {
          merchantId: safeDecryptToken(cc.merchantId),
          accessCode: safeDecryptToken(cc.accessCode),
          workingKey: safeDecryptToken(cc.workingKey),
          environment: safeDecryptToken(cc.environment),
          url: safeDecryptToken(cc.url),
        },
      },
      googleOAuth: {
        clientId: safeDecryptToken(go.clientId),
        clientSecret: safeDecryptToken(go.clientSecret),
        callbackUrl: safeDecryptToken(go.callbackUrl),
      },
      smtp: {
        host: safeDecryptToken(sm.host),
        port: safeDecryptToken(sm.port),
        user: safeDecryptToken(sm.user),
        pass: safeDecryptToken(sm.pass),
        storeName: safeDecryptToken(sm.storeName),
        from: safeDecryptToken(sm.from),
      },
      ornate: {
        baseUrl: safeDecryptToken(or.baseUrl),
        username: safeDecryptToken(or.username),
        password: safeDecryptToken(or.password),
        ftpHost: safeDecryptToken(or.ftpHost),
        ftpUser: safeDecryptToken(or.ftpUser),
        ftpPassword: safeDecryptToken(or.ftpPassword),
        ftpPort: safeDecryptToken(or.ftpPort),
        timeout: safeDecryptToken(or.timeout),
        syncEnabled: safeDecryptToken(or.syncEnabled),
        syncCron: safeDecryptToken(or.syncCron),
      },
      ga4: {
        propertyId: safeDecryptToken(g4.propertyId),
        serviceAccountKey: safeDecryptToken(g4.serviceAccountKey),
      },
      ipinfo: {
        token: safeDecryptToken(ipi.token),
      },
      shiprocket: {
        email: safeDecryptToken(sr.email),
        password: safeDecryptToken(sr.password),
        pickupLocation: safeDecryptToken(sr.pickupLocation),
        pickupPincode: safeDecryptToken(sr.pickupPincode),
        mockMode: safeDecryptToken(sr.mockMode),
        webhookToken: safeDecryptToken(sr.webhookToken),
      },
    };

    // Always re-encrypt for browser-side decryption with adminSecret; never return plaintext in API
    const vault = encryptVaultForClient(payload, adminSecret);

    return {
      vault,
      integrationsStatus: buildIntegrationsStatus(integrations),
    };
  }

  // ------------------------------- update encrypted credentials vault ----------------------------
  async updateEncryptedCredentials({ adminSecret, vault }) {
    if (!env.CREDENTIALS_ADMIN_SECRET) {
      throw new ApiError(500, 'CREDENTIALS_ADMIN_SECRET is not configured on the server');
    }
    if (!verifyAdminCredentialsSecret(adminSecret, env.CREDENTIALS_ADMIN_SECRET)) {
      throw new ApiError(403, 'Invalid Admin Secret Key');
    }

    let decrypted;
    try {
      decrypted = decryptVaultFromClient(vault, adminSecret);
    } catch {
      throw new ApiError(400, 'Unable to decrypt submitted credentials vault payload');
    }

    const r2 = decrypted?.cloudflareR2 || {};
    const rp = decrypted?.payment?.razorpay || {};
    const cc = decrypted?.payment?.ccavenue || {};
    const go = decrypted?.googleOAuth || {};
    const sm = decrypted?.smtp || {};
    const or = decrypted?.ornate || {};
    const g4 = decrypted?.ga4 || {};
    const ipi = decrypted?.ipinfo || {};
    const sr = decrypted?.shiprocket || {};

    const encryptedIntegrations = {
      cloudflareR2: {
        accountId: encryptFieldValue(r2.accountId),
        accessKeyId: encryptFieldValue(r2.accessKeyId),
        secretAccessKey: encryptFieldValue(r2.secretAccessKey),
        bucketName: encryptFieldValue(r2.bucketName),
        endpoint: encryptFieldValue(r2.endpoint),
        publicDomain: encryptFieldValue(r2.publicDomain),
      },
      payment: {
        razorpay: {
          keyId: encryptFieldValue(rp.keyId),
          keySecret: encryptFieldValue(rp.keySecret),
          webhookSecret: encryptFieldValue(rp.webhookSecret),
        },
        ccavenue: {
          merchantId: encryptFieldValue(cc.merchantId),
          accessCode: encryptFieldValue(cc.accessCode),
          workingKey: encryptFieldValue(cc.workingKey),
          environment: encryptFieldValue(cc.environment),
          url: encryptFieldValue(cc.url),
        },
      },
      googleOAuth: {
        clientId: encryptFieldValue(go.clientId),
        clientSecret: encryptFieldValue(go.clientSecret),
        callbackUrl: encryptFieldValue(go.callbackUrl),
      },
      smtp: {
        host: encryptFieldValue(sm.host),
        port: encryptFieldValue(sm.port),
        user: encryptFieldValue(sm.user),
        pass: encryptFieldValue(sm.pass),
        storeName: encryptFieldValue(sm.storeName),
        from: encryptFieldValue(sm.from),
      },
      ornate: {
        baseUrl: encryptFieldValue(or.baseUrl),
        username: encryptFieldValue(or.username),
        password: encryptFieldValue(or.password),
        ftpHost: encryptFieldValue(or.ftpHost),
        ftpUser: encryptFieldValue(or.ftpUser),
        ftpPassword: encryptFieldValue(or.ftpPassword),
        ftpPort: encryptFieldValue(or.ftpPort),
        timeout: encryptFieldValue(or.timeout),
        syncEnabled: encryptFieldValue(or.syncEnabled),
        syncCron: encryptFieldValue(or.syncCron),
      },
      ga4: {
        propertyId: encryptFieldValue(g4.propertyId),
        serviceAccountKey: encryptFieldValue(g4.serviceAccountKey),
      },
      ipinfo: {
        token: encryptFieldValue(ipi.token),
      },
      shiprocket: {
        email: encryptFieldValue(sr.email),
        password: encryptFieldValue(sr.password),
        pickupLocation: encryptFieldValue(sr.pickupLocation),
        pickupPincode: encryptFieldValue(sr.pickupPincode),
        mockMode: encryptFieldValue(sr.mockMode),
        webhookToken: encryptFieldValue(sr.webhookToken),
      },
    };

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
