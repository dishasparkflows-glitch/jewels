const mongoose = require('mongoose');
const Product = require('./product.model');
const Setting = require('../setting/setting.model');
const {
  calculateProductPricing,
  calculateCustomPriceBreakdown,
  loadPricingMasters
} = require('./product.pricing');
const {
  resolveProductByCodeOrId,
  getWishlistSet,
  populateMediaSizes,
  buildAdminFilter,
} = require('./product.query');
const DiamondType = require('../diamondType/diamondType.model');
const DiamondClarity = require('../diamondClarity/diamondClarity.model');
const GemstoneType = require('../gemstoneType/gemstoneType.model');
const GemstoneShape = require('../gemstoneShape/gemstoneShape.model');
const Featured = require('../featured/featured.model');
const Category = require('../category/category.model');
const MenuItem = require('../menuItem/menuItem.model');
const ProductGroup = require('../productGroup/productGroup.model');
const productGroupService = require('../productGroup/productGroup.service');
const HomeSection = require('../homeSection/homeSection.model');
const Review = require('../review/review.model');
const { SHOP_FOR_OPTIONS, getShopForGenders } = require('./product.filters');
const ApiError = require('../../utils/ApiError');
const { getRequestContext } = require('../../utils/context');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const cloudflareR2 = require('../../utils/cloudflareR2');
const {
  withColorStatuses,
  sanitizeColorImages,
  isPricingUnchanged,
  formatHomeProduct,
  formatStorefrontProduct,
  formatStorefrontProductDetail,
  formatAdminListProduct,
  formatLookupProduct,
  buildProductSearchFilter,
  buildProductTypeFilter,
  buildLookupProductTypeFilter,
  getEffectivePriceExpression,
  parsePriceRangeTokens,
  buildPriceRangeConditions,
  getProductPopulateOptions,
  extractSizeChart,
  formatSizeChart,
} = require('./product.utils');

function normalizeStoneConfig(data) {
  if (!data) return data;

  if (typeof data.colorStoneRows === 'string') {
    try { data.colorStoneRows = JSON.parse(data.colorStoneRows); } catch (e) { data.colorStoneRows = []; }
  }
  if (typeof data.sideColorStoneRows === 'string') {
    try { data.sideColorStoneRows = JSON.parse(data.sideColorStoneRows); } catch (e) { data.sideColorStoneRows = []; }
  }
  if (typeof data.centerDiamondRows === 'string') {
    try { data.centerDiamondRows = JSON.parse(data.centerDiamondRows); } catch (e) { data.centerDiamondRows = []; }
  }
  if (typeof data.sideDiamondRows === 'string') {
    try { data.sideDiamondRows = JSON.parse(data.sideDiamondRows); } catch (e) { data.sideDiamondRows = []; }
  }

  // Normalize ID fields for colorStoneRows
  if (Array.isArray(data.colorStoneRows)) {
    data.colorStoneRows = data.colorStoneRows.map((r) => {
      const diamondTypeId = r.diamondTypeId?._id || r.diamondTypeId;
      const caratWeight = Number(r.caratWeight || 0);
      if (caratWeight > 0 && !diamondTypeId) {
        throw new ApiError(400, 'Select diamond type for every color stone row');
      }
      return {
        diamondTypeId,
        diamondShapeId: r.diamondShapeId?._id || r.diamondShapeId,
        caratWeight,
        pricePerCarat: Number(r.pricePerCarat || 3000),
      };
    }).filter((r) => r.diamondTypeId && r.caratWeight > 0);
  }

  // Normalize ID fields for sideColorStoneRows
  if (Array.isArray(data.sideColorStoneRows)) {
    data.sideColorStoneRows = data.sideColorStoneRows.map((r) => {
      const diamondTypeId = r.diamondTypeId?._id || r.diamondTypeId;
      const caratWeight = Number(r.caratWeight || 0);
      if (caratWeight > 0 && !diamondTypeId) {
        throw new ApiError(400, 'Select diamond type for every side color stone row');
      }
      return {
        diamondTypeId,
        diamondShapeId: r.diamondShapeId?._id || r.diamondShapeId,
        caratWeight,
        pieces: Number(r.pieces || 0),
        pricePerCarat: Number(r.pricePerCarat || 3000),
      };
    }).filter((r) => r.diamondTypeId && r.caratWeight > 0);
  }

  // Mutual Exclusivity: centerDiamond vs colorStone
  if (data.stoneConfigType === 'colorStone') {
    data.centerDiamondRows = [];
  } else if (data.stoneConfigType === 'centerDiamond') {
    data.colorStoneRows = [];
  }

  // Side Stone Configuration
  const hasSideDia = Array.isArray(data.sideDiamondRows) && data.sideDiamondRows.length > 0;
  const hasSideCs = Array.isArray(data.sideColorStoneRows) && data.sideColorStoneRows.length > 0;

  if (!hasSideDia) data.sideDiamondRows = [];
  if (!hasSideCs) data.sideColorStoneRows = [];

  if (hasSideDia && hasSideCs) data.sideStoneConfigType = 'both';
  else if (hasSideCs) data.sideStoneConfigType = 'sideColorStone';
  else if (hasSideDia) data.sideStoneConfigType = 'sideDiamond';
  else data.sideStoneConfigType = data.sideStoneConfigType || 'none';

  // Clean variant fields
  if (Array.isArray(data.variants)) {
    data.variants.forEach((v) => {
      if (data.stoneConfigType === 'centerDiamond') {
        v.colorStoneCost = 0;
        v.colorStoneWeight = 0;
        v.colorStoneRate = 0;
      } else if (data.stoneConfigType === 'colorStone') {
        v.centerDiamondCost = 0;
        v.centerDiamondWeight = 0;
        v.centerDiamondRate = 0;
      }
      if (!hasSideCs) {
        v.sideColorStoneCost = 0;
        v.sideColorStoneWeight = 0;
        v.sideColorStoneRate = 0;
      }
    });
  }

  return data;
}

class ProductService {
  normalizeStoneConfig(data) {
    return normalizeStoneConfig(data);
  }

  async _populateMediaSizes(product) {
    return populateMediaSizes(product);
  }

  async calculateCustomPrice(data) {
    return calculateCustomPriceBreakdown(data);
  }
  async previewPricing(data) {
    normalizeStoneConfig(data);
    return calculateProductPricing(data, await loadPricingMasters());
  }

  async applyPricing(data) {
    if (data.productType === 'silver' || Boolean(data.isOrnate)) return data;
    const metalWeight = Number(data.specifications?.metalWeight);
    if (!metalWeight || metalWeight <= 0) {
      return data;
    }
    const result = await this.previewPricing(data);
    return {
      ...data,
      variants: result.variants,
      pricing: { ...data.pricing, salePrice: result.salePrice }
    };
  }

  // Refresh calculated prices before DB filtering/sorting so listing prices and
  // detail prices use the same current master rates. Manual/ERP rows are untouched.
  _invalidateProductCaches() {
    this._lastPricingRefreshAt = 0;
    if (this._detailCache) this._detailCache.clear();
  }

  async _getCachedCertificateImage() {
    const now = Date.now();
    if (this._certCache && now - this._certCache.at < 60_000) {
      return this._certCache.value;
    }
    const setting = await Setting.findOne().select('certificateImage').lean();
    const value = setting?.certificateImage || null;
    this._certCache = { value, at: now };
    return value;
  }

  async refreshCalculatedPrices({ force = false, background = false } = {}) {
    const now = Date.now();
    if (!force && this._lastPricingRefreshAt && now - this._lastPricingRefreshAt < 5 * 60 * 1000) {
      return;
    }
    if (this.pricingRefresh) {
      return background ? undefined : this.pricingRefresh;
    }

    const runRefresh = (async () => {
      const products = await Product.find({
        productType: { $ne: 'silver' },
        isOrnate: { $ne: true },
        'meta.deletedAt': null
      }).lean();
      if (!products.length) return;
      const masters = await loadPricingMasters();
      const writes = [];
      for (const product of products) {
        try {
          const result = calculateProductPricing(product, masters);
          const unchanged = isPricingUnchanged(product, result);
          if (!unchanged) {
            writes.push({
              updateOne: {
                filter: {
                  _id: product._id,
                  'meta.updatedAt': product.meta?.updatedAt
                },
                update: {
                  $set: {
                    variants: result.variants,
                    'pricing.salePrice': result.salePrice
                  }
                }
              }
            });
          }
        } catch (err) {
          // Skip products that cannot be automatically calculated
          continue;
        }
      }
      if (writes.length) {
        await Product.bulkWrite(writes);
        if (this._detailCache) this._detailCache.clear();
      }
      this._lastPricingRefreshAt = Date.now();
    })();

    this.pricingRefresh = runRefresh;
    const cleanup = runRefresh.finally(() => {
      this.pricingRefresh = null;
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
    const actorId = userId || getRequestContext('userId');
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
      const existingSku = await Product.findOne({
        'basicInfo.sku': data.basicInfo.sku
      });
      if (existingSku) {
        throw new ApiError(
          409,
          `Product with SKU/Tag "${data.basicInfo.sku}" already exists`
        );
      }
    }

    const created = await Product.create(await this.applyPricing(data));
    try {
      await productGroupService.refreshAffectedGroups(created._id);
    } catch (err) {
      console.error('Error refreshing groups after product creation:', err);
    }
    return created;
  }

  async _getWishlistSet(userId) {
    return getWishlistSet(userId);
  }

  // ------------------------------- get one product ----------------------------
  async getOne(id, userId = null, options = {}) {
    // Never block single-product loads with a full-catalog pricing scan
    this.refreshCalculatedPrices({ background: true });
    const product = await resolveProductByCodeOrId(id, this._getProductPopulateOptions());
    if (!product) {
      throw new ApiError(404, 'Product not found');
    }

    if (options?.mode === 'admin') {
      return withColorStatuses(product);
    }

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

    const certificateImage = product.certificateImage?.url
      ? product.certificateImage
      : defaultCertImage;

    const inWishlist = wishlistedSet.has(String(product._id));

    return withColorStatuses({ ...product, certificateImage, inWishlist, sizeChart, reviews: reviews || [] });
  }

  // ------------------------------- get product by sku or tag ----------------------------
  async getBySkuOrTag(code, userId = null) {
    // Never block product detail loads with a full-catalog pricing scan
    this.refreshCalculatedPrices({ background: true });

    if (!this._detailCache) {
      this._detailCache = new Map();
    }

    const cacheKey = String(code || '').trim();
    const cached = this._detailCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 60_000) {
      if (!userId) return cached.data;
      const wishlistedSet = await this._getWishlistSet(userId);
      return {
        ...cached.data,
        inWishlist: wishlistedSet.has(String(cached.data._id)),
      };
    }

    const product = await resolveProductByCodeOrId(code, this._getProductPopulateOptions());
    if (!product) {
      throw new ApiError(404, `Product with SKU/Tag "${code}" not found`);
    }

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

    const certificateImage = product.certificateImage?.url
      ? product.certificateImage
      : defaultCertImage;

    const baseProduct = withColorStatuses({
      ...product,
      certificateImage,
      inWishlist: false,
      sizeChart,
      reviews: reviews || [],
    });
    const formattedBase = formatStorefrontProductDetail(baseProduct);

    if (this._detailCache.size >= 200) {
      const oldestKey = this._detailCache.keys().next().value;
      if (oldestKey !== undefined) this._detailCache.delete(oldestKey);
    }
    this._detailCache.set(cacheKey, { data: formattedBase, at: Date.now() });

    const inWishlist = wishlistedSet.has(String(product._id));
    return inWishlist ? { ...formattedBase, inWishlist: true } : formattedBase;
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

  // Shared base filter for product listing (search, productType, isOrnate, status)
  _buildBaseListFilter(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };

    const searchParam = queryParams.search || queryParams.q;
    if (searchParam) {
      const searchConditions = buildProductSearchFilter(searchParam);
      if (searchConditions) {
        filter.$and = [...(filter.$and || []), { $or: searchConditions }];
      }
    }

    const isOrnateSpecified =
      queryParams.isOrnate !== undefined && queryParams.isOrnate !== '';
    if (queryParams.productType) {
      const typeCondition = buildProductTypeFilter(
        queryParams.productType,
        isOrnateSpecified
      );
      if (typeCondition) {
        filter.$and = [...(filter.$and || []), typeCondition];
      }
    }

    if (isOrnateSpecified) {
      const isO =
        queryParams.isOrnate === 'true' || queryParams.isOrnate === true;
      filter.$and = [
        ...(filter.$and || []),
        { isOrnate: isO ? true : { $ne: true } },
      ];
    }

    const resolvedStatus =
      queryParams.status === 'active' ? 'approved' : queryParams.status;
    if (queryParams.view === 'storefront') {
      filter.status = 'approved';
    } else if (resolvedStatus && resolvedStatus !== 'all') {
      filter.status = resolvedStatus;
    } else if (!resolvedStatus && !isOrnateSpecified) {
      filter.status = 'approved';
    }

    return filter;
  }

  async _resolveCategoryFilter(categoryParam) {
    if (!categoryParam) return null;
    const catInputs = String(categoryParam)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!catInputs.length) return null;

    const validIds = catInputs.filter((id) => mongoose.isValidObjectId(id));
    const slugsOrNames = catInputs.filter((id) => !mongoose.isValidObjectId(id));

    let resolvedIds = [...validIds];
    if (slugsOrNames.length) {
      const catDocs = await Category.find({
        $or: [
          { slug: { $in: slugsOrNames.map((s) => s.toLowerCase()) } },
          { name: { $in: slugsOrNames.map((s) => new RegExp(`^${s}$`, 'i')) } },
        ],
        'meta.deletedAt': null,
      }).distinct('_id');
      resolvedIds = [...new Set([...resolvedIds, ...catDocs.map(String)])];
    }

    if (resolvedIds.length === 0) return { $in: [] };
    const objectIds = resolvedIds.map((id) =>
      mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : id
    );
    return objectIds.length === 1 ? objectIds[0] : { $in: objectIds };
  }

  // ------------------------------- get all products ----------------------------
  async getAll(queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });
    const { page, limit, skip } = getPagination(queryParams);
    const filter = this._buildBaseListFilter(queryParams);

    // Platform visibility filter (web / app)
    if (queryParams.forweb || queryParams.view === 'storefront') {
      filter['visibility.web'] = true;
    }
    if (queryParams.forapp) {
      filter['visibility.app'] = true;
    }

    if (queryParams.category) {
      const catFilter = await this._resolveCategoryFilter(queryParams.category);
      if (catFilter) {
        filter.categoryIds = catFilter;
      }
    }

    if (queryParams.menuItem) {
      if (!mongoose.isValidObjectId(queryParams.menuItem))
        throw new ApiError(400, 'Valid menuItem ID is required');
      filter.$and = [
        ...(filter.$and || []),
        { $or: [{ menuItemIds: queryParams.menuItem }] }
      ];
    }

    if (queryParams.promoBanner) {
      const bannerStr = String(queryParams.promoBanner).trim();
      const matchers = [bannerStr];
      if (mongoose.isValidObjectId(bannerStr)) {
        matchers.push(new mongoose.Types.ObjectId(bannerStr));
      }
      filter.$and = [
        ...(filter.$and || []),
        { promoBanner: { $in: matchers } },
      ];
    }

    // Dynamic Filter: Featured showcase / campaign
    let featuredHandpickedIds = [];
    if (queryParams.featured) {
      let featDoc = null;
      if (mongoose.isValidObjectId(queryParams.featured)) {
        featDoc = await Featured.findOne({ _id: queryParams.featured, 'meta.deletedAt': null }).lean();
      }
      if (!featDoc) {
        const clean = String(queryParams.featured).toLowerCase().trim();
        featDoc = await Featured.findOne({
          $or: [
            { slug: clean },
            { name: new RegExp(`^${clean}$`, 'i') },
            { name: new RegExp(`^${clean.replace(/-/g, ' ')}$`, 'i') },
          ],
          'meta.deletedAt': null,
        }).lean();
      }

      if (featDoc) {
        const featProductIds = (featDoc.productIds || []).map((id) => (id._id ? id._id.toString() : id.toString())).filter(Boolean);
        if (featProductIds.length > 0) {
          featuredHandpickedIds = featProductIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
          if (featuredHandpickedIds.length > 0) {
            filter.$and = [
              ...(filter.$and || []),
              { _id: { $in: featuredHandpickedIds } },
            ];
          }
        } else if (featDoc.categoryId) {
          // If productIds is empty, display products of that category
          const catId = featDoc.categoryId._id ? featDoc.categoryId._id.toString() : featDoc.categoryId.toString();
          if (!queryParams.category) {
            filter.$and = [
              ...(filter.$and || []),
              { categoryIds: mongoose.Types.ObjectId.isValid(catId) ? new mongoose.Types.ObjectId(catId) : catId },
            ];
          }
        } else if (featDoc.menuItemIds?.length) {
          filter.$and = [
            ...(filter.$and || []),
            { menuItemIds: { $in: featDoc.menuItemIds } },
          ];
        }
      }
    }

    if (queryParams.productIds || queryParams.ids) {
      const explicitIds = String(queryParams.productIds || queryParams.ids).split(',').map((s) => s.trim()).filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));
      if (explicitIds.length > 0) {
        featuredHandpickedIds = [...featuredHandpickedIds, ...explicitIds];
        filter.$and = [
          ...(filter.$and || []),
          { _id: { $in: explicitIds } },
        ];
      }
    }

    // Grouping support using existing product_groups collection (zero $lookup, zero cache collection)
    let groupMetaByRepId = new Map();
    const shouldIncludeGroups = queryParams.includeGroups === 'true' || queryParams.includeGroups === true || queryParams.view === 'storefront';
    if (shouldIncludeGroups) {
      try {
        // 1. Find all active groups (filter by category if requested)
        const groupFilter = {
          status: 'active',
          'meta.deletedAt': null,
        };

        if (queryParams.category) {
          const catProductIds = await Product.find({
            categoryIds: queryParams.category,
            'meta.deletedAt': null,
          }).distinct('_id');

          groupFilter.$or = [
            { categoryId: queryParams.category },
            { productIds: { $in: catProductIds } },
          ];
        }

        const activeGroups = await ProductGroup.find(groupFilter)
          .select('_id groupCode groupName slug description productIds primaryProductId categoryId')
          .lean();

        // 2. Resolve representative product IDs for active groups
        const repProductIds = [];
        for (const group of activeGroups) {
          let repId = group.primaryProductId;
          if (!repId && group.productIds?.length) {
            repId = await productGroupService.recalculateGroupRepresentative(group._id);
          }
          if (repId) {
            repProductIds.push(repId);
            groupMetaByRepId.set(String(repId), group);
          }
        }

        // 3. Union of all member product IDs across all active groups
        const allGroupedMemberIds = await ProductGroup.distinct('productIds', {
          status: 'active',
          'meta.deletedAt': null,
        });

        // 4. Construct listing condition: representatives of active groups + eligible standalone products
        const standaloneFilter = {
          _id: { $nin: allGroupedMemberIds },
        };
        if (queryParams.category) {
          standaloneFilter.categoryIds = queryParams.category;
        }

        const groupListingCondition = {
          $or: [
            { _id: { $in: repProductIds } },
            ...(featuredHandpickedIds.length ? [{ _id: { $in: featuredHandpickedIds } }] : []),
            standaloneFilter,
          ],
        };
        filter.$and = [...(filter.$and || []), groupListingCondition];

        // Clear top-level categoryIds as it is handled by the $or branches
        if (queryParams.category) {
          delete filter.categoryIds;
        }
      } catch (err) {
        console.error('Error querying grouped products in getAll:', err);
      }
    }

    // Match the positive price precedence used by storefront product cards.
    const effectivePrice = getEffectivePriceExpression();
    const priceConditions = buildPriceRangeConditions(
      queryParams,
      effectivePrice
    );
    if (priceConditions.length)
      filter.$expr = {
        $and: [{ $ne: [effectivePrice, null] }, ...priceConditions]
      };
    // Facet counts respect all other filters, but not the current audience selection.
    const facetFilter = { ...filter };
    const genders = getShopForGenders(queryParams.shopFor);
    if (genders.length) filter['basicInfo.gender'] = { $in: genders };

    // Dynamic Filter: Diamond & Stone Filters (diamondFilter array or comma string)
    const rawDiamondFilter = queryParams.diamondFilter || (queryParams.filter && queryParams.filter.diamondFilter);
    if (rawDiamondFilter) {
      const rawFilters = Array.isArray(rawDiamondFilter)
        ? rawDiamondFilter
        : String(rawDiamondFilter).split(',').map((s) => s.trim()).filter(Boolean);
      const activeFilters = [...new Set(rawFilters.filter(Boolean))];

      if (activeFilters.length > 0) {
        const typeConditions = [];
        const colorstoneConditions = [];
        const placementConditions = [];
        const otherConditions = [];

        for (const df of activeFilters) {
          if (df === 'labgrown' || df === 'lab_grown') {
            const labTypes = await DiamondType.find({
              name: { $regex: /lab/i },
              'meta.deletedAt': null,
            }).distinct('_id');
            typeConditions.push({
              $or: [
                { 'variants.diamondTypeId': { $in: labTypes } },
                { 'centerDiamondRows.diamondTypeId': { $in: labTypes } },
                { 'sideDiamondRows.diamondTypeId': { $in: labTypes } },
                { 'colorStoneRows.diamondTypeId': { $in: labTypes } },
                { 'sideColorStoneRows.diamondTypeId': { $in: labTypes } },
                { 'variants.combination': { $regex: /lab\s*grown/i } },
              ],
            });
          } else if (df === 'natural') {
            const naturalTypes = await DiamondType.find({
              name: { $regex: /natural/i },
              'meta.deletedAt': null,
            }).distinct('_id');
            typeConditions.push({
              $or: [
                { 'variants.diamondTypeId': { $in: naturalTypes } },
                { 'centerDiamondRows.diamondTypeId': { $in: naturalTypes } },
                { 'sideDiamondRows.diamondTypeId': { $in: naturalTypes } },
                { 'colorStoneRows.diamondTypeId': { $in: naturalTypes } },
                { 'sideColorStoneRows.diamondTypeId': { $in: naturalTypes } },
                { 'variants.combination': { $regex: /natural/i } },
              ],
            });
          } else if (df === 'colorstone' || df === 'colorStone') {
            colorstoneConditions.push({
              $or: [
                { stoneConfigType: 'colorStone' },
                { 'colorStoneRows.0': { $exists: true } },
                { 'variants.colorStoneCost': { $gt: 0 } },
                { 'variants.colorStoneWeight': { $gt: 0 } },
                { 'sideColorStoneRows.0': { $exists: true } },
                { 'variants.sideColorStoneCost': { $gt: 0 } },
                { 'variants.sideColorStoneWeight': { $gt: 0 } },
              ],
            });
          } else if (df === 'center_colorstone') {
            colorstoneConditions.push({
              $or: [
                { stoneConfigType: 'colorStone' },
                { 'colorStoneRows.0': { $exists: true } },
                { 'variants.colorStoneCost': { $gt: 0 } },
                { 'variants.colorStoneWeight': { $gt: 0 } },
              ],
            });
          } else if (df === 'side_colorstone') {
            colorstoneConditions.push({
              $or: [
                { sideStoneConfigType: { $in: ['sideColorStone', 'both'] } },
                { 'sideColorStoneRows.0': { $exists: true } },
                { 'variants.sideColorStoneCost': { $gt: 0 } },
                { 'variants.sideColorStoneWeight': { $gt: 0 } },
              ],
            });
          } else if (df === 'center') {
            placementConditions.push({
              $and: [
                {
                  stoneConfigType: { $ne: 'colorStone' },
                  $or: [
                    { 'centerDiamondRows.0': { $exists: true } },
                    { 'variants.centerDiamondCost': { $gt: 0 } },
                  ],
                },
                {
                  $or: [
                    { sideStoneConfigType: { $ne: 'sideDiamond' } },
                    { 'sideDiamondRows.0': { $exists: false } },
                    { sideDiamondRows: { $size: 0 } },
                    { 'variants.sideDiamondCost': { $exists: false } },
                    { 'variants.sideDiamondCost': { $lte: 0 } },
                  ],
                },
              ],
            });
          } else if (df === 'side') {
            placementConditions.push({
              $and: [
                {
                  sideStoneConfigType: { $ne: 'sideColorStone' },
                  $or: [
                    { 'sideDiamondRows.0': { $exists: true } },
                    { 'variants.sideDiamondCost': { $gt: 0 } },
                    { 'variants.sideDiamondWeight': { $gt: 0 } },
                  ],
                },
                {
                  $or: [
                    { stoneConfigType: { $ne: 'centerDiamond' } },
                    { 'centerDiamondRows.0': { $exists: false } },
                    { centerDiamondRows: { $size: 0 } },
                    { 'variants.centerDiamondCost': { $exists: false } },
                    { 'variants.centerDiamondCost': { $lte: 0 } },
                  ],
                },
              ],
            });
          } else if (df === 'both') {
            placementConditions.push({
              $and: [
                {
                  stoneConfigType: { $ne: 'colorStone' },
                  $or: [
                    { 'centerDiamondRows.0': { $exists: true } },
                    { 'variants.centerDiamondCost': { $gt: 0 } },
                  ],
                },
                {
                  sideStoneConfigType: { $ne: 'sideColorStone' },
                  $or: [
                    { 'sideDiamondRows.0': { $exists: true } },
                    { 'variants.sideDiamondCost': { $gt: 0 } },
                    { 'variants.sideDiamondWeight': { $gt: 0 } },
                  ],
                },
              ],
            });
          } else if (df === 'plain' || df === 'no_stones') {
            otherConditions.push({
              $and: [
                { $or: [{ 'centerDiamondRows.0': { $exists: false } }, { centerDiamondRows: { $size: 0 } }] },
                { $or: [{ 'sideDiamondRows.0': { $exists: false } }, { sideDiamondRows: { $size: 0 } }] },
                { $or: [{ 'colorStoneRows.0': { $exists: false } }, { colorStoneRows: { $size: 0 } }] },
                { $or: [{ 'sideColorStoneRows.0': { $exists: false } }, { sideColorStoneRows: { $size: 0 } }] },
                { $or: [{ 'variants.centerDiamondCost': { $exists: false } }, { 'variants.centerDiamondCost': { $lte: 0 } }] },
                { $or: [{ 'variants.sideDiamondCost': { $exists: false } }, { 'variants.sideDiamondCost': { $lte: 0 } }] },
                { $or: [{ 'variants.colorStoneCost': { $exists: false } }, { 'variants.colorStoneCost': { $lte: 0 } }] },
                { $or: [{ 'variants.sideColorStoneCost': { $exists: false } }, { 'variants.sideColorStoneCost': { $lte: 0 } }] },
              ],
            });
          } else {
            const rawId = df.startsWith('type_') ? df.replace('type_', '') : df;
            if (mongoose.Types.ObjectId.isValid(rawId)) {
              const typeObjId = new mongoose.Types.ObjectId(rawId);
              typeConditions.push({
                $or: [
                  { 'variants.diamondTypeId': typeObjId },
                  { 'centerDiamondRows.diamondTypeId': typeObjId },
                  { 'sideDiamondRows.diamondTypeId': typeObjId },
                  { 'colorStoneRows.diamondTypeId': typeObjId },
                  { 'sideColorStoneRows.diamondTypeId': typeObjId },
                ],
              });
            }
          }
        }

        if (typeConditions.length > 0) {
          filter.$and = [...(filter.$and || []), typeConditions.length > 1 ? { $or: typeConditions } : typeConditions[0]];
        }
        if (colorstoneConditions.length > 0) {
          filter.$and = [...(filter.$and || []), colorstoneConditions.length > 1 ? { $or: colorstoneConditions } : colorstoneConditions[0]];
        }
        if (placementConditions.length > 0) {
          filter.$and = [...(filter.$and || []), placementConditions.length > 1 ? { $or: placementConditions } : placementConditions[0]];
        }
        if (otherConditions.length > 0) {
          filter.$and = [...(filter.$and || []), otherConditions.length > 1 ? { $or: otherConditions } : otherConditions[0]];
        }
      }
    }

    // Dynamic Filter: Diamond Type
    if (queryParams.diamondType) {
      const types = String(queryParams.diamondType).split(',').map((s) => s.trim()).filter(Boolean);
      if (types.length) {
        const dtDocs = await DiamondType.find({
          $or: [
            { _id: { $in: types.filter((t) => mongoose.isValidObjectId(t)) } },
            { name: { $in: types.map((t) => new RegExp(`^${t}$`, 'i')) } },
          ],
        }).distinct('_id');
        const typeIds = dtDocs.length ? dtDocs : types.filter((t) => mongoose.isValidObjectId(t));
        const regexList = types.map((t) => new RegExp(t, 'i'));

        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              ...(typeIds.length ? [
                { 'centerDiamondRows.diamondTypeId': { $in: typeIds } },
                { 'sideDiamondRows.diamondTypeId': { $in: typeIds } },
                { 'variants.diamondTypeId': { $in: typeIds } },
              ] : []),
              { 'basicInfo.title': { $in: regexList } },
              { 'basicInfo.description': { $in: regexList } },
            ],
          },
        ];
      }
    }

    // Dynamic Filter: Diamond Clarity
    if (queryParams.clarity) {
      const clarities = String(queryParams.clarity).split(',').map((s) => s.trim()).filter(Boolean);
      if (clarities.length) {
        const dcDocs = await DiamondClarity.find({
          $or: [
            { _id: { $in: clarities.filter((c) => mongoose.isValidObjectId(c)) } },
            { name: { $in: clarities.map((c) => new RegExp(`^${c}$`, 'i')) } },
          ],
        }).distinct('_id');
        const clarityIds = dcDocs.length ? dcDocs : clarities.filter((c) => mongoose.isValidObjectId(c));
        const regexList = clarities.map((c) => new RegExp(c, 'i'));

        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              ...(clarityIds.length ? [
                { 'centerDiamondRows.diamondClarityId': { $in: clarityIds } },
                { 'sideDiamondRows.diamondClarityId': { $in: clarityIds } },
                { 'variants.diamondClarityId': { $in: clarityIds } },
              ] : []),
              { 'basicInfo.title': { $in: regexList } },
              { 'basicInfo.description': { $in: regexList } },
            ],
          },
        ];
      }
    }

    // Dynamic Filter: Gemstone (also supports Angara alias stone_names)
    const gemstoneParam = queryParams.gemstone || queryParams.stone_names;
    if (gemstoneParam) {
      const gemstones = String(gemstoneParam).split(',').map((s) => s.trim()).filter(Boolean);
      if (gemstones.length) {
        const gtDocs = await GemstoneType.find({
          $or: [
            { _id: { $in: gemstones.filter((g) => mongoose.isValidObjectId(g)) } },
            { slug: { $in: gemstones.map((g) => g.toLowerCase()) } },
            { name: { $in: gemstones.map((g) => new RegExp(`^${g}$`, 'i')) } },
          ],
        }).lean();
        const stoneIds = gtDocs.map((d) => d._id);
        const stoneNames = gtDocs.length ? gtDocs.map((d) => d.name) : gemstones;
        const regexList = stoneNames.map((n) => new RegExp(n, 'i'));

        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              ...(stoneIds.length ? [
                { gemstoneTypeIds: { $in: stoneIds } },
              ] : []),
              { gemstone: { $in: stoneNames } },
              { 'specifications.gemstone': { $in: stoneNames } },
              { 'basicInfo.title': { $in: regexList } },
              { 'basicInfo.description': { $in: regexList } },
            ],
          },
        ];
      }
    }

    // Dynamic Filter: Gemstone Shape (also supports Angara alias stone_shapes)
    const gemstoneShapeParam = queryParams.gemstoneShape || queryParams.stone_shapes;
    if (gemstoneShapeParam) {
      const shapes = String(gemstoneShapeParam).split(',').map((s) => s.trim()).filter(Boolean);
      if (shapes.length) {
        const gsDocs = await GemstoneShape.find({
          $or: [
            { _id: { $in: shapes.filter((sh) => mongoose.isValidObjectId(sh)) } },
            { code: { $in: shapes.map((sh) => sh.toLowerCase()) } },
            { name: { $in: shapes.map((sh) => new RegExp(`^${sh}$`, 'i')) } },
          ],
        }).lean();
        const shapeIds = gsDocs.map((d) => d._id);
        const shapeNames = gsDocs.length ? gsDocs.map((d) => d.name) : shapes;
        const regexList = shapeNames.map((sh) => new RegExp(sh, 'i'));

        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              ...(shapeIds.length ? [
                { gemstoneShapeIds: { $in: shapeIds } },
                { 'centerDiamondRows.diamondShapeId': { $in: shapeIds } },
              ] : []),
              { gemstoneShape: { $in: shapeNames } },
              { 'specifications.gemstoneShape': { $in: shapeNames } },
              { 'basicInfo.title': { $in: regexList } },
              { 'basicInfo.description': { $in: regexList } },
            ],
          },
        ];
      }
    }

    // Dynamic Filter: Carat Weight
    if (queryParams.carat) {
      const carats = String(queryParams.carat).split(',').map((s) => s.trim()).filter(Boolean);
      if (carats.length) {
        const numericCarats = carats
          .map((c) => parseFloat(c.replace(/[^\d.]/g, '')))
          .filter((n) => !isNaN(n));
        const orBranches = [];
        if (numericCarats.length) {
          numericCarats.forEach((num) => {
            orBranches.push(
              { 'centerDiamondRows.caratWeight': { $gte: num - 0.25, $lte: num + 0.25 } },
              { 'variants.caratWeight': { $gte: num - 0.25, $lte: num + 0.25 } },
              { 'pricing.baseCarat': { $gte: num - 0.25, $lte: num + 0.25 } }
            );
          });
        }
        carats.forEach((c) => {
          orBranches.push({ 'basicInfo.title': new RegExp(c, 'i') });
        });
        if (orBranches.length) {
          filter.$and = [...(filter.$and || []), { $or: orBranches }];
        }
      }
    }

    // Dynamic Filter: Collections
    if (queryParams.collection) {
      const collectionVals = String(queryParams.collection).split(',').map((s) => s.trim()).filter(Boolean);
      if (collectionVals.length) {
        const featuredItems = await Featured.find({
          $or: [
            { _id: { $in: collectionVals.filter((v) => mongoose.isValidObjectId(v)) } },
            { name: { $in: collectionVals.map((v) => new RegExp(`^${v}$`, 'i')) } },
          ],
        }).select('productIds categoryId name').lean();

        const pIds = featuredItems.flatMap((f) => (f.productIds || []).map((id) => (id._id || id))).filter(Boolean);
        const catIds = featuredItems.map((f) => (f.categoryId?._id || f.categoryId)).filter(Boolean);
        const regexList = collectionVals.map((v) => new RegExp(v, 'i'));

        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              ...(pIds.length ? [{ _id: { $in: pIds } }] : []),
              ...(pIds.length === 0 && catIds.length ? [{ categoryIds: { $in: catIds } }] : []),
              { 'ornate.groupName': { $in: regexList } },
              { 'ornate.customGroupName': { $in: regexList } },
              { 'basicInfo.title': { $in: regexList } },
            ],
          },
        ];
      }
    }

    // Dynamic Filter: Metal
    if (queryParams.metal) {
      const metals = String(queryParams.metal).split(',').map((s) => s.trim()).filter(Boolean);
      if (metals.length) {
        const orBranches = [];
        for (const m of metals) {
          const reg = new RegExp(m, 'i');
          if (/silver/i.test(m)) {
            orBranches.push({ productType: 'silver' });
            orBranches.push({ 'ornate.metalName': reg });
          } else if (/gold/i.test(m)) {
            orBranches.push({ productType: 'gold' });
            orBranches.push({ 'ornate.metalName': reg });
          } else if (/platinum/i.test(m)) {
            orBranches.push({ 'ornate.metalName': reg });
          }

          try {
            const MetalColorModel = mongoose.model('MetalColor');
            const matchingColors = await MetalColorModel.find({ name: reg }).distinct('_id');
            if (matchingColors.length) {
              orBranches.push({ metalColorIds: { $in: matchingColors } });
              orBranches.push({ 'variants.metalColorId': { $in: matchingColors } });
              orBranches.push({ 'colorImages.metalColorId': { $in: matchingColors } });
            }
          } catch (_) {}
          orBranches.push({ 'basicInfo.title': reg });
        }
        if (orBranches.length) {
          filter.$and = [...(filter.$and || []), { $or: orBranches }];
        }
      }
    }

    // Dynamic Filter: Availability / Stock
    const stockParam = queryParams.stockStatus || queryParams.availability;
    if (stockParam) {
      const statuses = String(stockParam).split(',').map((s) => s.trim()).filter(Boolean);
      if (statuses.length) {
        const orBranches = [
          { stockStatus: { $in: statuses } },
        ];
        if (statuses.includes('In Stock')) {
          orBranches.push({ 'ornate.isSold': false, 'ornate.stockQty': { $gt: 0 } });
        }
        if (statuses.includes('Out of Stock')) {
          orBranches.push({ $or: [{ 'ornate.isSold': true }, { 'ornate.stockQty': { $lte: 0 } }] });
        }
        filter.$and = [...(filter.$and || []), { $or: orBranches }];
      }
    }

    const facetsQuery =
      queryParams.includeFacets === 'true'
        ? (async () => {
            const facetBranches = {};
            SHOP_FOR_OPTIONS.forEach((option) => {
              facetBranches[option.value] = [
                { $match: { 'basicInfo.gender': { $in: option.genders } } },
                { $count: 'count' },
              ];
            });
            const facetResults = await Product.aggregate([
              { $match: Product.find(facetFilter).cast(Product) },
              { $facet: facetBranches },
            ]);
            const rawFacet = facetResults[0] || {};
            return SHOP_FOR_OPTIONS.map((option) => ({
              value: option.value,
              label: option.label,
              count: rawFacet[option.value]?.[0]?.count || 0,
            }));
          })()
        : Promise.resolve(undefined);
    const colorPopulation = {
      path: 'metalColorIds colorImages.metalColorId',
      select: 'name colorCode colorCodeEnd code hex'
    };
    const priceSort = {
      'price-low': 1,
      'price-high': -1,
      'price_asc': 1,
      'price_desc': -1,
    }[queryParams.sort];

    let fallbackSort = { productType: 1, 'meta.createdAt': -1, _id: -1 };
    if (queryParams.sort === 'name_asc') {
      fallbackSort = { 'basicInfo.title': 1, _id: -1 };
    }

    const itemQuery = priceSort
      ? Product.aggregate([
          { $match: Product.find(filter).cast(Product) },
          {
            $set: {
              cataloguePrice: effectivePrice,
              cataloguePriceMissing: {
                $cond: [{ $eq: [effectivePrice, null] }, 1, 0]
              }
            }
          },
          {
            $sort: {
              cataloguePriceMissing: 1,
              cataloguePrice: priceSort,
              _id: -1
            }
          },
          { $skip: skip },
          { $limit: limit },
          { $unset: ['cataloguePrice', 'cataloguePriceMissing'] }
        ]).then((products) => Product.populate(products, colorPopulation))
      : Product.find(filter)
          .populate(colorPopulation)
          .sort(fallbackSort)
          .skip(skip)
          .limit(limit)
          .lean();
    const [items, total, shopFor] = await Promise.all([
      itemQuery,
      Product.countDocuments(filter),
      facetsQuery
    ]);

    const wishlistedSet = await this._getWishlistSet(userId);
    const markInWishlist = (item) => {
      if (!item) return item;
      const itemId = String(item._id || item.id || '');
      return {
        ...item,
        inWishlist: wishlistedSet.has(itemId),
      };
    };

    const enrichedItems = (items || []).map((rawItem) => {
      const item = { ...rawItem };
      const group = groupMetaByRepId.get(String(item._id));
      if (group) {
        item.isGroup = true;
        item.groupCode = group.groupCode;
        item.groupName = group.groupName;
        if (item.basicInfo) {
          item.basicInfo = { ...item.basicInfo, title: group.groupName || item.basicInfo?.title };
        }
        item.memberProductIds = group.productIds;
        item.variantCount = group.productIds ? group.productIds.length : 1;
      }
      return withColorStatuses(item);
    });

    const finalItems = (queryParams.view === 'storefront'
      ? enrichedItems.map(formatStorefrontProduct)
      : enrichedItems).map(markInWishlist);

    const isPriceSort = queryParams.sort && ['price-low', 'price-high', 'price_asc', 'price_desc'].includes(queryParams.sort);
    if (!isPriceSort) {
      finalItems.sort((a, b) => {
        const isGoldA = (a.productType || '').toLowerCase() === 'gold' ? 0 : 1;
        const isGoldB = (b.productType || '').toLowerCase() === 'gold' ? 0 : 1;
        return isGoldA - isGoldB;
      });
    }

    return {
      items: finalItems,
      pagination: getPaginationMeta(total, page, limit),
      facets: shopFor ? { shopFor } : undefined
    };
  }

  // ------------------------------- get lightweight admin product list ----------------------------
  async getAdminList(queryParams = {}) {
    this.refreshCalculatedPrices({ background: true });
    const { page, limit, skip } = getPagination(queryParams);
    const filter = this._buildBaseListFilter(queryParams);
    const countsFilter = this._buildBaseListFilter({
      ...queryParams,
      search: undefined,
      q: undefined,
    });

    if (queryParams.category && queryParams.category !== 'all') {
      const catFilter = await this._resolveCategoryFilter(queryParams.category);
      if (catFilter) {
        filter.categoryIds = catFilter;
      }
    }

    const selectFields = [
      '_id',
      'basicInfo.title',
      'basicInfo.sku',
      'basicInfo.slug',
      'pricing.salePrice',
      'pricing.calculatedPrice',
      'pricing.ornatePrice',
      'specifications.metalWeight',
      'specifications.metalDetails.grossWeight',
      'stockStatus',
      'demoMetrics.soldCount',
      'demoMetrics.reviewCount',
      'visibility.web',
      'visibility.app',
      'inweb',
      'inapp',
      'status',
      'productType',
      'isOrnate',
      'colorImages.images.url',
      'colorImages.images.mediaType',
      'images',
      'image',
      'ornate.tagNo',
      'ornate.grossWt',
      'ornate.firstPhoto',
      'ornate.ornateImages',
      'ornate.isSold',
      'categoryIds',
      'meta.createdAt',
      'createdAt',
    ].join(' ');

    const [rawItems, total, totalProducts, categoryAgg] = await Promise.all([
      Product.find(filter)
        .select(selectFields)
        .populate('categoryIds', 'name slug type')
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
      if (row?._id) {
        categoryCounts[String(row._id)] = Number(row.count) || 0;
      }
    });

    return {
      items: (rawItems || []).map(formatAdminListProduct).filter(Boolean),
      pagination: getPaginationMeta(total, page, limit),
      facets: {
        totalProducts,
        categoryCounts,
      },
    };
  }

  // ------------------------------- get storefront products (lightweight listing) ----------------------------
  async getStorefrontProducts(queryParams = {}, userId = null) {
    return this.getAll({ ...queryParams, view: 'storefront' }, userId);
  }

  // ------------------------------- get search storefront products (streamlined info) ----------------------------
  async getSearchStorefront(queryParams = {}, userId = null) {
    await this.refreshCalculatedPrices();
    const { page, limit, skip } = getPagination(queryParams);
    const searchTerm = (queryParams.search || queryParams.q || '').trim();

    const conditions = [
      { 'meta.deletedAt': null },
      { status: 'approved' }
    ];

    const isSearchForApp =
      queryParams.forapp === 'true' ||
      queryParams.forapp === true ||
      queryParams.forApp === 'true' ||
      queryParams.forApp === true;

    if (isSearchForApp) {
      conditions.push({ 'visibility.app': { $ne: false } });
    } else {
      conditions.push({ 'visibility.web': { $ne: false } });
    }

    let searchRegex = null;
    if (searchTerm) {
      const safeTerm = searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      searchRegex = new RegExp(safeTerm, 'i');
      conditions.push({
        $or: [
          { 'basicInfo.title': searchRegex },
          { 'basicInfo.slug': searchRegex },
          { 'basicInfo.sku': searchRegex },
          { 'basicInfo.description': searchRegex },
          { productType: searchRegex }
        ]
      });
    }

    if (queryParams.category) {
      conditions.push({ categoryIds: queryParams.category });
    }

    if (queryParams.menuItem) {
      conditions.push({ menuItemIds: queryParams.menuItem });
    }

    if (queryParams.productType && queryParams.productType !== 'all') {
      conditions.push({ productType: String(queryParams.productType).toLowerCase() });
    }

    if (queryParams.isOrnate !== undefined && queryParams.isOrnate !== '') {
      conditions.push({ isOrnate: queryParams.isOrnate === 'true' });
    }

    const genders = (queryParams.shopFor || queryParams.gender || '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
    if (genders.length > 0) {
      conditions.push({ 'basicInfo.gender': { $in: genders } });
    }

    if (queryParams.minPrice || queryParams.maxPrice) {
      const priceFilter = {};
      if (queryParams.minPrice) priceFilter.$gte = Number(queryParams.minPrice);
      if (queryParams.maxPrice) priceFilter.$lte = Number(queryParams.maxPrice);
      conditions.push({
        $or: [
          { 'pricing.salePrice': priceFilter },
          { 'pricing.mrp': priceFilter }
        ]
      });
    }

    const presetRanges = parsePriceRangeTokens(queryParams.priceRanges || queryParams.priceRange);
    if (presetRanges.length > 0) {
      conditions.push({
        $or: presetRanges.map(({ min, max }) => {
          const priceFilter = {};
          if (min !== null) priceFilter.$gte = min;
          if (max !== null) priceFilter.$lte = max;
          return {
            $or: [
              { 'pricing.salePrice': priceFilter },
              { 'pricing.mrp': priceFilter },
            ],
          };
        }),
      });
    }

    // Support representative group cards when requested (defaults to true for storefront)
    let groupMetaByRepId = new Map();
    const includeGroups = queryParams.includeGroups === 'true' || queryParams.includeGroups === true || queryParams.includeGroups === undefined;

    if (includeGroups) {
      try {
        const groupFilter = {
          status: 'active',
          'meta.deletedAt': null,
        };

        if (queryParams.category) {
          const catProductIds = await Product.find({
            categoryIds: queryParams.category,
            'meta.deletedAt': null,
          }).distinct('_id');

          groupFilter.$or = [
            { categoryId: queryParams.category },
            { productIds: { $in: catProductIds } },
          ];
        }

        const activeGroups = await ProductGroup.find(groupFilter)
          .select('_id groupCode groupName slug description productIds primaryProductId categoryId')
          .lean();

        const repProductIds = [];
        for (const group of activeGroups) {
          let repId = group.primaryProductId;
          if (!repId && group.productIds?.length) {
            repId = await productGroupService.recalculateGroupRepresentative(group._id);
          }
          if (repId) {
            repProductIds.push(repId);
            groupMetaByRepId.set(String(repId), group);
          }
        }

        const allGroupedMemberIds = await ProductGroup.distinct('productIds', {
          status: 'active',
          'meta.deletedAt': null,
        });

        const standaloneFilter = {
          _id: { $nin: allGroupedMemberIds },
        };
        if (queryParams.category) {
          standaloneFilter.categoryIds = queryParams.category;
        }

        conditions.push({
          $or: [
            { _id: { $in: repProductIds } },
            standaloneFilter,
          ],
        });
      } catch (groupErr) {
        console.error('Error in search storefront group query:', groupErr);
      }
    }

    const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };

    let sort = { 'meta.createdAt': -1, _id: -1 };
    if (queryParams.sort === 'price_asc') {
      sort = { 'pricing.salePrice': 1, _id: -1 };
    } else if (queryParams.sort === 'price_desc') {
      sort = { 'pricing.salePrice': -1, _id: -1 };
    } else if (queryParams.sort === 'oldest') {
      sort = { 'meta.createdAt': 1, _id: 1 };
    }

    const selectFields =
      '_id basicInfo pricing ornate productType isOrnate colorImages metalColorIds metalPurityIds variants centerDiamondRows stockStatus categoryIds menuItemIds meta';

    const [rawItems, total] = await Promise.all([
      Product.find(filter)
        .select(selectFields)
        .populate('metalColorIds colorImages.metalColorId', 'name colorCode colorCodeEnd code hex')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter)
    ]);

    const wishlistedSet = await this._getWishlistSet(userId);
    const enrichedItems = (rawItems || []).map((rawItem) => {
      const item = { ...rawItem };
      const group = groupMetaByRepId.get(String(item._id));
      if (group) {
        item.isGroup = true;
        item.groupCode = group.groupCode;
        item.groupName = group.groupName;
        if (item.basicInfo) {
          item.basicInfo = { ...item.basicInfo, title: group.groupName || item.basicInfo?.title };
        }
        item.memberProductIds = group.productIds;
        item.variantCount = group.productIds ? group.productIds.length : 1;
      }
      return item;
    });

    const items = enrichedItems.map(formatStorefrontProduct).map((item) => ({
      ...item,
      inWishlist: wishlistedSet.has(String(item._id || item.id || '')),
    }));

    return {
      items,
      pagination: getPaginationMeta(total, page, limit)
    };
  }

  // Helper to format concise product card info for the home page
  _formatHomeProduct(p) {
    return formatHomeProduct(p);
  }

  // ------------------------------- get home products (streamlined info) ----------------------------
  async getHomeProducts(queryParams = {}, userId = null) {
    await this.refreshCalculatedPrices();
    const limit = Math.min(Number(queryParams.limit) || 24, 50);
    const filter = {
      'meta.deletedAt': null,
      status: 'approved'
    };

    const isHomeForApp =
      queryParams.forapp === 'true' ||
      queryParams.forapp === true ||
      queryParams.forApp === 'true' ||
      queryParams.forApp === true;

    if (isHomeForApp) {
      filter['visibility.app'] = { $ne: false };
    } else {
      filter['visibility.web'] = { $ne: false };
    }

    if (queryParams.category) {
      const catInputs = String(queryParams.category).split(',').map((s) => s.trim()).filter(Boolean);
      const validIds = catInputs.filter((id) => mongoose.isValidObjectId(id));
      const slugsOrNames = catInputs.filter((id) => !mongoose.isValidObjectId(id));

      let resolvedCategoryIds = [...validIds];
      if (slugsOrNames.length) {
        const catDocs = await Category.find({
          $or: [
            { slug: { $in: slugsOrNames.map((s) => s.toLowerCase()) } },
            { name: { $in: slugsOrNames.map((s) => new RegExp(`^${s}$`, 'i')) } },
          ],
          'meta.deletedAt': null,
        }).distinct('_id');
        resolvedCategoryIds = [...new Set([...resolvedCategoryIds, ...catDocs.map(String)])];
      }

      if (resolvedCategoryIds.length === 1) {
        filter.categoryIds = resolvedCategoryIds[0];
      } else if (resolvedCategoryIds.length > 1) {
        filter.categoryIds = { $in: resolvedCategoryIds };
      }
    }
    if (queryParams.metalName) {
      filter.$or = [
        { 'ornate.metalName': new RegExp(queryParams.metalName, 'i') },
        { productType: new RegExp(queryParams.metalName, 'i') }
      ];
    }

    // Select ONLY needed fields from mongo to keep query ultra fast (no ornateImages for storefront)
    const selectFields =
      '_id colorImages metalColorIds stockStatus categoryIds basicInfo pricing ornate productType isOrnate';

    const items = await Product.find(filter)
      .select(selectFields)
      .populate('metalColorIds colorImages.metalColorId', 'name code colorCode colorCodeEnd')
      .sort({ 'meta.createdAt': -1, _id: -1 })
      .limit(limit)
      .lean();

    const wishlistedSet = await this._getWishlistSet(userId);
    const tagWishlist = (list) =>
      list.map((item) => ({
        ...item,
        inWishlist: wishlistedSet.has(String(item._id || item.id || '')),
      }));

    const formatted = tagWishlist(items.map((p) => formatHomeProduct(p)));

    // Curate sections for the home page storefront
    const gold = [];
    const silver = [];

    items.forEach((raw, i) => {
      const f = formatted[i];
      if (!f) return;
      const type = (raw.productType || '').toLowerCase();
      const isSilver = Boolean(raw.isOrnate || type === 'silver');

      if (type === 'gold') {
        gold.push(f);
      } else if (isSilver) {
        silver.push(f);
      } else {
        gold.push(f);
      }
    });

    const goldList = gold.slice(0, 8);
    const mostLovedList = [...goldList];
    if (mostLovedList.length < 8) {
      formatted.forEach((item) => {
        if (
          mostLovedList.length < 8 &&
          !mostLovedList.some((g) => String(g._id || g.id) === String(item._id || item.id))
        ) {
          mostLovedList.push(item);
        }
      });
    }

    const silverList = silver.slice(0, 8);
    const trendingList = formatted.slice(0, 8);

    return {
      items: formatted,
      sections: {
        gold: mostLovedList,
        mostLoved: mostLovedList,
        silver: silverList,
        trending: trendingList
      },
      gold: mostLovedList,
      mostLoved: mostLovedList,
      silver: silverList,
      trending: trendingList,
      total: formatted.length
    };
  }

  // ------------------------------- get home sections with products ----------------------------
  async getHomeSections(queryParams = {}, userId = null) {
    await this.refreshCalculatedPrices();

    const filter = {
      status: 'active',
      'visibility.website': { $ne: false },
    };

    const sections = await HomeSection.find(filter)
      .sort({ order: 1, _id: 1 })
      .lean();

    if (!sections.length) {
      return [];
    }

    // Collect all valid product IDs across all sections
    const allProductIds = [];
    sections.forEach((sec) => {
      (sec.productIds || []).forEach((pId) => {
        const idStr = String(pId?._id || pId || '');
        if (idStr && mongoose.isValidObjectId(idStr)) {
          allProductIds.push(idStr);
        }
      });
    });

    const uniqueProductIds = [...new Set(allProductIds)];
    const wishlistedSet = await this._getWishlistSet(userId);

    const productMap = new Map();
    if (uniqueProductIds.length > 0) {
      const selectFields =
        '_id colorImages metalColorIds stockStatus categoryIds basicInfo pricing ornate productType isOrnate';

      const productQuery = {
        _id: { $in: uniqueProductIds.map((id) => new mongoose.Types.ObjectId(id)) },
        'meta.deletedAt': null,
        status: 'approved',
      };
      if (queryParams.forapp === 'true' || queryParams.forapp === true) {
        productQuery['visibility.app'] = { $ne: false };
      } else {
        productQuery['visibility.web'] = { $ne: false };
      }

      const products = await Product.find(productQuery)
        .select(selectFields)
        .populate('metalColorIds colorImages.metalColorId', 'name code colorCode colorCodeEnd')
        .lean();

      products.forEach((raw) => {
        const formatted = formatHomeProduct(raw);
        if (formatted) {
          const pId = String(raw._id);
          formatted._id = raw._id;
          formatted.id = pId;
          formatted.title = raw.basicInfo?.title || raw.title || formatted.title || '';
          formatted.sku = raw.basicInfo?.sku || raw.sku || formatted.sku || '';
          formatted.price = Number(raw.pricing?.salePrice || formatted.price || 0);
          formatted.productType = raw.productType || formatted.productType || '';
          formatted.isSilver = Boolean(raw.isOrnate || String(raw.productType || '').toLowerCase() === 'silver');
          formatted.inWishlist = wishlistedSet.has(pId);
          productMap.set(pId, formatted);
        }
      });
    }

    // Assemble sections with curated products
    const result = sections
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
          sectionKey: sec.slug || '',
          order: sec.order || 0,
          visibility: sec.visibility,
          products: curatedProducts,
        };
      })
      .filter((sec) => sec.products.length > 0);

    return result;
  }

  // ------------------------------- get similar products ----------------------------
  async getSimilarProducts(idOrCode, queryParams = {}, userId = null) {
    this.refreshCalculatedPrices({ background: true });

    const code = String(idOrCode || '').trim();
    const isObjectId = mongoose.Types.ObjectId.isValid(code);
    const sourceFilter = isObjectId
      ? { $or: [{ _id: code }, { 'basicInfo.slug': code }, { 'basicInfo.sku': code }] }
      : { $or: [{ 'basicInfo.slug': code }, { 'basicInfo.sku': code }, { 'ornate.tagNo': code }] };

    const product = await Product.findOne(sourceFilter).select('_id categoryIds').lean();
    if (!product) {
      throw new ApiError(404, 'Product not found');
    }

    const categoryIds = (product.categoryIds || [])
      .map((c) => (c?._id ? c._id : c))
      .filter(Boolean);
    const limit = Math.min(Math.max(1, Number(queryParams.limit) || 12), 24);

    if (categoryIds.length === 0) {
      return { items: [], total: 0 };
    }

    const filter = {
      _id: { $ne: product._id },
      'meta.deletedAt': null,
      status: 'approved',
      categoryIds: { $in: categoryIds },
    };

    const [rawItems, wishlistedSet] = await Promise.all([
      Product.find(filter)
        .select('_id basicInfo.title basicInfo.slug pricing productType isOrnate colorImages metalColorIds variants ornate')
        .populate({
          path: 'colorImages.metalColorId',
          select: 'name colorCode colorCodeEnd',
          strictPopulate: false,
        })
        .populate({
          path: 'metalColorIds',
          select: 'name colorCode colorCodeEnd',
          strictPopulate: false,
        })
        .limit(limit)
        .lean(),
      this._getWishlistSet(userId),
    ]);

    const items = rawItems
      .map(formatStorefrontProduct)
      .filter((item) => item && (item.images?.length > 0 || item.image))
      .slice(0, limit)
      .map((item) => ({
        _id: item._id,
        image: item.image,
        images: item.images.slice(0, 3),
        metalColors: item.metalColors,
        basicInfo: {
          title: item.basicInfo?.title,
          slug: item.basicInfo?.slug,
        },
        pricing: item.pricing,
        productType: item.productType,
        inWishlist: wishlistedSet.has(String(item._id)),
      }));

    return {
      items,
      total: items.length,
    };
  }

  // ------------------------------- get most liked products ----------------------------
  async getMostLiked(queryParams = {}, userId = null) {
    await this.refreshCalculatedPrices();
    const limit = Math.min(Number(queryParams.limit) || 6, 24);

    const filter = {
      'meta.deletedAt': null,
      status: 'approved',
    };

    if (queryParams.forapp === 'true' || queryParams.forapp === true) {
      filter['visibility.app'] = { $ne: false };
    } else {
      filter['visibility.web'] = { $ne: false };
    }

    if (mongoose.isValidObjectId(queryParams.productId)) {
      filter._id = { $ne: new mongoose.Types.ObjectId(queryParams.productId) };
    }

    const [rawItems, wishlistedSet] = await Promise.all([
      Product.find(filter)
        .populate(this._getProductPopulateOptions())
        .sort({ 'demoMetrics.soldCount': -1, 'meta.createdAt': -1 })
        .limit(limit)
        .lean(),
      this._getWishlistSet(userId),
    ]);

    return rawItems
      .map(formatStorefrontProduct)
      .filter((item) => item && (item.images?.length > 0 || item.image))
      .map((item) => ({
        ...item,
        inWishlist: wishlistedSet.has(String(item.id || item._id)),
      }));
  }

  // ------------------------------- get product lookup ----------------------------
  async getLookup(queryParams = {}) {
    await this.refreshCalculatedPrices();
    const { page, limit, skip } = getPagination(queryParams);
    const conditions = [{ 'meta.deletedAt': null }];

    const resolvedLookupStatus = queryParams.status === 'active' ? 'approved' : queryParams.status;
    if (resolvedLookupStatus && resolvedLookupStatus !== 'all') {
      conditions.push({ status: resolvedLookupStatus });
    } else if (!resolvedLookupStatus) {
      conditions.push({ status: 'approved' });
    }

    const isOrnateSpecified =
      queryParams.isOrnate !== undefined && queryParams.isOrnate !== '';
    if (queryParams.productType && queryParams.productType !== 'all') {
      const typeCondition = buildLookupProductTypeFilter(
        queryParams.productType,
        isOrnateSpecified
      );
      if (typeCondition) conditions.push(typeCondition);
    }

    if (isOrnateSpecified) {
      const isO =
        queryParams.isOrnate === 'true' || queryParams.isOrnate === true;
      conditions.push({
        isOrnate: isO ? true : { $ne: true }
      });
    }

    if (queryParams.category) {
      conditions.push({ categoryIds: queryParams.category });
    }

    if (queryParams.search) {
      const searchConditions = buildProductSearchFilter(queryParams.search);
      if (searchConditions) {
        conditions.push({ $or: searchConditions });
      }
    }

    // Filter out non-primary products from multi-product groups:
    // If a product group has multiple products, only return its primary/representative product
    const primaryOnly = queryParams.primaryOnly !== 'false';
    if (primaryOnly) {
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
              if (String(pid) !== String(repId)) {
                secondaryIds.add(String(pid));
              }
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

    const filter =
      conditions.length === 1 ? conditions[0] : { $and: conditions };

    const [rawItems, total] = await Promise.all([
      Product.find(filter)
        .select(
          '_id basicInfo categoryIds colorImages ornate pricing productType isOrnate specifications status images'
        )
        .populate({
          path: 'categoryIds',
          select: 'name slug',
          strictPopulate: false
        })
        .sort({ 'meta.createdAt': -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter)
    ]);

    const items = rawItems.map((p) => formatLookupProduct(p));

    return { items, pagination: getPaginationMeta(total, page, limit) };
  }

  // ------------------------------- update product ----------------------------
  async update(id, data, userId) {
    normalizeStoneConfig(data);
    const actorId = userId || getRequestContext('userId');
    // Product update API does not change the status field
    delete data.status;

    if (actorId) {
      data['meta.updatedBy'] = actorId;
      data['meta.updatedAt'] = new Date();
    }

    const existing = await Product.findById(id).lean();
    if (!existing) throw new ApiError(404, 'Product not found');

    // Preserve existing demoMetrics when updating other product info
    if (data.demoMetrics) {
      const existingDemo = existing.demoMetrics || {};
      const newSold = data.demoMetrics.soldCount;
      const newReview = data.demoMetrics.reviewCount;
      const parsedSold = Number(newSold);
      const parsedReview = Number(newReview);

      data.demoMetrics = {
        soldCount: (!isNaN(parsedSold) && parsedSold > 0)
          ? parsedSold
          : (existingDemo.soldCount ?? (parsedSold || 0)),
        reviewCount: (!isNaN(parsedReview) && parsedReview > 0)
          ? parsedReview
          : (existingDemo.reviewCount ?? (parsedReview || 0)),
      };
    } else if (existing.demoMetrics) {
      data.demoMetrics = existing.demoMetrics;
    }
    const isSilver = (data.productType ?? existing.productType) === 'silver' || Boolean(data.isOrnate ?? existing.isOrnate);
    if (!isSilver) {
      const combined = {
        ...existing,
        ...data,
        pricing: { ...existing.pricing, ...data.pricing },
        specifications: { ...existing.specifications, ...data.specifications }
      };
      normalizeStoneConfig(combined);
      data.stoneConfigType = combined.stoneConfigType;
      data.sideStoneConfigType = combined.sideStoneConfigType;
      data.centerDiamondRows = combined.centerDiamondRows;
      data.sideDiamondRows = combined.sideDiamondRows;
      data.colorStoneRows = combined.colorStoneRows;
      data.sideColorStoneRows = combined.sideColorStoneRows;
      const calculated = await this.applyPricing(combined);
      data = {
        ...data,
        ...(calculated.variants ? { variants: calculated.variants } : {}),
        ...(calculated.pricing ? { pricing: calculated.pricing } : {})
      };
    }
    if (data.colorImages) {
      data.colorImages = sanitizeColorImages(data.colorImages);
    }
    if (data.basicInfo?.sku) {
      const duplicate = await Product.findOne({
        'basicInfo.sku': data.basicInfo.sku,
        _id: { $ne: id }
      });
      if (duplicate) {
        throw new ApiError(
          409,
          `Product with SKU "${data.basicInfo.sku}" already exists`
        );
      }
    }

    const isOrnate = Boolean(data.isOrnate ?? existing.isOrnate);
    if (isOrnate) {
      const title = data.basicInfo?.title ?? existing.basicInfo?.title;
      const barcode = data.ornate?.barcode ?? existing.ornate?.barcode ?? data.barcode ?? existing.barcode;
      // Only regenerate slug if the product has no slug yet, or if title/barcode actually changed
      const existingSlug = existing.basicInfo?.slug;
      const titleChanged = data.basicInfo?.title && data.basicInfo.title !== existing.basicInfo?.title;
      const barcodeChanged = (data.ornate?.barcode ?? data.barcode) &&
        (data.ornate?.barcode ?? data.barcode) !== (existing.ornate?.barcode ?? existing.barcode);
      const needsSlug = !existingSlug || titleChanged || barcodeChanged;
      if (title && needsSlug) {
        const fallbackId = data.basicInfo?.sku ?? existing.basicInfo?.sku ?? '';
        const slugBase = barcode ? `${title}-${barcode}` : (fallbackId ? `${title}-${fallbackId}` : title);
        const newSlug = slugBase
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
        if (data.basicInfo) {
          data.basicInfo.slug = newSlug;
        } else {
          data['basicInfo.slug'] = newSlug;
        }
      }
    }

    // Preserve existing slug when basicInfo is updated without an explicit slug, or generate from title
    if (data.basicInfo && !data.basicInfo.slug) {
      if (existing.basicInfo?.slug) {
        data.basicInfo.slug = existing.basicInfo.slug;
      } else {
        const titleForSlug = data.basicInfo.title || existing.basicInfo?.title;
        if (titleForSlug) {
          data.basicInfo.slug = titleForSlug
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        }
      }
    }

    const product = await Product.findOneAndUpdate(
      { _id: id },
      { $set: data },
      { returnDocument: 'after', runValidators: true }
    );

    if (!product) {
      throw new ApiError(404, 'Product not found');
    }

    try {
      await productGroupService.refreshAffectedGroups(product._id);
    } catch (err) {
      console.error(`Error refreshing groups after product update (${id}):`, err);
    }

    return product;
  }

  // ------------------------------- update product status ----------------------------
  async updateStatus(id, status, userId) {
    const actorId = userId || getRequestContext('userId');
    const validStatus = status === 'approved' || status === 'published' ? 'approved' : 'draft';
    const updatePayload = { status: validStatus, 'meta.updatedAt': new Date() };
    if (actorId) {
      updatePayload['meta.updatedBy'] = actorId;
    }
    const product = await Product.findOneAndUpdate(
      { _id: id },
      { $set: updatePayload },
      { returnDocument: 'after' }
    );

    if (!product) {
      throw new ApiError(404, 'Product not found');
    }

    try {
      await productGroupService.refreshAffectedGroups(product._id);
    } catch (err) {
      console.error(`Error refreshing groups after status update (${id}):`, err);
    }

    this._invalidateProductCaches();
    return product;
  }

  // ------------------------------- bulk delete products ----------------------------
  async bulkDelete(ids = [], userId) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'ids array is required for bulk delete');
    }
    const actorId = userId || getRequestContext('userId');
    const updatePayload = { status: 'draft', 'meta.deletedAt': new Date(), 'meta.updatedAt': new Date() };
    if (actorId) {
      updatePayload['meta.deletedBy'] = actorId;
      updatePayload['meta.updatedBy'] = actorId;
    }
    const result = await Product.updateMany(
      { _id: { $in: ids } },
      { $set: updatePayload }
    );
    try {
      await Promise.allSettled(ids.map((id) => productGroupService.refreshAffectedGroups(id)));
    } catch (err) {
      console.error('Error refreshing groups after product bulk delete:', err);
    }
    this._invalidateProductCaches();
    return {
      message: `${result.modifiedCount || 0} product(s) deleted successfully`,
      deletedCount: result.modifiedCount || 0,
      ids,
    };
  }

  // ------------------------------- delete product ----------------------------
  async delete(id, userId) {
    const actorId = userId || getRequestContext('userId');
    const updatePayload = { status: 'draft', 'meta.deletedAt': new Date(), 'meta.updatedAt': new Date() };
    if (actorId) {
      updatePayload['meta.deletedBy'] = actorId;
      updatePayload['meta.updatedBy'] = actorId;
    }
    const product = await Product.findOneAndUpdate(
      { _id: id },
      { $set: updatePayload },
      { returnDocument: 'after' }
    );

    if (!product) {
      throw new ApiError(404, 'Product not found');
    }

    try {
      await productGroupService.refreshAffectedGroups(id);
    } catch (err) {
      console.error(`Error refreshing groups after product delete (${id}):`, err);
    }

    this._invalidateProductCaches();

    return { message: 'Product deleted successfully', id };
  }

  // ------------------------------- recompute and publish catalogue products ----------------------------
  async recomputeCatalogue(options = {}) {
    const masters = await loadPricingMasters();
    const filter = {
      productType: { $ne: 'silver' },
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
        const productObj = doc.toObject();

        if (Array.isArray(productObj.colorStoneRows) && productObj.colorStoneRows.length > 0) {
          productObj.colorStoneRows = productObj.colorStoneRows.map((r) => ({
            ...r,
            pricePerCarat: 3000,
          }));
        }
        if (Array.isArray(productObj.sideColorStoneRows) && productObj.sideColorStoneRows.length > 0) {
          productObj.sideColorStoneRows = productObj.sideColorStoneRows.map((r) => ({
            ...r,
            pricePerCarat: 3000,
          }));
        }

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
