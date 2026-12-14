const mongoose = require('mongoose');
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
const storeService = require('../store/store.service');
const Setting = require('../setting/setting.model');
const Product = require('../product/product.model');
const ApiError = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/string');
const { registerCacheInvalidator } = require('../../utils/storefrontCache');
const { getRequestContext } = require('../../utils/context');

const BOOTSTRAP_CACHE_TTL_MS = 2 * 60 * 1000;
const INITIAL_BOOTSTRAP_EPOCH = Date.now();
const bootstrapCaches = new Map();
const pendingStaticBootstraps = new Map();
const bootstrapEpochs = new Map();

function getBootstrapScopeKey() {
  return String(getRequestContext('tenantId') || 'master');
}

function getScopeBootstrapEpoch(scopeKey = getBootstrapScopeKey()) {
  return bootstrapEpochs.get(scopeKey) || INITIAL_BOOTSTRAP_EPOCH;
}

function invalidateBootstrapCache() {
  const now = Date.now();
  const tenantId = getRequestContext('tenantId');
  if (tenantId) {
    const scope = String(tenantId);
    bootstrapCaches.delete(scope);
    pendingStaticBootstraps.delete(scope);
    bootstrapEpochs.set(scope, now);
  } else {
    bootstrapCaches.clear();
    pendingStaticBootstraps.clear();
    bootstrapEpochs.set('master', now);
  }
}

registerCacheInvalidator('bootstrap', invalidateBootstrapCache);

async function attachGemstoneProductCounts(rawGemstoneTypes) {
  if (!Array.isArray(rawGemstoneTypes) || rawGemstoneTypes.length === 0) {
    return [];
  }

  const facetBranches = {};
  rawGemstoneTypes.forEach((gt, idx) => {
    const orClauses = [];
    if (gt?._id && mongoose.isValidObjectId(gt._id)) {
      orClauses.push({ gemstoneTypeIds: new mongoose.Types.ObjectId(String(gt._id)) });
    }
    const name = String(gt?.name || '').trim();
    if (name) {
      const regex = new RegExp(escapeRegex(name), 'i');
      orClauses.push(
        { gemstone: regex },
        { 'specifications.gemstone': regex },
        { 'basicInfo.title': regex },
        { 'basicInfo.description': regex }
      );
    }
    if (orClauses.length > 0) {
      facetBranches[`gt_${idx}`] = [
        { $match: orClauses.length === 1 ? orClauses[0] : { $or: orClauses } },
        { $count: 'count' },
      ];
    }
  });

  if (Object.keys(facetBranches).length === 0) {
    return rawGemstoneTypes.map((gt) => ({ ...gt, productCount: 0 }));
  }

  const [agg] = await Product.aggregate([
    {
      $match: {
        'meta.deletedAt': null,
        status: 'approved',
        'visibility.web': true,
      },
    },
    { $facet: facetBranches },
  ]);

  const counts = agg || {};
  return rawGemstoneTypes.map((gt, idx) => ({
    ...gt,
    productCount: counts[`gt_${idx}`]?.[0]?.count ?? 0,
  }));
}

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
    allowedFilters: { displayType: 'type' },
  },
  {
    key: 'featured',
    aliases: ['featured', 'featureds'],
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
    invalidateBootstrapCache();
    return 1;
  }

  /**
   * Returns current master revision number for lightweight freshness checks.
   */
  async getRevision() {
    const epoch = getScopeBootstrapEpoch();
    try {
      const setting = await Setting.findOne({ 'meta.deletedAt': null }).select('meta.updatedAt').lean();
      const settingTs = setting?.meta?.updatedAt ? new Date(setting.meta.updatedAt).getTime() : 0;
      const revision = Math.max(settingTs, epoch);
      return {
        revision,
        updatedAt: new Date(revision || Date.now()).toISOString(),
      };
    } catch (_) {
      return {
        revision: epoch,
        updatedAt: new Date(epoch).toISOString(),
      };
    }
  }

  /**
   * Loads and caches shared storefront initialization data (settings, navigation, theme,
   * lookup lists, gemstone counts, stores) without per-request user/IP state.
   */
  async getStaticBootstrapData() {
    const scopeKey = getBootstrapScopeKey();
    const cached = bootstrapCaches.get(scopeKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }
    if (pendingStaticBootstraps.has(scopeKey)) {
      return pendingStaticBootstraps.get(scopeKey);
    }

    const requestPromise = (async () => {
      const [
        settingsRes,
        categoriesRes,
        configRes,
        instaRes,
        reviewRes,
        currencyRes,
        featuredInRes,
        happyClientsRes,
        gemstoneTypesRes,
        gemstoneShapesRes,
        storesRes,
        revisionDoc,
      ] = await Promise.allSettled([
        settingService.getLookup(),
        categoryService.getNavigation(),
        themeService.getPublicConfig(),
        instagramPostService.getLookup(),
        reviewService.getAll({ status: 'approved', limit: 20 }),
        currencyService.getLookup(),
        featuredInService.getLookup(),
        happyClientService.getLookup(),
        gemstoneTypeService.getLookup(),
        gemstoneShapeService.getLookup(),
        storeService.getLookup(),
        this.getRevision(),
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
          gemstoneTypes = await attachGemstoneProductCounts(rawGemstoneTypes);
        } catch (_) {
          gemstoneTypes = rawGemstoneTypes;
        }
      }

      const gemstoneShapes = gemstoneShapesRes.status === 'fulfilled' && Array.isArray(gemstoneShapesRes.value)
        ? gemstoneShapesRes.value
        : [];
      const stores = storesRes.status === 'fulfilled' && Array.isArray(storesRes.value)
        ? storesRes.value
        : [];

      const resolvedRevision = revisionDoc.status === 'fulfilled' && revisionDoc.value ? revisionDoc.value : { revision: 0 };
      const masterRevision = Math.max(resolvedRevision.revision || 0, websiteConfig?.revision || 0);

      const staticData = {
        revision: masterRevision,
        settings,
        categories,
        websiteConfig,
        instagramPosts,
        reviews,
        reviewsTotal,
        currencies,
        featuredIn,
        happyClients,
        gemstoneTypes,
        gemstoneShapes,
        stores,
      };

      bootstrapCaches.set(scopeKey, {
        expiresAt: Date.now() + BOOTSTRAP_CACHE_TTL_MS,
        data: staticData,
      });

      return staticData;
    })().finally(() => {
      pendingStaticBootstraps.delete(scopeKey);
    });

    pendingStaticBootstraps.set(scopeKey, requestPromise);
    return requestPromise;
  }

  /**
   * Aggregates all storefront initialization data into a single fast payload.
   * Uses cached static data and resolves defaultCurrency per request without extra DB queries.
   */
  async getBootstrapData(req = null) {
    const staticData = await this.getStaticBootstrapData();
    const defaultCurrency = await currencyService
      .resolveDefaultCurrency(req, { activeCurrencies: staticData.currencies })
      .catch(() => currencyService.FALLBACK_INR_CURRENCY);

    return {
      ...staticData,
      defaultCurrency,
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
module.exports.invalidateBootstrapCache = invalidateBootstrapCache;
