const mongoose = require('mongoose');
const Product = require('./product.model');
const Category = require('../category/category.model');
const Setting = require('../setting/setting.model');
const VTOMaster = require('../vtoMaster/vtoMaster.model');
const ProductGroup = require('../productGroup/productGroup.model');
const productGroupService = require('../productGroup/productGroup.service');
const HomeSection = require('../homeSection/homeSection.model');
const Review = require('../review/review.model');
const ApiError = require('../../utils/ApiError');
const { invalidateCaches } = require('../../utils/storefrontCache');
const { getRequestContext } = require('../../utils/context');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const { escapeRegex, parseCsvList } = require('../../utils/string');
const { getShopForGenders } = require('./product.filters');
const {
  calculateProductPricing,
  calculateCustomPriceBreakdown,
  loadPricingMasters,
} = require('./product.pricing');
const {
  resolveProductByCodeOrId,
  getWishlistSet,
  buildBaseListFilter,
  resolveCategoryFilter,
  resolveFeaturedFilter,
  buildGroupListingCondition,
  buildDynamicCatalogFilters,
  buildShopForFacets,
} = require('./product.query');
const {
  withColorStatuses,
  sanitizeColorImages,
  isPricingUnchanged,
  formatHomeProduct,
  formatStorefrontProduct,
  formatStorefrontProductDetail,
  formatStorefrontVariantResult,
  formatAdminListProduct,
  formatLookupProduct,
  buildProductSearchFilter,
  buildLookupProductTypeFilter,
  getEffectivePriceExpression,
  parsePriceRangeTokens,
  buildPriceRangeConditions,
  getProductPopulateOptions,
  extractSizeChart,
  formatSizeChart,
  normalizeStoneConfig,
  enforceFixedColorStoneRates,
  isTruthyFlag,
  enrichProductWithGroupMeta,
  mergeDemoMetrics,
  resolveUpdateSlugs,
} = require('./product.utils');

const CARD_SELECT_FIELDS =
  '_id colorImages metalColorIds stockStatus categoryIds basicInfo pricing ornate productType isOrnate carat rate price typeId shapeId colorId clarityId image images demoMetrics';

const STOREFRONT_LIST_SELECT_FIELDS = [
  '_id',
  'basicInfo.title',
  'basicInfo.slug',
  'basicInfo.description',
  'basicInfo.gender',
  'pricing.salePrice',
  'pricing.mrp',
  'pricing.rate',
  'price',
  'rate',
  'carat',
  'typeId',
  'shapeId',
  'colorId',
  'clarityId',
  'demoMetrics.rating',
  'productType',
  'isOrnate',
  'stockStatus',
  'categoryIds',
  'menuItemIds',
  'metalColorIds',
  'metalPurityIds',
  'colorImages',
  'images',
  'image',
  'ornate.ornateImages',
  'ornate.tagNo',
  'variants.price',
  'variants.metalPurityId',
  'variants.metalColorId',
  'variants.diamondTypeId',
  'variants.diamondShapeId',
  'variants.diamondClarityId',
  'variants.diamondColorId',
  'variants.caratWeight',
  'variants.centerDiamondWeight',
  'centerDiamondRows.diamondTypeId',
  'centerDiamondRows.diamondShapeId',
  'centerDiamondRows.diamondClarityId',
  'centerDiamondRows.diamondColorId',
  'centerDiamondRows.caratWeight',
].join(' ');

const STOREFRONT_UNSET_HEAVY_FIELDS = [
  'sideDiamondRows',
  'colorStoneRows',
  'sideColorStoneRows',
  'seo',
  'productSpecifications',
  'descriptionSections',
  'meta',
  'demoMetrics',
];

const ADMIN_LIST_SELECT_FIELDS = [
  '_id',
  'basicInfo.title',
  'basicInfo.sku',
  'basicInfo.slug',
  'pricing.salePrice',
  'pricing.mrp',
  'pricing.rate',
  'pricing.calculatedPrice',
  'pricing.ornatePrice',
  'price',
  'rate',
  'carat',
  'typeId',
  'shapeId',
  'colorId',
  'clarityId',
  'specifications.metalWeight',
  'stockStatus',
  'demoMetrics.soldCount',
  'demoMetrics.reviewCount',
  'demoMetrics.rating',
  'visibility.web',
  'visibility.app',
  'status',
  'productType',
  'isOrnate',
  'colorImages.images.url',
  'colorImages.images.mediaType',
  'images',
  'image',
  'ornate.tagNo',
  'ornate.ornateImages',
  'categoryIds',
  'meta.createdAt',
].join(' ');

class ProductService {
  // ------------------------------- thin delegations for external callers ----------------------------
  normalizeStoneConfig(data) {
    return normalizeStoneConfig(data);
  }

  async calculateCustomPrice(data) {
    return calculateCustomPriceBreakdown(data);
  }

  async previewPricing(data) {
    normalizeStoneConfig(data);
    return calculateProductPricing(data, await loadPricingMasters());
  }

  async _normalizeDiamondProductPayload(data, existing = null) {
    const productType = data.productType ?? existing?.productType;
    if (productType !== 'diamond') return data;

    const existingPrice = Number(existing?.price ?? existing?.pricing?.salePrice ?? existing?.pricing?.mrp ?? 0);
    const hasIncomingPrice =
      data.price !== undefined || data.pricing?.salePrice !== undefined || data.pricing?.mrp !== undefined;
    const resolvedPrice = hasIncomingPrice
      ? Number(data.price ?? data.pricing?.salePrice ?? data.pricing?.mrp ?? 0)
      : existingPrice;

    const existingRate = Number(existing?.rate ?? existing?.pricing?.rate ?? 0);
    const hasIncomingRate = data.rate !== undefined || data.pricing?.rate !== undefined;
    const resolvedRate = hasIncomingRate ? Number(data.rate ?? data.pricing?.rate ?? 0) : existingRate;

    const existingCarat = Number(existing?.carat ?? existing?.pricing?.baseCarat ?? 0);
    const hasIncomingCarat = data.carat !== undefined || data.pricing?.baseCarat !== undefined;
    const resolvedCarat = hasIncomingCarat ? Number(data.carat ?? data.pricing?.baseCarat ?? 0) : existingCarat;

    data.price = resolvedPrice;
    data.rate = resolvedRate;
    data.carat = resolvedCarat;
    data.pricing = {
      ...(existing?.pricing || {}),
      ...(data.pricing || {}),
      mrp: resolvedPrice,
      salePrice: resolvedPrice,
      rate: resolvedRate,
      baseCarat: resolvedCarat,
    };

    if (data.image?.url && (!Array.isArray(data.images) || data.images.length === 0)) {
      data.images = [{ url: data.image.url, key: data.image.key || '' }];
    } else if (Array.isArray(data.images) && data.images[0]?.url && !data.image?.url) {
      data.image = { url: data.images[0].url, key: data.images[0].key || '' };
    }

    if (!existing && (!Array.isArray(data.categoryIds) || data.categoryIds.length === 0)) {
      const diamondCategory = await Category.findOne({
        $or: [{ slug: 'diamond' }, { name: /^diamonds?$/i }],
        'meta.deletedAt': null,
      })
        .select('_id')
        .lean();
      if (diamondCategory?._id) {
        data.categoryIds = [diamondCategory._id];
      }
    }

    return data;
  }

  async applyPricing(data) {
    if (data.productType === 'silver' || data.productType === 'diamond' || Boolean(data.isOrnate)) return data;
    const metalWeight = Number(data.specifications?.metalWeight);
    if (!metalWeight || metalWeight <= 0) return data;

    const result = await this.previewPricing(data);
    return {
      ...data,
      variants: result.variants,
      pricing: { ...data.pricing, salePrice: result.salePrice },
    };
  }

  _getProductPopulateOptions() {
    return getProductPopulateOptions();
  }

  async _extractSizeChart(product) {
    return extractSizeChart(product);
  }

  _formatSizeChart(chart, categoryName = '') {
    return formatSizeChart(chart, categoryName);
  }

  _buildBaseListFilter(queryParams = {}) {
    return buildBaseListFilter(queryParams);
  }

  async _resolveCategoryFilter(categoryParam) {
    return resolveCategoryFilter(categoryParam);
  }

  async _getWishlistSet(userId) {
    return getWishlistSet(userId);
  }

  _formatHomeProduct(p) {
    return formatHomeProduct(p);
  }

  // ------------------------------- internal shared helpers ----------------------------
  _resolveActorId(userId) {
    return userId || getRequestContext('userId');
  }

  _buildVisibilityCondition(queryParams = {}) {
    const isForApp = isTruthyFlag(queryParams.forapp) || isTruthyFlag(queryParams.forApp);
    return isForApp ? { 'visibility.app': { $ne: false } } : { 'visibility.web': { $ne: false } };
  }

  _buildSoftDeletePayload(actorId) {
    const now = new Date();
    const payload = { status: 'draft', 'meta.deletedAt': now, 'meta.updatedAt': now };
    if (actorId) {
      payload['meta.deletedBy'] = actorId;
      payload['meta.updatedBy'] = actorId;
    }
    return payload;
  }

  async _refreshGroupsSafely(idsOrId, contextLabel = 'product mutation') {
    try {
      if (Array.isArray(idsOrId)) {
        await Promise.allSettled(idsOrId.map((id) => productGroupService.refreshAffectedGroups(id)));
      } else {
        await productGroupService.refreshAffectedGroups(idsOrId);
      }
    } catch (err) {
      console.error(`Error refreshing groups after ${contextLabel}:`, err);
    }
  }

  _applyWishlistFlag(items, wishlistedSet) {
    return (items || []).map((item) => {
      if (!item) return item;
      const itemId = String(item._id || item.id || '');
      return { ...item, inWishlist: wishlistedSet.has(itemId) };
    });
  }

  async _enrichProductDetail(product, userId) {
    const [defaultCertImage, wishlistedSet, sizeChart, reviews] = await Promise.all([
      this._getCachedCertificateImage(),
      this._getWishlistSet(userId),
      this._extractSizeChart(product),
      Review.find({
        productId: product._id,
        status: 'approved',
        'meta.deletedAt': null,
      })
        .sort({ 'review.reviewDate': -1, 'meta.createdAt': -1 })
        .select('-meta')
        .lean(),
    ]);

    const certificateImage = product.certificateImage?.url ? product.certificateImage : defaultCertImage;
    const inWishlist = wishlistedSet.has(String(product._id));

    return withColorStatuses({
      ...product,
      certificateImage,
      inWishlist,
      sizeChart,
      reviews: reviews || [],
    });
  }

  // ------------------------------- caching & background pricing refresh ----------------------------
  _getTenantCache() {
    if (!this._tenantCaches) {
      this._tenantCaches = new Map();
    }
    const key = String(getRequestContext('tenantId') || 'master');
    let entry = this._tenantCaches.get(key);
    if (!entry) {
      entry = { lastPricingRefreshAt: 0, certCache: null, vtoCache: null, pricingRefresh: null };
      this._tenantCaches.set(key, entry);
    }
    return entry;
  }

  _invalidateProductCaches() {
    const cache = this._getTenantCache();
    cache.lastPricingRefreshAt = 0;
    cache.certCache = null;
    cache.vtoCache = null;
    invalidateCaches('bootstrap', 'filters');
  }

  async _getCachedVtoMap() {
    const cache = this._getTenantCache();
    const now = Date.now();
    if (cache.vtoCache && now - cache.vtoCache.at < 60_000) {
      return cache.vtoCache.value;
    }
    const masters = await VTOMaster.find({ status: 'active', 'meta.deletedAt': null })
      .select('bodyPart lightImage darkImage')
      .lean();
    const value = masters.reduce((acc, master) => {
      if (master.bodyPart) {
        acc[master.bodyPart] = {
          lightImage: master.lightImage || null,
          darkImage: master.darkImage || null,
        };
      }
      return acc;
    }, {});
    cache.vtoCache = { value, at: now };
    return value;
  }

  async _getCachedCertificateImage() {
    const cache = this._getTenantCache();
    const now = Date.now();
    if (cache.certCache && now - cache.certCache.at < 60_000) {
      return cache.certCache.value;
    }
    const setting = await Setting.findOne().select('certificateImage').lean();
    const value = setting?.certificateImage || null;
    cache.certCache = { value, at: now };
    return value;
  }

  async refreshCalculatedPrices({ force = false, background = false } = {}) {
    const cache = this._getTenantCache();
    const now = Date.now();
    if (!force && cache.lastPricingRefreshAt && now - cache.lastPricingRefreshAt < 5 * 60 * 1000) {
      return;
    }
    if (cache.pricingRefresh) {
      return background ? undefined : cache.pricingRefresh;
    }

    const runRefresh = (async () => {
      const products = await Product.find({
        productType: { $nin: ['silver', 'diamond'] },
        isOrnate: { $ne: true },
        'meta.deletedAt': null,
      }).lean();
      if (!products.length) return;

      const masters = await loadPricingMasters();
      const writes = [];
      for (const product of products) {
        try {
          const result = calculateProductPricing(product, masters);
          if (!isPricingUnchanged(product, result)) {
            writes.push({
              updateOne: {
                filter: { _id: product._id, 'meta.updatedAt': product.meta?.updatedAt },
                update: { $set: { variants: result.variants, 'pricing.salePrice': result.salePrice } },
              },
            });
          }
        } catch {
          // Skip products that cannot be automatically calculated
        }
      }

      if (writes.length) {
        await Product.bulkWrite(writes);
      }
      cache.lastPricingRefreshAt = Date.now();
    })();

    cache.pricingRefresh = runRefresh;
    const cleanup = runRefresh.finally(() => {
      cache.pricingRefresh = null;
    });

    if (background) {
      cleanup.catch((err) => console.warn('Background pricing refresh failed:', err));
      return;
    }
    await cleanup;
  }

  // ------------------------------- create product ----------------------------
  async create(data, userId) {
    normalizeStoneConfig(data);
    await this._normalizeDiamondProductPayload(data);
    const actorId = this._resolveActorId(userId);
    if (actorId) {
      if (!data.meta) data.meta = {};
      if (!data.meta.createdBy) data.meta.createdBy = actorId;
      if (!data.meta.updatedBy) data.meta.updatedBy = actorId;
    }
    if (data.status && data.status !== 'approved' && data.status !== 'draft') {
      data.status = 'draft';
    }
    if (data.colorImages) {
      data.colorImages = sanitizeColorImages(data.colorImages);
    }
    if (data.basicInfo?.sku) {
      const existingSku = await Product.findOne({ 'basicInfo.sku': data.basicInfo.sku });
      if (existingSku) {
        throw new ApiError(409, `Product with SKU/Tag "${data.basicInfo.sku}" already exists`);
      }
    }

    const created = await Product.create(await this.applyPricing(data));
    await this._refreshGroupsSafely(created._id, 'product creation');
    this._invalidateProductCaches();
    return created;
  }

  // ------------------------------- get one product ----------------------------
  async getOne(id, userId = null, options = {}) {
    this.refreshCalculatedPrices({ background: true });
    const product = await resolveProductByCodeOrId(id, getProductPopulateOptions());
    if (!product) {
      throw new ApiError(404, 'Product not found');
    }
    if (options?.mode === 'admin') {
      return withColorStatuses(product);
    }
    const [enriched, vtoMap] = await Promise.all([
      this._enrichProductDetail(product, userId),
      this._getCachedVtoMap(),
    ]);
    if (options?.mode === 'storefront') {
      return formatStorefrontProductDetail(enriched, { vtoMap });
    }
    return enriched;
  }

  // ------------------------------- get single matched variant by product id + attribute IDs ----------------------------
  async getVariantByAttributes(idOrCode, userId = null, query = {}) {
    this.refreshCalculatedPrices({ background: true });
    const targetId = idOrCode || query.id;
    const product = await resolveProductByCodeOrId(targetId, getProductPopulateOptions());
    if (!product) {
      throw new ApiError(404, `Product "${targetId}" not found`);
    }

    let selectedAttributes = {};
    if (query.selectedAttributes) {
      if (typeof query.selectedAttributes === 'string') {
        try {
          const parsed = JSON.parse(query.selectedAttributes);
          if (parsed && typeof parsed === 'object') selectedAttributes = parsed;
        } catch (_) {}
      } else if (typeof query.selectedAttributes === 'object') {
        selectedAttributes = query.selectedAttributes;
      }
    }

    const attrKeys = [
      'metalPurity',
      'metalColor',
      'caratWeight',
      'diamondType',
      'diamondShape',
      'diamondColor',
      'diamondClarity',
      'diamondQuality',
      'sizeRange',
      'size',
    ];
    attrKeys.forEach((key) => {
      if (query[key] !== undefined && query[key] !== '' && query[key] !== 'null') {
        selectedAttributes[key] = query[key];
      }
    });

    return formatStorefrontVariantResult(product, selectedAttributes);
  }

  // ------------------------------- get product by sku or tag ----------------------------
  async getBySkuOrTag(code, userId = null, query = {}) {
    this.refreshCalculatedPrices({ background: true });
    const product = await resolveProductByCodeOrId(code, getProductPopulateOptions());
    if (!product) {
      throw new ApiError(404, `Product with SKU/Tag "${code}" not found`);
    }

    let selectedAttributes = {};
    if (query.selectedAttributes) {
      if (typeof query.selectedAttributes === 'string') {
        try {
          const parsed = JSON.parse(query.selectedAttributes);
          if (parsed && typeof parsed === 'object') selectedAttributes = parsed;
        } catch (_) {}
      } else if (typeof query.selectedAttributes === 'object') {
        selectedAttributes = query.selectedAttributes;
      }
    }

    const [enriched, vtoMap] = await Promise.all([
      this._enrichProductDetail(product, userId),
      this._getCachedVtoMap(),
    ]);
    return formatStorefrontProductDetail(enriched, {
      selectedAttributes,
      includeAllVariants: String(query.includeAllVariants || '').toLowerCase() === 'true',
      vtoMap,
    });
  }

  // ------------------------------- get all products ----------------------------
  async getAll(queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });
    const { page, limit, skip } = getPagination(queryParams);
    const filter = buildBaseListFilter(queryParams);
    const isStorefrontView = queryParams.view === 'storefront';

    const isForApp = isTruthyFlag(queryParams.forapp) || isTruthyFlag(queryParams.forApp);
    if (isForApp) filter['visibility.app'] = true;
    else if (queryParams.forweb || isStorefrontView) filter['visibility.web'] = true;

    if (queryParams.category) {
      const catFilter = await resolveCategoryFilter(queryParams.category);
      if (catFilter) filter.categoryIds = catFilter;
    }

    if (queryParams.menuItem) {
      if (!mongoose.isValidObjectId(queryParams.menuItem)) {
        throw new ApiError(400, 'Valid menuItem ID is required');
      }
      filter.$and = [...(filter.$and || []), { $or: [{ menuItemIds: queryParams.menuItem }] }];
    }

    if (queryParams.promoBanner) {
      const bannerStr = String(queryParams.promoBanner).trim();
      const matchers = [bannerStr];
      if (mongoose.isValidObjectId(bannerStr)) matchers.push(new mongoose.Types.ObjectId(bannerStr));
      filter.$and = [...(filter.$and || []), { promoBannerIds: { $in: matchers } }];
    }

    let featuredHandpickedIds = [];
    if (queryParams.featured) {
      const featResult = await resolveFeaturedFilter(queryParams.featured, Boolean(queryParams.category));
      featuredHandpickedIds = featResult.featuredHandpickedIds;
      if (featResult.conditions.length) {
        filter.$and = [...(filter.$and || []), ...featResult.conditions];
      }
    }

    if (queryParams.productIds || queryParams.ids) {
      const explicitIds = parseCsvList(queryParams.productIds || queryParams.ids)
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new mongoose.Types.ObjectId(id));
      if (explicitIds.length > 0) {
        featuredHandpickedIds = [...featuredHandpickedIds, ...explicitIds];
        filter.$and = [...(filter.$and || []), { _id: { $in: explicitIds } }];
      }
    }

    let groupMetaByRepId = new Map();
    const shouldIncludeGroups =
      queryParams.includeGroups !== undefined && queryParams.includeGroups !== ''
        ? isTruthyFlag(queryParams.includeGroups)
        : isStorefrontView;
    if (shouldIncludeGroups) {
      try {
        const grouped = await buildGroupListingCondition({
          categoryParam: queryParams.category || null,
          categoryFilter: filter.categoryIds || null,
          featuredHandpickedIds,
        });
        groupMetaByRepId = grouped.groupMetaByRepId;
        filter.$and = [...(filter.$and || []), grouped.condition];
        if (queryParams.category) delete filter.categoryIds;
      } catch (err) {
        console.error('Error querying grouped products in getAll:', err);
      }
    }

    const effectivePrice = getEffectivePriceExpression();
    const priceConditions = buildPriceRangeConditions(queryParams, effectivePrice);
    if (priceConditions.length) {
      filter.$expr = { $and: [{ $ne: [effectivePrice, null] }, ...priceConditions] };
    }

    // Facet counts respect all other filters, but not the current audience selection.
    const facetFilter = { ...filter };
    const shopForGenders = getShopForGenders(queryParams.shopFor);
    const directGenders = !shopForGenders.length ? parseCsvList(queryParams.gender) : [];
    const resolvedGenders = shopForGenders.length ? shopForGenders : directGenders;
    if (resolvedGenders.length) filter['basicInfo.gender'] = { $in: resolvedGenders };

    const dynamicConditions = await buildDynamicCatalogFilters(queryParams);
    if (dynamicConditions.length) {
      filter.$and = [...(filter.$and || []), ...dynamicConditions];
    }

    const facetsQuery =
      queryParams.includeFacets === 'true' ? buildShopForFacets(facetFilter) : Promise.resolve(undefined);

    const listPopulateOptions = [
      { path: 'metalColorIds colorImages.metalColorId', select: 'name colorCode colorCodeEnd' },
      { path: 'typeId shapeId', select: 'name image.url' },
      { path: 'colorId clarityId', select: 'name' },
    ];
    const priceSort = { 'price-low': 1, 'price-high': -1, price_asc: 1, price_desc: -1 }[queryParams.sort];
    const fallbackSortMap = {
      name_asc: { 'basicInfo.title': 1, _id: -1 },
      oldest: { 'meta.createdAt': 1, _id: 1 },
      newest: { productType: 1, 'meta.createdAt': -1, _id: -1 },
      'carat-asc': { carat: 1, _id: -1 },
      'carat-desc': { carat: -1, _id: -1 },
      popular: { 'demoMetrics.soldCount': -1, 'meta.createdAt': -1, _id: -1 },
    };
    const fallbackSort = fallbackSortMap[queryParams.sort] || { productType: 1, 'meta.createdAt': -1, _id: -1 };

    let itemQuery;
    if (priceSort) {
      const pipeline = [
        { $match: Product.find(filter).cast(Product) },
        {
          $set: {
            cataloguePrice: effectivePrice,
            cataloguePriceMissing: { $cond: [{ $eq: [effectivePrice, null] }, 1, 0] },
          },
        },
        { $sort: { cataloguePriceMissing: 1, cataloguePrice: priceSort, _id: -1 } },
        { $skip: skip },
        { $limit: limit },
        {
          $unset: isStorefrontView
            ? ['cataloguePrice', 'cataloguePriceMissing', ...STOREFRONT_UNSET_HEAVY_FIELDS]
            : ['cataloguePrice', 'cataloguePriceMissing'],
        },
      ];
      itemQuery = Product.aggregate(pipeline).then((products) => Product.populate(products, listPopulateOptions));
    } else {
      let query = Product.find(filter);
      if (isStorefrontView) {
        query = query.select(STOREFRONT_LIST_SELECT_FIELDS);
      }
      itemQuery = query.populate(listPopulateOptions).sort(fallbackSort).skip(skip).limit(limit).lean();
    }

    const [items, total, shopFor, wishlistedSet] = await Promise.all([
      itemQuery,
      Product.countDocuments(filter),
      facetsQuery,
      this._getWishlistSet(userId),
    ]);

    const enrichedItems = (items || []).map((rawItem) =>
      withColorStatuses(enrichProductWithGroupMeta(rawItem, groupMetaByRepId))
    );
    const formatted = isStorefrontView ? enrichedItems.map(formatStorefrontProduct) : enrichedItems;
    const finalItems = this._applyWishlistFlag(formatted, wishlistedSet);

    return {
      items: finalItems,
      pagination: getPaginationMeta(total, page, limit),
      facets: shopFor ? { shopFor } : undefined,
    };
  }

  // ------------------------------- get lightweight admin product list ----------------------------
  async getAdminList(queryParams = {}) {
    this.refreshCalculatedPrices({ background: true });
    const { page, limit, skip } = getPagination(queryParams);
    const filter = buildBaseListFilter(queryParams);
    const countsFilter = buildBaseListFilter({ ...queryParams, search: undefined });

    if (queryParams.category && queryParams.category !== 'all') {
      const catFilter = await resolveCategoryFilter(queryParams.category);
      if (catFilter) filter.categoryIds = catFilter;
    }

    const [rawItems, total, totalProducts, categoryAgg] = await Promise.all([
      Product.find(filter)
        .select(ADMIN_LIST_SELECT_FIELDS)
        .populate('categoryIds', 'name slug type')
        .populate('typeId shapeId', 'name image.url')
        .populate('colorId clarityId', 'name')
        .sort({ productType: 1, 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
      Product.countDocuments(countsFilter),
      Product.aggregate([
        { $match: countsFilter },
        { $unwind: '$categoryIds' },
        { $group: { _id: '$categoryIds', count: { $sum: 1 } } },
      ]),
    ]);

    const categoryCounts = {};
    (categoryAgg || []).forEach((row) => {
      if (row?._id) categoryCounts[String(row._id)] = Number(row.count) || 0;
    });

    return {
      items: (rawItems || []).map(formatAdminListProduct).filter(Boolean),
      pagination: getPaginationMeta(total, page, limit),
      facets: { totalProducts, categoryCounts },
    };
  }

  // ------------------------------- get storefront products ----------------------------
  async getStorefrontProducts(queryParams = {}, userId = null) {
    return this.getAll({ ...queryParams, view: 'storefront' }, userId);
  }

  // ------------------------------- get search storefront products ----------------------------
  async getSearchStorefront(queryParams = {}, userId = null) {
    const { items, pagination } = await this.getAll(
      { ...queryParams, view: 'storefront', includeFacets: 'false' },
      userId
    );
    return { items, pagination };
  }

  // ------------------------------- get home products ----------------------------
  async getHomeProducts(queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });
    const limit = Math.min(Number(queryParams.limit) || 24, 50);
    const filter = { 'meta.deletedAt': null, status: 'approved', ...this._buildVisibilityCondition(queryParams) };

    if (queryParams.category) {
      const catFilter = await resolveCategoryFilter(queryParams.category);
      if (catFilter && !(typeof catFilter === 'object' && Array.isArray(catFilter.$in) && catFilter.$in.length === 0)) {
        filter.categoryIds = catFilter;
      }
    }
    if (queryParams.metalName) {
      const reg = new RegExp(escapeRegex(queryParams.metalName), 'i');
      filter.$or = [{ 'ornate.metalName': reg }, { productType: reg }];
    }

    let groupMetaByRepId = new Map();
    try {
      const grouped = await buildGroupListingCondition({
        categoryParam: queryParams.category || null,
        categoryFilter: filter.categoryIds || null,
      });
      groupMetaByRepId = grouped.groupMetaByRepId;
      filter.$and = [...(filter.$and || []), grouped.condition];
      if (queryParams.category) delete filter.categoryIds;
    } catch (err) {
      console.error('Error querying grouped products in getHomeProducts:', err);
    }

    const [items, wishlistedSet] = await Promise.all([
      Product.find(filter)
        .select(CARD_SELECT_FIELDS)
        .populate('metalColorIds colorImages.metalColorId', 'name colorCode colorCodeEnd')
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .limit(limit)
        .lean(),
      this._getWishlistSet(userId),
    ]);

    const enrichedItems = (items || []).map((rawItem) =>
      withColorStatuses(enrichProductWithGroupMeta(rawItem, groupMetaByRepId))
    );
    const formatted = this._applyWishlistFlag(enrichedItems.map(formatHomeProduct), wishlistedSet);

    const gold = [];
    const silver = [];
    const diamond = [];
    items.forEach((raw, i) => {
      const f = formatted[i];
      if (!f) return;
      const type = (raw.productType || '').toLowerCase();
      if (type === 'diamond') {
        diamond.push(f);
      } else if (type !== 'gold' && (raw.isOrnate || type === 'silver')) {
        silver.push(f);
      } else {
        gold.push(f);
      }
    });

    const mostLovedList = gold.slice(0, 8);
    if (mostLovedList.length < 8) {
      formatted.forEach((item) => {
        if (
          mostLovedList.length < 8 &&
          item.productType !== 'diamond' &&
          !mostLovedList.some((g) => String(g._id || g.id) === String(item._id || item.id))
        ) {
          mostLovedList.push(item);
        }
      });
    }

    const silverList = silver.slice(0, 8);
    const trendingList = formatted.filter((item) => item.productType !== 'diamond').slice(0, 8);

    return {
      items: formatted,
      sections: { gold: mostLovedList, mostLoved: mostLovedList, silver: silverList, diamond: diamond.slice(0, 8), trending: trendingList },
      gold: mostLovedList,
      mostLoved: mostLovedList,
      silver: silverList,
      trending: trendingList,
      total: formatted.length,
    };
  }

  // ------------------------------- get home sections with products ----------------------------
  async getHomeSections(queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });
    const sections = await HomeSection.find({ status: 'active', 'visibility.website': { $ne: false } })
      .sort({ order: 1, _id: 1 })
      .lean();
    if (!sections.length) return [];

    const allProductIds = sections.flatMap((sec) =>
      (sec.productIds || [])
        .map((pId) => String(pId?._id || pId || ''))
        .filter((idStr) => idStr && mongoose.isValidObjectId(idStr))
    );
    const uniqueProductIds = [...new Set(allProductIds)];
    const wishlistedSet = await this._getWishlistSet(userId);

    const productMap = new Map();
    if (uniqueProductIds.length > 0) {
      const products = await Product.find({
        _id: { $in: uniqueProductIds.map((id) => new mongoose.Types.ObjectId(id)) },
        'meta.deletedAt': null,
        status: 'approved',
        ...this._buildVisibilityCondition(queryParams),
      })
        .select(CARD_SELECT_FIELDS)
        .populate('metalColorIds colorImages.metalColorId', 'name colorCode colorCodeEnd')
        .lean();

      products.forEach((raw) => {
        const formatted = formatHomeProduct(raw);
        if (!formatted) return;
        const pId = String(raw._id);
        productMap.set(pId, {
          ...formatted,
          _id: raw._id,
          id: pId,
          isSilver: Boolean(raw.isOrnate || String(raw.productType || '').toLowerCase() === 'silver'),
          inWishlist: wishlistedSet.has(pId),
        });
      });
    }

    return sections
      .map((sec) => {
        const curatedProducts = [];
        const seenIds = new Set();
        (sec.productIds || []).forEach((pId) => {
          const pIdStr = String(pId?._id || pId || '');
          if (pIdStr && productMap.has(pIdStr) && !seenIds.has(pIdStr)) {
            seenIds.add(pIdStr);
            curatedProducts.push(productMap.get(pIdStr));
          }
        });
        return {
          _id: sec._id,
          title: sec.title,
          subtitle: sec.subtitle || '',
          slug: sec.slug || '',
          order: sec.order || 0,
          products: curatedProducts,
        };
      })
      .filter((sec) => sec.products.length > 0);
  }

  // ------------------------------- get similar products ----------------------------
  async getSimilarProducts(idOrCode, queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });
    const code = String(idOrCode || '').trim();
    const sourceFilter = mongoose.Types.ObjectId.isValid(code)
      ? { $or: [{ _id: code }, { 'basicInfo.slug': code }, { 'basicInfo.sku': code }] }
      : { $or: [{ 'basicInfo.slug': code }, { 'basicInfo.sku': code }, { 'ornate.tagNo': code }] };

    const product = await Product.findOne(sourceFilter).select('_id categoryIds').lean();
    if (!product) throw new ApiError(404, 'Product not found');

    const categoryIds = (product.categoryIds || []).map((c) => c?._id || c).filter(Boolean);
    const limit = Math.min(Math.max(1, Number(queryParams.limit) || 12), 24);
    if (categoryIds.length === 0) return { items: [], total: 0 };

    const similarFilter = {
      _id: { $ne: product._id },
      'meta.deletedAt': null,
      status: 'approved',
      ...this._buildVisibilityCondition(queryParams),
    };

    let groupMetaByRepId = new Map();
    try {
      const grouped = await buildGroupListingCondition({
        categoryFilter: { $in: categoryIds },
      });
      groupMetaByRepId = grouped.groupMetaByRepId;
      similarFilter.$and = [grouped.condition];
    } catch (err) {
      console.error('Error querying grouped products in getSimilarProducts:', err);
      similarFilter.categoryIds = { $in: categoryIds };
    }

    const [rawItems, wishlistedSet] = await Promise.all([
      Product.find(similarFilter)
        .select('_id basicInfo.title basicInfo.slug pricing price rate carat typeId shapeId colorId clarityId productType isOrnate colorImages metalColorIds variants ornate image images')
        .populate({ path: 'colorImages.metalColorId', select: 'name colorCode colorCodeEnd' })
        .populate({ path: 'metalColorIds', select: 'name colorCode colorCodeEnd' })
        .populate({ path: 'typeId shapeId', select: 'name image.url' })
        .populate({ path: 'colorId clarityId', select: 'name' })
        .limit(limit)
        .lean(),
      this._getWishlistSet(userId),
    ]);

    const items = rawItems
      .map((rawItem) => withColorStatuses(enrichProductWithGroupMeta(rawItem, groupMetaByRepId)))
      .map(formatStorefrontProduct)
      .filter((item) => item && (item.images?.length > 0 || item.image))
      .slice(0, limit)
      .map((item) => ({
        _id: item._id,
        image: item.image,
        images: item.images.slice(0, 3),
        metalColors: item.metalColors,
        basicInfo: { title: item.basicInfo?.title, slug: item.basicInfo?.slug },
        pricing: item.pricing,
        productType: item.productType,
        inWishlist: wishlistedSet.has(String(item._id)),
      }));

    return { items, total: items.length };
  }

  // ------------------------------- get most liked products ----------------------------
  async getMostLiked(queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });
    const limit = Math.min(Number(queryParams.limit) || 6, 24);
    const hasValidProductId = mongoose.isValidObjectId(queryParams.productId);
    const excludedIds = hasValidProductId ? [new mongoose.Types.ObjectId(queryParams.productId)] : [];

    const baseFilter = {
      'meta.deletedAt': null,
      status: 'approved',
      ...this._buildVisibilityCondition(queryParams),
      ...(excludedIds.length > 0 ? { _id: { $nin: excludedIds } } : {}),
    };

    let groupMetaByRepId = new Map();
    try {
      const grouped = await buildGroupListingCondition();
      groupMetaByRepId = grouped.groupMetaByRepId;
      baseFilter.$and = [grouped.condition];
    } catch (err) {
      console.error('Error querying grouped products in getMostLiked:', err);
    }

    const [currentProduct, wishlistedSet] = await Promise.all([
      hasValidProductId
        ? Product.findById(queryParams.productId).select('categoryIds').lean()
        : Promise.resolve(null),
      this._getWishlistSet(userId),
    ]);

    const categoryIds = Array.isArray(currentProduct?.categoryIds) ? currentProduct.categoryIds.filter(Boolean) : [];
    let rawItems = [];

    if (categoryIds.length > 0) {
      rawItems = await Product.find({
        ...baseFilter,
        categoryIds: { $in: categoryIds },
      })
        .select(STOREFRONT_LIST_SELECT_FIELDS)
        .populate('metalColorIds colorImages.metalColorId', 'name colorCode colorCodeEnd')
        .populate('typeId shapeId', 'name image.url')
        .populate('colorId clarityId', 'name')
        .sort({ 'demoMetrics.soldCount': -1, 'meta.createdAt': -1 })
        .limit(limit)
        .lean();
    }

    if (rawItems.length < limit) {
      const pickedIds = [...excludedIds, ...rawItems.map((item) => item._id)];
      const remaining = limit - rawItems.length;
      const fallbackItems = await Product.find({
        ...baseFilter,
        ...(pickedIds.length > 0 ? { _id: { $nin: pickedIds } } : {}),
      })
        .select(STOREFRONT_LIST_SELECT_FIELDS)
        .populate('metalColorIds colorImages.metalColorId', 'name colorCode colorCodeEnd')
        .populate('typeId shapeId', 'name image.url')
        .populate('colorId clarityId', 'name')
        .sort({ 'demoMetrics.soldCount': -1, 'meta.createdAt': -1 })
        .limit(remaining)
        .lean();

      rawItems = [...rawItems, ...fallbackItems];
    }

    const formatted = rawItems
      .map((rawItem) => withColorStatuses(enrichProductWithGroupMeta(rawItem, groupMetaByRepId)))
      .map(formatStorefrontProduct)
      .filter((item) => item && (item.images?.length > 0 || item.image));
    return this._applyWishlistFlag(formatted, wishlistedSet);
  }

  // ------------------------------- get product lookup ----------------------------
  async getLookup(queryParams = {}) {
    this.refreshCalculatedPrices({ background: true });
    const { page, limit, skip } = getPagination(queryParams);
    const conditions = [{ 'meta.deletedAt': null }];

    const resolvedLookupStatus = queryParams.status === 'active' ? 'approved' : queryParams.status;
    if (resolvedLookupStatus && resolvedLookupStatus !== 'all') {
      conditions.push({ status: resolvedLookupStatus });
    } else if (!resolvedLookupStatus) {
      conditions.push({ status: 'approved' });
    }

    const isOrnateSpecified = queryParams.isOrnate !== undefined && queryParams.isOrnate !== '';
    if (queryParams.productType && queryParams.productType !== 'all') {
      const typeCondition = buildLookupProductTypeFilter(queryParams.productType, isOrnateSpecified);
      if (typeCondition) conditions.push(typeCondition);
    }
    if (isOrnateSpecified) {
      conditions.push({ isOrnate: isTruthyFlag(queryParams.isOrnate) ? true : { $ne: true } });
    }
    if (queryParams.category) conditions.push({ categoryIds: queryParams.category });
    if (queryParams.search) {
      const searchConditions = buildProductSearchFilter(queryParams.search);
      if (searchConditions) conditions.push({ $or: searchConditions });
    }

    if (queryParams.primaryOnly !== 'false') {
      const multiGroups = await ProductGroup.find({
        'meta.deletedAt': null,
        'productIds.1': { $exists: true },
      })
        .select('productIds primaryProductId')
        .lean();

      if (multiGroups.length > 0) {
        const secondaryIds = new Set();
        for (const g of multiGroups) {
          const repId = g.primaryProductId || (Array.isArray(g.productIds) ? g.productIds[0] : null);
          if (repId && Array.isArray(g.productIds)) {
            g.productIds.forEach((pid) => {
              if (String(pid) !== String(repId)) secondaryIds.add(String(pid));
            });
          }
        }
        if (secondaryIds.size > 0) {
          conditions.push({
            _id: { $nin: Array.from(secondaryIds).map((id) => new mongoose.Types.ObjectId(id)) },
          });
        }
      }
    }

    const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };
    const [rawItems, total] = await Promise.all([
      Product.find(filter)
        .select('_id basicInfo categoryIds colorImages ornate pricing productType isOrnate specifications status images')
        .populate({ path: 'categoryIds', select: 'name slug' })
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    return { items: rawItems.map(formatLookupProduct), pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- update product ----------------------------
  async update(id, data, userId) {
    normalizeStoneConfig(data);
    delete data.status; // Product update API does not change the status field

    const actorId = this._resolveActorId(userId);
    if (actorId) {
      data['meta.updatedBy'] = actorId;
      data['meta.updatedAt'] = new Date();
    }

    const existing = await Product.findById(id).lean();
    if (!existing) throw new ApiError(404, 'Product not found');

    if (data.demoMetrics || existing.demoMetrics) {
      data.demoMetrics = mergeDemoMetrics(data.demoMetrics, existing.demoMetrics);
    }

    await this._normalizeDiamondProductPayload(data, existing);

    const effectiveProductType = data.productType ?? existing.productType;
    const isFixedPriceProduct =
      effectiveProductType === 'silver' ||
      effectiveProductType === 'diamond' ||
      Boolean(data.isOrnate ?? existing.isOrnate);
    if (!isFixedPriceProduct) {
      const combined = {
        ...existing,
        ...data,
        pricing: { ...existing.pricing, ...data.pricing },
        specifications: { ...existing.specifications, ...data.specifications },
      };
      normalizeStoneConfig(combined);
      Object.assign(data, {
        stoneConfigType: combined.stoneConfigType,
        sideStoneConfigType: combined.sideStoneConfigType,
        centerDiamondRows: combined.centerDiamondRows,
        sideDiamondRows: combined.sideDiamondRows,
        colorStoneRows: combined.colorStoneRows,
        sideColorStoneRows: combined.sideColorStoneRows,
      });
      const calculated = await this.applyPricing(combined);
      data = {
        ...data,
        ...(calculated.variants ? { variants: calculated.variants } : {}),
        ...(calculated.pricing ? { pricing: calculated.pricing } : {}),
      };
    }

    if (data.colorImages) {
      data.colorImages = sanitizeColorImages(data.colorImages);
    }
    if (data.basicInfo?.sku) {
      const duplicate = await Product.findOne({ 'basicInfo.sku': data.basicInfo.sku, _id: { $ne: id } });
      if (duplicate) {
        throw new ApiError(409, `Product with SKU "${data.basicInfo.sku}" already exists`);
      }
    }

    resolveUpdateSlugs(data, existing);

    const product = await Product.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );
    if (!product) throw new ApiError(404, 'Product not found');

    await this._refreshGroupsSafely(product._id, `product update (${id})`);
    this._invalidateProductCaches();
    return product;
  }

  // ------------------------------- update product status ----------------------------
  async updateStatus(id, status, userId) {
    const actorId = this._resolveActorId(userId);
    const validStatus = status === 'approved' || status === 'published' ? 'approved' : 'draft';
    const updatePayload = {
      status: validStatus,
      'meta.updatedAt': new Date(),
      ...(actorId ? { 'meta.updatedBy': actorId } : {}),
    };

    const product = await Product.findOneAndUpdate({ _id: id }, { $set: updatePayload }, { returnDocument: 'after' });
    if (!product) throw new ApiError(404, 'Product not found');

    await this._refreshGroupsSafely(product._id, `status update (${id})`);
    this._invalidateProductCaches();
    return product;
  }

  // ------------------------------- bulk delete products ----------------------------
  async bulkDelete(ids = [], userId) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    const updatePayload = this._buildSoftDeletePayload(this._resolveActorId(userId));
    const result = await Product.updateMany({ _id: { $in: ids } }, { $set: updatePayload });
    await this._refreshGroupsSafely(ids, 'product bulk delete');
    this._invalidateProductCaches();
    return {
      message: `${result.modifiedCount || 0} product(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
      ids,
    };
  }

  // ------------------------------- delete product ----------------------------
  async delete(id, userId) {
    const updatePayload = this._buildSoftDeletePayload(this._resolveActorId(userId));
    const product = await Product.findOneAndUpdate({ _id: id }, { $set: updatePayload }, { returnDocument: 'after' });
    if (!product) throw new ApiError(404, 'Product not found');
    await this._refreshGroupsSafely(id, `product delete (${id})`);
    this._invalidateProductCaches();
    return { message: 'Product deleted successfully', id };
  }

  // ------------------------------- recompute and publish catalogue products ----------------------------
  async recomputeCatalogue(options = {}) {
    const masters = await loadPricingMasters();
    const filter = {
      productType: { $nin: ['silver', 'diamond'] },
      isOrnate: { $ne: true },
      'meta.deletedAt': null,
      ...(options.productId ? { _id: options.productId } : {}),
      ...(options.productIds?.length ? { _id: { $in: options.productIds } } : {}),
    };

    const count = await Product.countDocuments(filter);
    const cursor = Product.find(filter).cursor();
    let processed = 0;
    let updated = 0;
    let skipped = 0;
    const errors = [];

    for (let doc = await cursor.next(); doc != null; doc = await cursor.next()) {
      processed++;
      try {
        const productObj = enforceFixedColorStoneRates(doc.toObject());
        normalizeStoneConfig(productObj);
        const pricingResult = calculateProductPricing(productObj, masters);

        if (pricingResult && Array.isArray(pricingResult.variants) && pricingResult.variants.length > 0) {
          await Product.updateOne(
            { _id: doc._id },
            {
              $set: {
                stoneConfigType: productObj.stoneConfigType || 'centerDiamond',
                colorStoneRows: productObj.colorStoneRows || [],
                sideStoneConfigType: productObj.sideStoneConfigType || 'none',
                sideColorStoneRows: productObj.sideColorStoneRows || [],
                variants: pricingResult.variants,
                'pricing.salePrice': pricingResult.salePrice || 0,
                'meta.updatedAt': new Date(),
              },
            }
          );
          updated++;
        } else {
          skipped++;
        }
      } catch (err) {
        skipped++;
        errors.push({ id: String(doc._id), error: err.message });
      }
    }

    this._invalidateProductCaches();
    return {
      totalFound: count,
      processed,
      updated,
      skipped,
      errorCount: errors.length,
      errors: errors.slice(0, 10),
    };
  }
}

module.exports = new ProductService();
