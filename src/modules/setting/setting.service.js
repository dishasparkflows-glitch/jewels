const Setting = require('./setting.model');
const topAnnouncementService = require('../topAnnouncement/topAnnouncement.service');

const STOREFRONT_SETTING_FIELDS =
  '-_id selectedFrontend seasonalEffect businessDetails.companyName businessDetails.emailAddress businessDetails.mobileNumber businessDetails.storeAddress businessDetails.playStoreUrl businessDetails.appStoreUrl businessDetails.googleReviewUrl businessDetails.trustpilotReviewUrl businessDetails.manufacturer businessDetails.countryOfOrigin logoImage.url mobileLogoImage.url certificateImage.url loginModalImage.url trustBadges.title trustBadges.image.url trustBadges.order themeColors socialProof socialMedia topAnnouncement featureFlags featuredIn happyClients footerLinks footerConfig brandVision';

const DEFAULT_BRAND_VISION = {
  isEnabled: true,
  showOnAllTemplates: false,
  title: 'Your Vision. Our Craftsmanship',
  description:
    'At Ouros Jewels, We Offer Beautifully Crafted Fine Jewelry That Blends Timeless Elegance With Modern Sophistication. Each Piece Is Designed With Care To Mark Life\u2019s Special Occasions And Become Part Of Your Story.',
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
    if (data.footerLinks && typeof data.footerLinks === 'object') {
      data.footerLinks = normalizeFooterLinksPayload(data.footerLinks);
    }

    let settings = await Setting.findOne({ 'meta.deletedAt': null });
    if (!settings) {
      if (data.brandVision && typeof data.brandVision === 'object') {
        data.brandVision = normalizeBrandVision(data.brandVision);
      }
      settings = await Setting.create({
        ...data,
      });
    } else {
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
