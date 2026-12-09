const settingService = require('../setting/setting.service');
const categoryService = require('../category/category.service');
const themeService = require('../theme/theme.service');
const instagramPostService = require('../instagramPost/instagramPost.service');
const reviewService = require('../review/review.service');
const currencyService = require('../currency/currency.service');
const featuredInService = require('../featuredIn/featuredIn.service');
const happyClientService = require('../happyClient/happyClient.service');
const gemstoneTypeService = require('../gemstoneType/gemstoneType.service');
const gemstoneShapeService = require('../gemstoneShape/gemstoneShape.service');
const Setting = require('../setting/setting.model');
const Product = require('../product/product.model');
const ApiError = require('../../utils/ApiError');

const ORDER_MODEL_REGISTRY = [
  {
    key: 'metalpurities',
    aliases: ['metalpurity', 'metalpurities', 'metal-purity', 'metal-purities'],
    loadModel: () => require('../metalPurity/metalPurity.model'),
    orderField: 'order',
  },
  {
    key: 'categories',
    aliases: ['category', 'categories'],
    loadModel: () => require('../category/category.model'),
    orderField: 'order',
  },
  {
    key: 'banners',
    aliases: ['banner', 'banners'],
    loadModel: () => require('../banner/banner.model'),
    orderField: 'display.order',
    allowedFilters: { displayType: 'display.type' },
  },
  {
    key: 'featured',
    aliases: ['featured', 'featureds', 'celebrate', 'gifts', 'celebrate-gifts'],
    loadModel: () => require('../featured/featured.model'),
    orderField: 'display.order',
    allowedFilters: { displayType: 'display.type' },
  },
  {
    key: 'blogcategories',
    aliases: ['blogcategory', 'blogcategories', 'blog-category', 'blog-categories'],
    loadModel: () => require('../blogCategory/blogCategory.model'),
    orderField: 'order',
  },
  {
    key: 'homesections',
    aliases: ['homesection', 'homesections', 'home-section', 'home-sections'],
    loadModel: () => require('../homeSection/homeSection.model'),
    orderField: 'order',
  },
  {
    key: 'instagramposts',
    aliases: ['instagrampost', 'instagramposts', 'instagram-post', 'instagram-posts'],
    loadModel: () => require('../instagramPost/instagramPost.model'),
    orderField: 'order',
  },
  {
    key: 'menusections',
    aliases: ['menusection', 'menusections', 'menu-section', 'menu-sections'],
    loadModel: () => require('../menuSection/menuSection.model'),
    orderField: 'order',
  },
  {
    key: 'menuitems',
    aliases: ['menuitem', 'menuitems', 'menu-item', 'menu-items'],
    loadModel: () => require('../menuItem/menuItem.model'),
    orderField: 'order',
    allowedFilters: { menuSectionId: 'menuSectionId' },
  },
  {
    key: 'topannouncements',
    aliases: ['topannouncement', 'topannouncements', 'top-announcement', 'top-announcements'],
    loadModel: () => require('../topAnnouncement/topAnnouncement.model').TopAnnouncement,
    orderField: 'order',
  },
  {
    key: 'contentpages',
    aliases: ['contentpage', 'contentpages', 'content-page', 'content-pages', 'staticpages'],
    loadModel: () => require('../contentPage/contentPage.model'),
    orderField: 'order',
  },
  {
    key: 'gemstoneshapes',
    aliases: ['gemstoneshape', 'gemstoneshapes', 'gemstone-shape', 'gemstone-shapes'],
    loadModel: () => require('../gemstoneShape/gemstoneShape.model'),
    orderField: 'order',
  },
  {
    key: 'gemstonetypes',
    aliases: ['gemstonetype', 'gemstonetypes', 'gemstone-type', 'gemstone-types'],
    loadModel: () => require('../gemstoneType/gemstoneType.model'),
    orderField: 'order',
  },
  {
    key: 'currencies',
    aliases: ['currency', 'currencies'],
    loadModel: () => require('../currency/currency.model'),
    orderField: 'sortOrder',
  },
  {
    key: 'happyclients',
    aliases: ['happyclient', 'happyclients', 'happy-client', 'happy-clients'],
    loadModel: () => require('../happyClient/happyClient.model'),
    orderField: 'order',
  },
];

function resolveOrderRegistryEntry(rawTable) {
  const normalized = String(rawTable || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/[_\s]+/g, '');
  const rawLower = String(rawTable || '').trim().toLowerCase().replace(/^\/+/, '');
  if (!normalized) return null;
  return (
    ORDER_MODEL_REGISTRY.find(
      (entry) =>
        entry.key === normalized ||
        entry.aliases.includes(normalized) ||
        entry.aliases.includes(rawLower)
    ) || null
  );
}

function findSmallestMissingPositiveOrder(orders = []) {
  const used = new Set();
  for (const raw of orders) {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1) {
      used.add(n);
    }
  }
  let candidate = 1;
  while (used.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

function getNestedValue(obj, path) {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

class CommonService {
  /**
   * Helper to increment the global storefront revision whenever
   * settings, navigation, categories, banners, or themes change.
   */
  async bumpRevision() {
    return 1;
  }

  /**
   * Returns current master revision number for lightweight freshness checks.
   */
  async getRevision() {
    try {
      const setting = await Setting.findOne({ 'meta.deletedAt': null }).select('meta.updatedAt').lean();
      const updatedAt = setting?.meta?.updatedAt || new Date().toISOString();
      return {
        revision: setting?.meta?.updatedAt ? new Date(setting.meta.updatedAt).getTime() : 0,
        updatedAt,
      };
    } catch (_) {
      return {
        revision: 0,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Aggregates all storefront initialization data into a single fast payload.
   * Runs queries in parallel.
   */
  async getBootstrapData(req = null) {
    const [settingsRes, categoriesRes, configRes, instaRes, reviewRes, currencyRes, defaultCurrencyRes, featuredInRes, happyClientsRes, gemstoneTypesRes, gemstoneShapesRes] = await Promise.allSettled([
      settingService.getLookup(),
      categoryService.getNavigation(),
      themeService.getPublicConfig(),
      instagramPostService.getLookup(),
      reviewService.getAll({ status: 'approved', limit: 20 }),
      currencyService.getLookup(),
      currencyService.resolveDefaultCurrency(req),
      featuredInService.getLookup(),
      happyClientService.getLookup(),
      gemstoneTypeService.getLookup(),
      gemstoneShapeService.getLookup(),
    ]);

    const settings = settingsRes.status === 'fulfilled' && settingsRes.value ? settingsRes.value : {};
    const categories = categoriesRes.status === 'fulfilled' ? (categoriesRes.value || []) : [];
    const websiteConfig = configRes.status === 'fulfilled' ? configRes.value : null;
    const instagramPosts = instaRes.status === 'fulfilled' && Array.isArray(instaRes.value) ? instaRes.value : [];
    const reviews = reviewRes.status === 'fulfilled' && Array.isArray(reviewRes.value?.items)
      ? reviewRes.value.items
      : [];
    const reviewsTotal = reviewRes.status === 'fulfilled'
      ? Number(reviewRes.value?.pagination?.totalDocs) || reviews.length
      : 0;
    const currencies = currencyRes.status === 'fulfilled' && Array.isArray(currencyRes.value)
      ? currencyRes.value
      : [];
    const defaultCurrency = defaultCurrencyRes.status === 'fulfilled' && defaultCurrencyRes.value
      ? defaultCurrencyRes.value
      : currencyService.FALLBACK_INR_CURRENCY;
    const featuredIn = featuredInRes.status === 'fulfilled' && Array.isArray(featuredInRes.value)
      ? featuredInRes.value
      : [];
    const happyClients = happyClientsRes.status === 'fulfilled' && Array.isArray(happyClientsRes.value)
      ? happyClientsRes.value
      : [];
    const rawGemstoneTypes = gemstoneTypesRes.status === 'fulfilled' && Array.isArray(gemstoneTypesRes.value)
      ? gemstoneTypesRes.value
      : [];

    let gemstoneTypes = rawGemstoneTypes;
    if (rawGemstoneTypes.length > 0) {
      try {
        const storefrontProducts = await Product.find({
          'meta.deletedAt': null,
          status: 'approved',
          'visibility.web': true,
        })
          .select('gemstoneTypeIds gemstone specifications.gemstone basicInfo.title basicInfo.description')
          .lean();

        gemstoneTypes = rawGemstoneTypes.map((gt) => {
          const gtId = String(gt._id || '');
          const nameLower = String(gt.name || '').trim().toLowerCase();
          let count = 0;
          for (const p of storefrontProducts) {
            const matchedId =
              Array.isArray(p.gemstoneTypeIds) &&
              p.gemstoneTypeIds.some((id) => String(id) === gtId);
            if (matchedId) {
              count += 1;
              continue;
            }
            const hay = `${p.gemstone || ''} ${p.specifications?.gemstone || ''} ${p.basicInfo?.title || ''} ${p.basicInfo?.description || ''}`.toLowerCase();
            if (nameLower && hay.includes(nameLower)) {
              count += 1;
            }
          }
          return { ...gt, productCount: count };
        });
      } catch (_) {
        gemstoneTypes = rawGemstoneTypes;
      }
    }

    const gemstoneShapes = gemstoneShapesRes.status === 'fulfilled' && Array.isArray(gemstoneShapesRes.value)
      ? gemstoneShapesRes.value
      : [];

    const revisionDoc = await this.getRevision();
    const masterRevision = Math.max(revisionDoc.revision || 0, websiteConfig?.revision || 0);

    return {
      revision: masterRevision,
      settings,
      categories,
      websiteConfig,
      instagramPosts,
      reviews,
      reviewsTotal,
      currencies,
      defaultCurrency,
      featuredIn,
      happyClients,
      gemstoneTypes,
      gemstoneShapes,
    };
  }

  /**
   * Returns the smallest missing positive display order (>= 1) for a supported table/model.
   */
  async getNextOrder(table, queryParams = {}) {
    const entry = resolveOrderRegistryEntry(table);
    if (!entry) {
      throw new ApiError(400, `Unsupported table for next-order lookup: "${table || ''}"`);
    }

    const Model = entry.loadModel();
    const filter = { 'meta.deletedAt': null };

    if (entry.allowedFilters) {
      for (const [queryKey, schemaPath] of Object.entries(entry.allowedFilters)) {
        const val = queryParams?.[queryKey];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          filter[schemaPath] = String(val).trim();
        }
      }
    }

    const docs = await Model.find(filter).select(entry.orderField).lean();
    const orders = docs.map((doc) => getNestedValue(doc, entry.orderField));
    const nextOrder = findSmallestMissingPositiveOrder(orders);

    return {
      table: entry.key,
      nextOrder,
    };
  }
}

module.exports = new CommonService();
