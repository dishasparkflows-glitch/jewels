const mongoose = require('mongoose');
const Filter = require('./filter.model');
const Category = require('../category/category.model');
const DiamondType = require('../diamondType/diamondType.model');
const DiamondClarity = require('../diamondClarity/diamondClarity.model');
const Featured = require('../featured/featured.model');
const GemstoneType = require('../gemstoneType/gemstoneType.model');
const GemstoneShape = require('../gemstoneShape/gemstoneShape.model');
const Product = require('../product/product.model');
const { SHOP_FOR_OPTIONS } = require('../product/product.filters');
const {
  buildBaseListFilter,
  resolveCategoryFilter,
  buildGroupListingCondition,
  buildDynamicCatalogFilters,
} = require('../product/product.query');
const { getEffectivePriceExpression } = require('../product/product.utils');
const ApiError = require('../../utils/ApiError');
const { registerCacheInvalidator } = require('../../utils/storefrontCache');

const STOREFRONT_FILTERS_CACHE_TTL_MS = 2 * 60 * 1000;
const storefrontFiltersCache = new Map();
const pendingStorefrontFilters = new Map();

function invalidateFilterCache() {
  storefrontFiltersCache.clear();
  pendingStorefrontFilters.clear();
}

registerCacheInvalidator('filters', invalidateFilterCache);

const DEFAULT_PRICE_RANGES = [
  { label: 'Below ₹10,000', min: null, max: 10000, order: 1 },
  { label: '₹10,001 - ₹25,000', min: 10001, max: 25000, order: 2 },
  { label: '₹25,001 - ₹50,000', min: 25001, max: 50000, order: 3 },
  { label: '₹50,001 - ₹1,00,000', min: 50001, max: 100000, order: 4 },
  { label: '₹1,00,001 - ₹2,00,000', min: 100001, max: 200000, order: 5 },
  { label: 'Above ₹2,00,001', min: 200001, max: null, order: 6 },
];

function isPriceRangeFilter(filterDoc) {
  return (
    filterDoc?.filterId === 'price-range' ||
    filterDoc?.key === 'price' ||
    filterDoc?.type === 'range'
  );
}

function formatPriceRangeLabel(min, max) {
  const hasMin = min !== null && min !== undefined && min !== '';
  const hasMax = max !== null && max !== undefined && max !== '';
  const fmt = (val) => `₹${Number(val).toLocaleString('en-IN')}`;

  if (!hasMin && hasMax) return `Below ${fmt(max)}`;
  if (hasMin && !hasMax) return `Above ${fmt(min)}`;
  if (hasMin && hasMax) return `${fmt(min)} - ${fmt(max)}`;
  return '';
}

function normalizePriceRanges(rawRanges = []) {
  if (!Array.isArray(rawRanges)) {
    throw new ApiError(400, 'priceRanges must be an array');
  }

  const normalized = [];
  for (let i = 0; i < rawRanges.length; i += 1) {
    const entry = rawRanges[i] || {};
    const min =
      entry.min === '' || entry.min === null || entry.min === undefined
        ? null
        : Number(entry.min);
    const max =
      entry.max === '' || entry.max === null || entry.max === undefined
        ? null
        : Number(entry.max);

    if (min !== null && (!Number.isFinite(min) || min < 0)) {
      throw new ApiError(400, `Price range #${i + 1}: min price must be a non-negative number`);
    }
    if (max !== null && (!Number.isFinite(max) || max < 0)) {
      throw new ApiError(400, `Price range #${i + 1}: max price must be a non-negative number`);
    }
    if (min === null && max === null) {
      throw new ApiError(400, `Price range #${i + 1}: enter at least a min or max price`);
    }
    if (min !== null && max !== null && min > max) {
      throw new ApiError(400, `Price range #${i + 1}: max price must be greater than or equal to min price`);
    }

    const label = String(entry.label || '').trim();
    normalized.push({
      ...(entry._id && mongoose.isValidObjectId(entry._id) ? { _id: entry._id } : {}),
      label,
      min,
      max,
      order: entry.order !== undefined ? Number(entry.order) : i + 1,
    });
  }

  return normalized.map((item, idx) => ({ ...item, order: idx + 1 }));
}

function mapPriceRangesToOptions(priceRanges = []) {
  return [...(Array.isArray(priceRanges) ? priceRanges : [])]
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((item, idx) => {
      const min = item.min === undefined || item.min === '' ? null : item.min;
      const max = item.max === undefined || item.max === '' ? null : item.max;
      const value = `${min ?? ''}-${max ?? ''}`;
      const displayLabel = item.label ? String(item.label).trim() : formatPriceRangeLabel(min, max);
      return {
        _id: String(item._id || value || idx),
        name: displayLabel,
        label: item.label ? String(item.label).trim() : '',
        value,
        min,
        max,
        order: item.order ?? idx + 1,
      };
    });
}

async function loadAllFilterOptions() {
  const activeFilter = { 'meta.deletedAt': null, status: 'active' };

  const [diamondTypes, diamondClarities, collections, categories, gemstoneTypes, gemstoneShapes] = await Promise.all([
    DiamondType.find(activeFilter).sort({ name: 1 }).select('_id name').lean(),
    DiamondClarity.find(activeFilter).sort({ name: 1 }).select('_id name').lean(),
    Featured.find(activeFilter).sort({ order: 1, name: 1 }).select('_id name').lean(),
    Category.find(activeFilter).sort({ order: 1, name: 1 }).select('_id name slug').lean(),
    GemstoneType.find(activeFilter).sort({ order: 1, name: 1 }).select('_id name slug swatchImage image birthstoneMonth').lean(),
    GemstoneShape.find(activeFilter).sort({ order: 1, name: 1 }).select('_id name code iconSvg image').lean(),
  ]);

  const formattedDiamondTypes = diamondTypes.map((item) => ({
    _id: String(item._id),
    name: item.name,
    value: item.name,
  }));

  const formattedDiamondClarities = diamondClarities.map((item) => ({
    _id: String(item._id),
    name: item.name,
    value: item.name,
  }));

  const formattedCollections = collections.map((item) => ({
    _id: String(item._id),
    name: item.name,
    title: item.name,
    value: item.name,
  }));

  const formattedCategories = categories.map((item) => ({
    _id: String(item._id),
    name: item.name,
    value: item.slug || item.name,
    slug: item.slug,
  }));

  const genders = [
    { _id: 'Women', name: 'Women', value: 'women' },
    { _id: 'Men', name: 'Men', value: 'men' },
    { _id: 'Kids', name: 'Kids', value: 'kids' },
    { _id: 'Unisex', name: 'Unisex', value: 'unisex' },
  ];

  const metals = [
    { _id: 'Yellow Gold', name: 'Yellow Gold', value: 'Yellow Gold' },
    { _id: 'White Gold', name: 'White Gold', value: 'White Gold' },
    { _id: 'Rose Gold', name: 'Rose Gold', value: 'Rose Gold' },
    { _id: 'Silver', name: 'Silver', value: 'Silver' },
    { _id: 'Platinum', name: 'Platinum', value: 'Platinum' },
  ];

  const formattedGemstoneTypes = gemstoneTypes.map((item) => ({
    _id: String(item._id),
    name: item.name,
    value: item.slug || item.name,
    swatchImage: item.swatchImage?.url || item.image?.url || null,
  }));

  const formattedGemstoneShapes = gemstoneShapes.map((item) => ({
    _id: String(item._id),
    name: item.name,
    value: item.code || item.name.toLowerCase(),
    code: item.code,
    imageUrl: item.image?.url || null,
    iconSvg: item.iconSvg || null,
  }));

  return {
    'jewellery-types': formattedCategories,
    'price-range': [],
    'diamond-types': formattedDiamondTypes,
    'diamond-clarities': formattedDiamondClarities,
    'gemstone-types': formattedGemstoneTypes,
    'gemstone-shapes': formattedGemstoneShapes,
    collections: formattedCollections,
    gender: genders,
    metal: metals,
    _raw: {
      diamondTypes: formattedDiamondTypes,
      diamondClarities: formattedDiamondClarities,
      gemstoneTypes: formattedGemstoneTypes,
      gemstoneShapes: formattedGemstoneShapes,
      collections: formattedCollections,
      categories: formattedCategories,
      genders,
      metals,
    },
  };
}

async function buildOptionMatchPredicate(filterMeta, opt, effectivePrice) {
  const key = String(filterMeta.key || '').trim();
  const filterId = String(filterMeta.filterId || filterMeta.id || '').trim();
  const optVal = opt.value || opt.name || opt._id;

  if (key === 'category' || filterId === 'jewellery-types') {
    const rawId = String(opt._id || '');
    if (mongoose.isValidObjectId(rawId)) {
      return { categoryIds: new mongoose.Types.ObjectId(rawId) };
    }
    const catFilter = await resolveCategoryFilter(String(optVal || ''));
    return catFilter ? { categoryIds: catFilter } : null;
  }

  if (key === 'shopFor' || key === 'gender' || filterId === 'gender') {
    const valLower = String(optVal || opt.name || '').toLowerCase();
    const matched = SHOP_FOR_OPTIONS.find((o) => o.value === valLower);
    const genders = matched
      ? matched.genders
      : valLower === 'unisex'
        ? ['Unisex']
        : [opt.name || optVal];
    return { 'basicInfo.gender': { $in: genders } };
  }

  if (key === 'price' || filterMeta.type === 'range' || filterId === 'price-range') {
    const hasMin = opt.min !== null && opt.min !== undefined && opt.min !== '';
    const hasMax = opt.max !== null && opt.max !== undefined && opt.max !== '';
    if (!hasMin && !hasMax) return null;
    const bounds = [{ $ne: [effectivePrice, null] }];
    if (hasMin) bounds.push({ $gte: [effectivePrice, Number(opt.min)] });
    if (hasMax) bounds.push({ $lte: [effectivePrice, Number(opt.max)] });
    return { $expr: { $and: bounds } };
  }

  if (key === 'birthMonth' || filterId === 'birthstones' || filterId === 'birthstone-months') {
    const stoneTarget = String(opt.stoneName || opt.name || optVal || '').trim();
    if (!stoneTarget) return null;
    const conds = await buildDynamicCatalogFilters({ gemstone: stoneTarget });
    return conds.length === 1 ? conds[0] : conds.length > 1 ? { $and: conds } : null;
  }

  const masterIdKeys = new Set(['diamondType', 'clarity', 'gemstone', 'gemstoneShape', 'collection']);
  const filterTarget =
    masterIdKeys.has(key) && mongoose.isValidObjectId(opt._id)
      ? String(opt._id)
      : String(optVal || '');

  if (!key || !filterTarget) return null;
  const conds = await buildDynamicCatalogFilters({ [key]: filterTarget });
  return conds.length === 1 ? conds[0] : conds.length > 1 ? { $and: conds } : null;
}

async function buildOptionBranchEntries(cleanFilters, effectivePrice) {
  const entries = [];
  await Promise.all(
    cleanFilters.map(async (f, fIdx) => {
      const isCategoryFilter = f.key === 'category' || f.filterId === 'jewellery-types';
      const filterId = f.filterId || f.id || f.key || String(fIdx);
      await Promise.all(
        (f.options || []).map(async (opt, oIdx) => {
          const branchKey = `f_${fIdx}_${oIdx}`;
          const optKey = `${filterId}::${String(opt._id ?? opt.value ?? opt.name ?? oIdx)}`;
          const predicate = await buildOptionMatchPredicate(f, opt, effectivePrice);
          if (!predicate) return;
          entries.push({ fIdx, oIdx, branchKey, optKey, isCategoryFilter, predicate });
        })
      );
    })
  );
  return entries;
}

async function buildCategoryCountsMap(branchEntries, categories, baseStorefront) {
  const nonCategoryEntries = branchEntries.filter((entry) => !entry.isCategoryFilter);
  if (nonCategoryEntries.length === 0 || !Array.isArray(categories) || categories.length === 0) {
    return {};
  }

  const nonCategoryBranches = {};
  for (const entry of nonCategoryEntries) {
    nonCategoryBranches[entry.branchKey] = [{ $match: entry.predicate }, { $count: 'count' }];
  }

  const categoryCounts = {};
  await Promise.all(
    categories.map(async (cat) => {
      const catIdStr = String(cat._id);
      if (!mongoose.isValidObjectId(catIdStr)) return;
      const scopedGrouped = await buildGroupListingCondition({
        categoryParam: catIdStr,
        categoryFilter: new mongoose.Types.ObjectId(catIdStr),
      });
      const scopedFilter = {
        ...baseStorefront,
        $and: [...(baseStorefront.$and || []), scopedGrouped.condition],
      };
      const [aggRes] = await Product.aggregate([
        { $match: Product.find(scopedFilter).cast(Product) },
        { $facet: nonCategoryBranches },
      ]);
      const counts = aggRes || {};
      const catMap = {};
      for (const entry of nonCategoryEntries) {
        catMap[entry.optKey] = counts[entry.branchKey]?.[0]?.count ?? 0;
      }
      categoryCounts[catIdStr] = catMap;
    })
  );

  return categoryCounts;
}

async function attachStorefrontOptionCounts(cleanFilters, queryParams = {}, categoryId = null, options = {}) {
  if (!Array.isArray(cleanFilters) || cleanFilters.length === 0) {
    return { filters: cleanFilters, categoryCounts: undefined };
  }

  try {
    const effectivePrice = getEffectivePriceExpression();
    const baseStorefront = buildBaseListFilter({ status: 'approved', view: 'storefront' });
    baseStorefront['visibility.web'] = true;

    const globalGrouped = await buildGroupListingCondition({});
    const globalFilter = {
      ...baseStorefront,
      $and: [...(baseStorefront.$and || []), globalGrouped.condition],
    };

    const hasMenuItem = queryParams.menuItem && mongoose.isValidObjectId(queryParams.menuItem);
    const hasScope = Boolean(categoryId || hasMenuItem);

    let scopedFilter = globalFilter;
    if (hasScope) {
      const scopedGrouped = await buildGroupListingCondition({
        categoryParam: categoryId ? String(categoryId) : null,
        categoryFilter: categoryId ? new mongoose.Types.ObjectId(String(categoryId)) : null,
      });
      scopedFilter = {
        ...baseStorefront,
        $and: [
          ...(baseStorefront.$and || []),
          scopedGrouped.condition,
          ...(hasMenuItem ? [{ menuItemIds: new mongoose.Types.ObjectId(queryParams.menuItem) }] : []),
        ],
      };
    }

    const branchEntries = await buildOptionBranchEntries(cleanFilters, effectivePrice);
    const globalBranches = {};
    const scopedBranches = {};
    const branchLookup = new Map();

    for (const entry of branchEntries) {
      const pipeline = [{ $match: entry.predicate }, { $count: 'count' }];
      if (entry.isCategoryFilter || !hasScope) {
        globalBranches[entry.branchKey] = pipeline;
        branchLookup.set(entry.branchKey, 'global');
      } else {
        scopedBranches[entry.branchKey] = pipeline;
        branchLookup.set(entry.branchKey, 'scoped');
      }
    }

    const [globalAgg, scopedAgg, categoryCounts] = await Promise.all([
      Object.keys(globalBranches).length > 0
        ? Product.aggregate([
            { $match: Product.find(globalFilter).cast(Product) },
            { $facet: globalBranches },
          ])
        : Promise.resolve([{}]),
      hasScope && Object.keys(scopedBranches).length > 0
        ? Product.aggregate([
            { $match: Product.find(scopedFilter).cast(Product) },
            { $facet: scopedBranches },
          ])
        : Promise.resolve([{}]),
      options.includeAllCategories && Array.isArray(options.categories)
        ? buildCategoryCountsMap(branchEntries, options.categories, baseStorefront)
        : Promise.resolve(undefined),
    ]);

    const globalCounts = globalAgg[0] || {};
    const scopedCounts = scopedAgg[0] || {};

    const filters = cleanFilters.map((f, fIdx) => ({
      ...f,
      options: (f.options || []).map((opt, oIdx) => {
        const branchKey = `f_${fIdx}_${oIdx}`;
        const bucket = branchLookup.get(branchKey) === 'scoped' ? scopedCounts : globalCounts;
        const count = bucket[branchKey]?.[0]?.count ?? 0;
        return {
          ...opt,
          count,
        };
      }),
    }));

    return { filters, categoryCounts };
  } catch (err) {
    console.warn('[FilterService] Failed to compute option counts:', err.message);
    return { filters: cleanFilters, categoryCounts: undefined };
  }
}

class FilterService {
  // ------------------------------- ensure default filters exist ----------------------------
  async ensureDefaultFilters() {
    try {
      // Initialize default price ranges on price-range filter if not yet configured
      await Filter.updateOne(
        {
          $or: [{ filterId: 'price-range' }, { key: 'price' }],
          priceRanges: { $exists: false },
        },
        { $set: { priceRanges: DEFAULT_PRICE_RANGES } }
      );
    } catch (err) {
      console.warn('Failed to ensure default filters:', err);
    }
  }

  // ------------------------------- get filters ----------------------------
  async getFilters(queryParams = {}) {
    await this.ensureDefaultFilters();

    const categoryParam = queryParams.categoryId || queryParams.category || queryParams.categorySlug;
    let targetCategory = null;

    if (categoryParam) {
      if (mongoose.isValidObjectId(categoryParam)) {
        targetCategory = await Category.findOne({
          _id: categoryParam,
          'meta.deletedAt': null,
        }).select('_id name slug').lean();
      }

      if (!targetCategory) {
        targetCategory = await Category.findOne({
          $or: [
            { slug: String(categoryParam).toLowerCase() },
            { name: new RegExp(`^${categoryParam}$`, 'i') },
          ],
          'meta.deletedAt': null,
        }).select('_id name slug').lean();
      }
    }

    const allFilters = await Filter.find({ 'meta.deletedAt': null }).lean();
    const loadedOptions = await loadAllFilterOptions();

    // 1. If Category is specified: resolve category-wise enabled, order, custom title & default value
    if (targetCategory) {
      const catIdStr = String(targetCategory._id);
      const catSlug = (targetCategory.slug || '').toLowerCase();

      const configured = allFilters.map((f) => {
        // Find configuration for this category
        const config = (f.categoryConfigs || []).find(
          (c) => String(c.categoryId) === catIdStr || (c.categorySlug && c.categorySlug.toLowerCase() === catSlug)
        );

        const isMasterActive = f.status === 'active' || (f.status !== 'inactive' && f.enabled !== false);
        let isEnabled = isMasterActive;
        const masterOrder = f.order !== undefined ? f.order : 0;
        let customTitle = f.title;

        if (config) {
          isEnabled = isMasterActive && config.enabled !== false;
          if (config.customTitle) {
            // Guard: range/price filter titles should never be overridden by an unrelated name like a category name
            if ((f.filterId === 'price-range' || f.key === 'price' || f.type === 'range') && !/price|budget|range|cost/i.test(config.customTitle)) {
              customTitle = f.title || 'Price Range';
            } else {
              customTitle = config.customTitle;
            }
          }
        }

        // Always keep Jewellery Types / category filter enabled across all categories so users can switch types
        if (f.filterId === 'jewellery-types' || f.key === 'category') {
          isEnabled = isMasterActive;
        }

        const priceRangeOpts = isPriceRangeFilter(f)
          ? mapPriceRangesToOptions(f.priceRanges || [])
          : null;

        return {
          id: f.filterId,
          filterId: f.filterId,
          title: customTitle || f.title,
          customTitle: config?.customTitle || '',
          key: f.key,
          type: f.type,
          order: masterOrder,
          status: isMasterActive ? 'active' : 'inactive',
          enabled: isEnabled,
          ...(isPriceRangeFilter(f) ? { priceRanges: f.priceRanges || [] } : {}),
          options: priceRangeOpts || loadedOptions[f.filterId] || loadedOptions[f.key] || [],
        };
      }).sort((a, b) => a.order - b.order);

      return {
        categoryId: targetCategory._id,
        categoryName: targetCategory.name,
        categorySlug: targetCategory.slug,
        filters: configured,
      };
    }

    // 2. Global / Unfiltered response: return all master filters
    const includeCategoryConfigs = String(queryParams.includeAllCategories || '').toLowerCase() === 'true';
    const globalFilters = allFilters
      .map((f) => {
        const isMasterActive = f.status === 'active' || (f.status !== 'inactive' && f.enabled !== false);
        const priceRangeOpts = isPriceRangeFilter(f)
          ? mapPriceRangesToOptions(f.priceRanges || [])
          : null;
        return {
          id: f.filterId,
          filterId: f.filterId,
          title: f.title,
          customTitle: '',
          key: f.key,
          type: f.type,
          order: f.order,
          status: isMasterActive ? 'active' : 'inactive',
          enabled: isMasterActive,
          ...(isPriceRangeFilter(f) ? { priceRanges: f.priceRanges || [] } : {}),
          ...(includeCategoryConfigs
            ? {
                categoryConfigs: (f.categoryConfigs || []).map((c) => ({
                  categoryId: String(c.categoryId),
                  categorySlug: c.categorySlug || '',
                  enabled: c.enabled !== false,
                  customTitle: c.customTitle || '',
                })),
              }
            : {}),
          options: priceRangeOpts || loadedOptions[f.filterId] || loadedOptions[f.key] || [],
        };
      })
      .sort((a, b) => a.order - b.order);

    return {
      categoryId: null,
      categoryName: 'All Categories',
      categorySlug: 'all',
      filters: globalFilters,
      ...(includeCategoryConfigs ? { _categories: loadedOptions._raw.categories } : {}),
    };
  }
  // ------------------------------- get storefront filters ----------------------------
  async getStorefrontFilters(queryParams = {}) {
    const categoryKey = String(
      queryParams.categoryId || queryParams.category || queryParams.categorySlug || ''
    )
      .trim()
      .toLowerCase();
    const menuItemKey = String(queryParams.menuItem || '').trim();
    const includeAllCategories =
      String(queryParams.includeAllCategories || '').toLowerCase() === 'true' &&
      !categoryKey &&
      !menuItemKey;

    const cacheKey = JSON.stringify({ categoryKey, menuItemKey, includeAllCategories });
    const cached = storefrontFiltersCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    if (pendingStorefrontFilters.has(cacheKey)) {
      return pendingStorefrontFilters.get(cacheKey);
    }

    const requestPromise = (async () => {
      const result = await this.getFilters({
        ...queryParams,
        ...(includeAllCategories ? { includeAllCategories: 'true' } : {}),
      });

      // Keep only enabled filters that have valid options (or range filters)
      const cleanFilters = (result.filters || [])
        .filter((f) => {
          if (f.status === 'inactive' || f.enabled === false) return false;
          if (f.type === 'checkbox' && (!f.options || f.options.length === 0)) return false;
          return true;
        })
        .map((f) => ({
          id: f.id || f.filterId,
          filterId: f.filterId || f.id,
          title: f.title,
          key: f.key,
          type: f.type,
          order: f.order,
          enabled: true,
          ...(isPriceRangeFilter(f) ? { priceRanges: f.priceRanges || [] } : {}),
          ...(includeAllCategories && Array.isArray(f.categoryConfigs)
            ? { categoryConfigs: f.categoryConfigs }
            : {}),
          options: (f.options || []).map((opt) => ({
            _id: String(opt._id),
            name: opt.name || opt.title || opt.value,
            value: opt.value || opt.name || opt.slug,
            ...(opt.label ? { label: opt.label } : {}),
            ...(opt.min !== undefined ? { min: opt.min } : {}),
            ...(opt.max !== undefined ? { max: opt.max } : {}),
            ...(opt.slug ? { slug: opt.slug } : {}),
            ...(opt.weight !== undefined ? { weight: opt.weight } : {}),
            ...(opt.imageUrl ? { imageUrl: opt.imageUrl } : {}),
            ...(opt.stoneName ? { stoneName: opt.stoneName } : {}),
            ...(opt.colorCode ? { colorCode: opt.colorCode } : {}),
            ...(opt.colorCodeEnd ? { colorCodeEnd: opt.colorCodeEnd } : {}),
            ...(opt.swatchImage ? { swatchImage: opt.swatchImage } : {}),
            ...(opt.code ? { code: opt.code } : {}),
            ...(opt.iconSvg ? { iconSvg: opt.iconSvg } : {}),
          })),
        }))
        .sort((a, b) => a.order - b.order);

      const { filters: filtersWithCounts, categoryCounts } = await attachStorefrontOptionCounts(
        cleanFilters,
        queryParams,
        result.categoryId,
        {
          includeAllCategories,
          categories: result._categories,
        }
      );

      const payload = {
        categoryId: result.categoryId,
        categoryName: result.categoryName,
        categorySlug: result.categorySlug,
        filters: filtersWithCounts,
        ...(categoryCounts ? { categoryCounts } : {}),
      };

      storefrontFiltersCache.set(cacheKey, {
        expiresAt: Date.now() + STOREFRONT_FILTERS_CACHE_TTL_MS,
        data: payload,
      });

      return payload;
    })().finally(() => {
      pendingStorefrontFilters.delete(cacheKey);
    });

    pendingStorefrontFilters.set(cacheKey, requestPromise);
    return requestPromise;
  }
  // ------------------------------- get all filters with categories ----------------------------
  async getAllFiltersWithCategories() {
    await this.ensureDefaultFilters();
    const allFilters = await Filter.find({ 'meta.deletedAt': null }).sort({ order: 1 }).lean();
    const allCategories = await Category.find({ 'meta.deletedAt': null })
      .select('_id name slug icon images order')
      .sort({ order: 1 })
      .lean();

    return allFilters.map((f) => {
      const configMap = new Map((f.categoryConfigs || []).map((c) => [String(c.categoryId), c]));

      const categoriesWithConfig = allCategories.map((cat, idx) => {
        const cfg = configMap.get(String(cat._id));
        return {
          categoryId: cat._id,
          categoryName: cat.name,
          categorySlug: cat.slug,
          icon: cat.icon,
          images: cat.images,
          enabled: cfg ? cfg.enabled !== false : true,
          order: cfg?.order !== undefined ? cfg.order : idx + 1,
          customTitle: cfg?.customTitle || '',
        };
      }).sort((a, b) => a.order - b.order);

      const isMasterActive = f.status === 'active' || (f.status !== 'inactive' && f.enabled !== false);
      return {
        _id: f._id,
        filterId: f.filterId,
        title: f.title,
        key: f.key,
        type: f.type,
        order: f.order,
        status: isMasterActive ? 'active' : 'inactive',
        enabled: isMasterActive,
        ...(isPriceRangeFilter(f) ? { priceRanges: f.priceRanges || [] } : {}),
        categories: categoriesWithConfig,
      };
    });
  }
  // ------------------------------- update filter categories ----------------------------
  async updateFilterCategories(filterId, categoryAssignments) {
    const filter = await Filter.findOne({
      $or: [
        { filterId },
        ...(mongoose.isValidObjectId(filterId) ? [{ _id: filterId }] : []),
      ],
      'meta.deletedAt': null,
    });
    if (!filter) {
      throw new ApiError(404, 'Filter not found');
    }

    const allCategories = await Category.find({ 'meta.deletedAt': null }).select('_id slug name').lean();
    const catMap = new Map(allCategories.map((c) => [String(c._id), c]));

    const list = Array.isArray(categoryAssignments) ? categoryAssignments : (categoryAssignments.categories || []);

    const updatedConfigs = list.map((item, idx) => {
      const cat = catMap.get(String(item.categoryId));
      return {
        categoryId: item.categoryId,
        categorySlug: cat ? cat.slug : (item.categorySlug || ''),
        enabled: item.enabled !== false,
        order: item.order !== undefined ? Number(item.order) : idx + 1,
        customTitle: item.customTitle ? String(item.customTitle).trim() : '',
      };
    });

    filter.categoryConfigs = updatedConfigs;
    await filter.save();
    invalidateFilterCache();
    return filter;
  }
  // ------------------------------- reorder filters ----------------------------
  async reorderFilters(orderedFilterIds) {
    const list = Array.isArray(orderedFilterIds) ? orderedFilterIds : (orderedFilterIds?.filterIds || []);
    if (!list || list.length === 0) return this.getAllFiltersWithCategories();

    const bulkOps = list.map((id, index) => {
      const filterQuery = mongoose.isValidObjectId(id)
        ? { $or: [{ _id: id }, { filterId: id }] }
        : { filterId: id };

      return {
        updateOne: {
          filter: { ...filterQuery, 'meta.deletedAt': null },
          update: { $set: { order: index + 1 } },
        },
      };
    });

    if (bulkOps.length > 0) {
      await Filter.bulkWrite(bulkOps);
    }
    invalidateFilterCache();
    return this.getAllFiltersWithCategories();
  }
  // ------------------------------- update filter ----------------------------
  async updateFilter(filterId, data) {
    const updateData = { ...data };
    if (updateData.status) {
      updateData.status = updateData.status === 'active' ? 'active' : 'inactive';
    }
    if (updateData.priceRanges !== undefined) {
      updateData.priceRanges = normalizePriceRanges(updateData.priceRanges);
    }
    const filter = await Filter.findOneAndUpdate(
      {
        $or: [
          { filterId },
          ...(mongoose.isValidObjectId(filterId) ? [{ _id: filterId }] : []),
        ],
        'meta.deletedAt': null,
      },
      { $set: updateData },
      { new: true }
    );
    if (!filter) {
      throw new ApiError(404, 'Filter not found');
    }
    invalidateFilterCache();
    return filter;
  }
}

module.exports = new FilterService();
module.exports.invalidateFilterCache = invalidateFilterCache;

