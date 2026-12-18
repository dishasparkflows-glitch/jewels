const mongoose = require('mongoose');
const Frontend = require('../frontend/frontend.model');
const { encryptToken, safeDecryptToken } = require('../../utils/encryption');

const STOREFRONT_SETTING_FIELDS =
  '-_id frontendId seasonalEffect businessDetails.companyName businessDetails.emailAddress businessDetails.mobileNumber businessDetails.storeAddress businessDetails.playStoreUrl businessDetails.appStoreUrl businessDetails.googleReviewUrl businessDetails.trustpilotReviewUrl businessDetails.manufacturer businessDetails.countryOfOrigin logoImage.url mobileLogoImage.url certificateImage.url loginModalImage.url trustBadges.title trustBadges.image.url trustBadges.order themeColors frontendConfigs socialProof socialMedia topAnnouncement featureFlags featuredIn happyClients footerLinks footerConfig brandVision';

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

const SETTING_SUBDOC_FIELDS = [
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

const INTEGRATION_SECTIONS = [
  {
    path: ['cloudflareR2'],
    fields: ['accountId', 'accessKeyId', 'secretAccessKey', 'bucketName', 'endpoint', 'publicDomain'],
    requiredFields: ['accountId', 'accessKeyId', 'secretAccessKey', 'bucketName'],
  },
  {
    path: ['payment', 'razorpay'],
    fields: ['keyId', 'keySecret', 'webhookSecret'],
    requiredFields: ['keyId', 'keySecret'],
  },
  {
    path: ['payment', 'ccavenue'],
    fields: ['merchantId', 'accessCode', 'workingKey', 'environment', 'url'],
    requiredFields: ['merchantId', 'accessCode', 'workingKey'],
  },
  {
    path: ['googleOAuth'],
    fields: ['clientId', 'clientSecret', 'callbackUrl'],
    requiredFields: ['clientId'],
  },
  {
    path: ['smtp'],
    fields: ['host', 'port', 'user', 'pass', 'storeName', 'from'],
    requiredFields: ['host', 'user', 'pass'],
  },
  {
    path: ['ornate'],
    fields: [
      'baseUrl',
      'username',
      'password',
      'ftpHost',
      'ftpUser',
      'ftpPassword',
      'ftpPort',
      'timeout',
      'syncEnabled',
      'syncCron',
    ],
    requiredFields: ['baseUrl', 'username', 'password'],
  },
  {
    path: ['ga4'],
    fields: ['propertyId', 'serviceAccountKey'],
    requiredFields: ['propertyId', 'serviceAccountKey'],
  },
  {
    path: ['ipinfo'],
    fields: ['token'],
    requiredFields: ['token'],
  },
  {
    path: ['redis'],
    fields: ['url'],
    requiredFields: ['url'],
  },
  {
    path: ['whatsapp'],
    fields: ['apiUrl', 'apiKey', 'token', 'instanceId', 'phoneNumber', 'phoneNumberId', 'wabaId'],
    requiredFields: ['apiUrl', 'instanceId'],
  },
  {
    path: ['shiprocket'],
    fields: ['email', 'password', 'pickupLocation', 'pickupPincode', 'mockMode', 'webhookToken'],
    requiredFields: ['email', 'password'],
  },
];

// ------------------------------- to valid object id ----------------------------
function toValidObjectId(val) {
  if (!val) return null;
  const raw = typeof val === 'object' && val._id ? val._id : val;
  const str = String(raw).trim();
  return mongoose.Types.ObjectId.isValid(str) ? new mongoose.Types.ObjectId(str) : null;
}

// ------------------------------- pick theme color values ----------------------------
function pickThemeColorValues(src = {}) {
  const out = {};
  THEME_COLOR_KEYS.forEach((key) => {
    if (typeof src?.[key] === 'string' && src[key].trim()) {
      out[key] = src[key].trim();
    }
  });
  return out;
}

// ------------------------------- sanitize frontend config entry ----------------------------
function sanitizeFrontendConfigEntry(entry = {}) {
  return {
    frontendId: toValidObjectId(entry.frontendId),
    ...pickThemeColorValues(entry),
  };
}

// ------------------------------- upsert frontend config ----------------------------
function upsertFrontendConfig(list = [], activeEntry = {}) {
  const normalized = (Array.isArray(list) ? list : [])
    .map(sanitizeFrontendConfigEntry)
    .filter((item) => Boolean(item.frontendId));

  const next = sanitizeFrontendConfigEntry(activeEntry);
  if (!next.frontendId) return normalized;

  const matchIdx = normalized.findIndex(
    (item) => String(item.frontendId) === String(next.frontendId)
  );
  if (matchIdx >= 0) {
    normalized[matchIdx] = { ...normalized[matchIdx], ...next };
  } else {
    normalized.push(next);
  }
  return normalized;
}

// ------------------------------- hydrate frontend references ----------------------------
async function hydrateFrontendRefs(setting) {
  if (!setting || typeof setting !== 'object') return setting;
  const idSet = new Set();
  const addId = (val) => {
    const valid = toValidObjectId(val);
    if (valid) idSet.add(String(valid));
  };

  addId(setting.frontendId);
  addId(setting.themeColors?.frontendId);
  if (Array.isArray(setting.frontendConfigs)) {
    setting.frontendConfigs.forEach((cfg) => addId(cfg?.frontendId));
  }

  if (idSet.size === 0) return setting;

  try {
    const docs = await Frontend.find({
      _id: { $in: Array.from(idSet).map((id) => new mongoose.Types.ObjectId(id)) },
    })
      .select('_id key name')
      .lean();
    const byId = new Map(docs.map((d) => [String(d._id), d]));

    if (setting.frontendId) {
      const ref = byId.get(String(toValidObjectId(setting.frontendId)));
      if (ref) setting.frontendId = ref;
    }
    if (setting.themeColors?.frontendId) {
      const ref = byId.get(String(toValidObjectId(setting.themeColors.frontendId)));
      if (ref) setting.themeColors.frontendId = ref;
    }
    if (Array.isArray(setting.frontendConfigs)) {
      setting.frontendConfigs = setting.frontendConfigs.map((cfg) => {
        const ref = byId.get(String(toValidObjectId(cfg?.frontendId)));
        return ref ? { ...cfg, frontendId: ref } : cfg;
      });
    }
  } catch {
    // Master Frontend lookup is optional
  }

  return setting;
}

// ------------------------------- prepare theme settings update ----------------------------
function prepareThemeSettingsUpdate(data = {}, existingSettings = null) {
  const existingThemeColors = existingSettings?.themeColors?.toObject
    ? existingSettings.themeColors.toObject()
    : (existingSettings?.themeColors || {});

  const activeFrontendId = toValidObjectId(
    data.themeColors?.frontendId ??
    data.frontendId ??
    existingThemeColors.frontendId ??
    existingSettings?.frontendId
  );

  data.frontendId = activeFrontendId;

  if (data.themeColors && typeof data.themeColors === 'object') {
    data.themeColors = {
      ...existingThemeColors,
      ...pickThemeColorValues(data.themeColors),
      frontendId: activeFrontendId,
    };
    delete data.themeColors.frontendKey;
  } else if (activeFrontendId) {
    data.themeColors = {
      ...existingThemeColors,
      frontendId: activeFrontendId,
    };
  }

  const incomingConfigs = Array.isArray(data.frontendConfigs)
    ? data.frontendConfigs
    : (Array.isArray(existingSettings?.frontendConfigs) ? existingSettings.frontendConfigs : []);

  data.frontendConfigs = upsertFrontendConfig(incomingConfigs, {
    ...data.themeColors,
    frontendId: activeFrontendId,
  });

  return data;
}

// ------------------------------- clamp number ----------------------------
function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

// ------------------------------- sanitize color string ----------------------------
function sanitizeColorString(val, fallback) {
  const str = String(val || '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(str)) return str;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(str)) {
    return str;
  }
  return fallback;
}

// ------------------------------- sanitize style attribute ----------------------------
function sanitizeStyleAttr(rawStyle = '') {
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
}

// ------------------------------- sanitize brand vision html ----------------------------
function sanitizeBrandVisionHtml(raw = '') {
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
}

// ------------------------------- normalize text style ----------------------------
function normalizeTextStyle(raw = {}, defaults = {}, { isTitle = false } = {}) {
  const fontFamily = ALLOWED_VISION_FONTS.has(raw?.fontFamily) ? raw.fontFamily : defaults.fontFamily;
  const fontWeight = ALLOWED_FONT_WEIGHTS.has(String(raw?.fontWeight || ''))
    ? String(raw.fontWeight)
    : defaults.fontWeight;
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
}

// ------------------------------- normalize brand vision ----------------------------
function normalizeBrandVision(raw = {}) {
  return {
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
  };
}

// ------------------------------- merge brand vision update ----------------------------
function mergeBrandVisionUpdate(existingBrandVision = {}, incomingBrandVision = {}) {
  const existingVision = existingBrandVision?.toObject
    ? existingBrandVision.toObject()
    : (existingBrandVision || {});

  return normalizeBrandVision({
    ...existingVision,
    ...incomingBrandVision,
    titleStyle: {
      ...(existingVision.titleStyle || {}),
      ...(incomingBrandVision.titleStyle || {}),
    },
    descriptionStyle: {
      ...(existingVision.descriptionStyle || {}),
      ...(incomingBrandVision.descriptionStyle || {}),
    },
  });
}

// ------------------------------- normalize footer links column ----------------------------
function normalizeFooterLinksColumn(links = [], { activeOnly = false } = {}) {
  return (Array.isArray(links) ? links : [])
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
}

// ------------------------------- normalize footer links payload ----------------------------
function normalizeFooterLinksPayload(footerLinks = {}, options = {}) {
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
}

// ------------------------------- format storefront lookup ----------------------------
function formatStorefrontLookup(setting = {}, announcement = null) {
  return {
    ...setting,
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
      scope: setting.seasonalEffect?.scope === 'all' ? 'all' : 'home',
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

// ------------------------------- merge setting subdocuments ----------------------------
function mergeSettingSubdocuments(settings, data = {}) {
  SETTING_SUBDOC_FIELDS.forEach((field) => {
    if (data[field]) {
      settings[field] = {
        ...(settings[field]?.toObject ? settings[field].toObject() : (settings[field] || {})),
        ...data[field],
      };
      settings.markModified(field);
      delete data[field];
    }
  });
}

function getAtPath(obj, pathSegments) {
  return pathSegments.reduce((acc, key) => (acc && typeof acc === 'object' ? acc[key] : undefined), obj) || {};
}

function setAtPath(obj, pathSegments, value) {
  let cursor = obj;
  for (let i = 0; i < pathSegments.length - 1; i += 1) {
    const key = pathSegments[i];
    if (!cursor[key] || typeof cursor[key] !== 'object') {
      cursor[key] = {};
    }
    cursor = cursor[key];
  }
  cursor[pathSegments[pathSegments.length - 1]] = value;
}

function mapIntegrationSections(source = {}, mapSection) {
  const result = {};
  INTEGRATION_SECTIONS.forEach((section) => {
    const sectionSource = getAtPath(source, section.path);
    setAtPath(result, section.path, mapSection(sectionSource, section));
  });
  return result;
}

// ------------------------------- encrypt field value ----------------------------
function encryptFieldValue(val) {
  const clean = typeof val === 'string' ? val.trim() : '';
  return clean ? encryptToken(clean) : '';
}

// ------------------------------- build integrations status ----------------------------
function buildIntegrationsStatus(integrations = {}) {
  const hasVal = (v) => typeof v === 'string' && v.trim().length > 0;
  return mapIntegrationSections(integrations, (sectionSource, { fields, requiredFields }) => {
    const status = {
      configured: Boolean(requiredFields.every((field) => hasVal(sectionSource[field]))),
    };
    fields.forEach((field) => {
      const cap = `${field.charAt(0).toUpperCase()}${field.slice(1)}`;
      status[`has${cap}`] = hasVal(sectionSource[field]);
    });
    return status;
  });
}

// ------------------------------- decrypt integrations payload ----------------------------
function decryptIntegrationsPayload(integrations = {}) {
  return mapIntegrationSections(integrations, (sectionSource, { fields }) => {
    const decrypted = {};
    fields.forEach((field) => {
      decrypted[field] = safeDecryptToken(sectionSource[field]);
    });
    return decrypted;
  });
}

// ------------------------------- encrypt integrations payload ----------------------------
function encryptIntegrationsPayload(decrypted = {}) {
  return mapIntegrationSections(decrypted, (sectionSource, { fields }) => {
    const encrypted = {};
    fields.forEach((field) => {
      encrypted[field] = encryptFieldValue(sectionSource[field]);
    });
    return encrypted;
  });
}

// ------------------------------- sanitize settings response ----------------------------
function sanitizeSettingsResponse(setting) {
  if (!setting || typeof setting !== 'object') return setting;
  const { integrations, ...rest } = setting;
  return {
    ...rest,
    integrationsStatus: buildIntegrationsStatus(integrations || {}),
  };
}

module.exports = {
  STOREFRONT_SETTING_FIELDS,
  THEME_COLOR_KEYS,
  SETTING_SUBDOC_FIELDS,
  DEFAULT_BRAND_VISION,
  DEFAULT_FOOTER_CONFIG,
  INTEGRATION_SECTIONS,
  toValidObjectId,
  pickThemeColorValues,
  sanitizeFrontendConfigEntry,
  upsertFrontendConfig,
  hydrateFrontendRefs,
  prepareThemeSettingsUpdate,
  clampNumber,
  sanitizeColorString,
  sanitizeStyleAttr,
  sanitizeBrandVisionHtml,
  normalizeTextStyle,
  normalizeBrandVision,
  mergeBrandVisionUpdate,
  normalizeFooterLinksColumn,
  normalizeFooterLinksPayload,
  formatStorefrontLookup,
  mergeSettingSubdocuments,
  encryptFieldValue,
  buildIntegrationsStatus,
  decryptIntegrationsPayload,
  encryptIntegrationsPayload,
  sanitizeSettingsResponse,
};
