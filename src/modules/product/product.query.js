const mongoose = require('mongoose');
const Product = require('./product.model');
const ProductGroup = require('../productGroup/productGroup.model');
const productGroupService = require('../productGroup/productGroup.service');
const Wishlist = require('../wishlist/wishlist.model');
const Category = require('../category/category.model');
const Featured = require('../featured/featured.model');
const DiamondType = require('../diamondType/diamondType.model');
const DiamondShape = require('../diamondShape/diamondShape.model');
const DiamondColor = require('../diamondColor/diamondColor.model');
const DiamondClarity = require('../diamondClarity/diamondClarity.model');
const GemstoneType = require('../gemstoneType/gemstoneType.model');
const GemstoneShape = require('../gemstoneShape/gemstoneShape.model');
const { SHOP_FOR_OPTIONS } = require('./product.filters');
const { escapeRegex, parseCsvList } = require('../../utils/string');
const {
  getProductPopulateOptions,
  buildProductSearchFilter,
  buildProductTypeFilter,
  isTruthyFlag,
} = require('./product.utils');

/**
 * Resolves a product by ObjectId, slug, sku, or ornate tagNo, or its ProductGroup.
 */
async function resolveProductByCodeOrId(codeOrId, populateOptions = null) {
  const isObjectId = mongoose.Types.ObjectId.isValid(codeOrId);
  const popOptions = populateOptions || getProductPopulateOptions();
  const findPopulated = (queryFilter) => {
    let query = Product.findOne(queryFilter);
    for (const pop of popOptions) {
      query = query.populate(pop);
    }
    return query.lean();
  };

  let product = isObjectId ? await findPopulated({ _id: codeOrId }) : null;
  if (!product) {
    product = await findPopulated({
      $or: [
        { 'basicInfo.slug': codeOrId },
        { 'basicInfo.sku': codeOrId },
        { 'ornate.tagNo': codeOrId },
      ],
    });
  }

  if (!product) {
    const groupFilter = isObjectId
      ? { $or: [{ _id: codeOrId }, { slug: codeOrId }, { groupCode: codeOrId }], 'meta.deletedAt': null }
      : { $or: [{ slug: codeOrId }, { groupCode: codeOrId }], 'meta.deletedAt': null };
    const group = await ProductGroup.findOne(groupFilter).lean();
    if (group) {
      const targetProdId = group.primaryProductId || (Array.isArray(group.productIds) ? group.productIds[0] : null);
      if (targetProdId) {
        product = await findPopulated({ _id: targetProdId });
      }
    }
  }

  return product;
}

/**
 * Returns a Set of product ID strings wishlisted by the user
 */
async function getWishlistSet(userId) {
  if (!userId) return new Set();
  try {
    const wishlist = await Wishlist.findOne({ userId }).select('items').lean();
    if (!Array.isArray(wishlist?.items)) return new Set();
    return new Set(
      wishlist.items
        .map((item) => (item?.refId ? String(item.refId) : null))
        .filter(Boolean)
    );
  } catch {
    return new Set();
  }
}

/**
 * Shared base filter for product listing (search, productType, isOrnate, diamond refs, status)
 */
function buildBaseListFilter(queryParams = {}) {
  const filter = { 'meta.deletedAt': null };

  if (queryParams.search) {
    const searchConditions = buildProductSearchFilter(queryParams.search);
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
    const isO = isTruthyFlag(queryParams.isOrnate);
    filter.$and = [
      ...(filter.$and || []),
      { isOrnate: isO ? true : { $ne: true } },
    ];
  }

  ['typeId', 'shapeId', 'colorId', 'clarityId'].forEach((field) => {
    const rawVal = queryParams[field];
    if (!rawVal) return;
    const objIds = parseCsvList(String(rawVal))
      .filter((v) => mongoose.Types.ObjectId.isValid(v))
      .map((v) => new mongoose.Types.ObjectId(v));
    if (objIds.length === 1) {
      filter[field] = objIds[0];
    } else if (objIds.length > 1) {
      filter[field] = { $in: objIds };
    }
  });

  if (queryParams.view === 'storefront') {
    filter.status = 'approved';
  } else if (queryParams.status && queryParams.status !== 'all') {
    filter.status = queryParams.status;
  } else if (!queryParams.status && !isOrnateSpecified) {
    filter.status = 'approved';
  }

  return filter;
}

/**
 * Resolves a category query param (ObjectIds, slugs, or names) to Mongo filter value.
 */
async function resolveCategoryFilter(categoryParam) {
  const catInputs = parseCsvList(categoryParam);
  if (!catInputs.length) return null;

  const validIds = catInputs.filter((id) => mongoose.isValidObjectId(id));
  const slugsOrNames = catInputs.filter((id) => !mongoose.isValidObjectId(id));

  let resolvedIds = [...validIds];
  if (slugsOrNames.length) {
    const catDocs = await Category.find({
      $or: [
        { slug: { $in: slugsOrNames.map((s) => s.toLowerCase()) } },
        { name: { $in: slugsOrNames.map((s) => new RegExp(`^${escapeRegex(s)}$`, 'i')) } },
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

/**
 * Resolves featured campaign / showcase param into product/category/menuItem conditions.
 */
async function resolveFeaturedFilter(featuredParam, hasCategoryParam = false) {
  if (!featuredParam) return { conditions: [], featuredHandpickedIds: [] };

  let featDoc = null;
  if (mongoose.isValidObjectId(featuredParam)) {
    featDoc = await Featured.findOne({ _id: featuredParam, 'meta.deletedAt': null }).lean();
  }
  if (!featDoc) {
    const clean = String(featuredParam).toLowerCase().trim();
    featDoc = await Featured.findOne({
      $or: [
        { name: new RegExp(`^${escapeRegex(clean)}$`, 'i') },
        { name: new RegExp(`^${escapeRegex(clean.replace(/-/g, ' '))}$`, 'i') },
      ],
      'meta.deletedAt': null,
    }).lean();
  }

  if (!featDoc) return { conditions: [], featuredHandpickedIds: [] };

  const conditions = [];
  let featuredHandpickedIds = [];
  const featProductIds = (featDoc.productIds || [])
    .map((id) => (id._id ? id._id.toString() : id.toString()))
    .filter(Boolean);

  if (featProductIds.length > 0) {
    featuredHandpickedIds = featProductIds
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (featuredHandpickedIds.length > 0) {
      conditions.push({ _id: { $in: featuredHandpickedIds } });
    }
  } else {
    if (featDoc.categoryId && !hasCategoryParam) {
      const catId = featDoc.categoryId._id ? featDoc.categoryId._id.toString() : featDoc.categoryId.toString();
      conditions.push({
        categoryIds: mongoose.Types.ObjectId.isValid(catId) ? new mongoose.Types.ObjectId(catId) : catId,
      });
    }
    if (Array.isArray(featDoc.menuItemIds) && featDoc.menuItemIds.length > 0) {
      conditions.push({ menuItemIds: { $in: featDoc.menuItemIds } });
    }
  }

  return { conditions, featuredHandpickedIds };
}

/**
 * Builds active ProductGroup representative + standalone listing condition.
 */
async function buildGroupListingCondition({
  categoryParam = null,
  categoryFilter = null,
  featuredHandpickedIds = [],
} = {}) {
  const groupMetaByRepId = new Map();
  const groupFilter = {
    status: 'active',
    'meta.deletedAt': null,
  };

  let resolvedCatFilter = categoryFilter;
  if (!resolvedCatFilter && categoryParam) {
    resolvedCatFilter = await resolveCategoryFilter(categoryParam);
  }

  if (resolvedCatFilter) {
    const catProductIds = await Product.find({
      categoryIds: resolvedCatFilter,
      'meta.deletedAt': null,
    }).distinct('_id');

    groupFilter.productIds = { $in: catProductIds };
  }

  const activeGroups = await ProductGroup.find(groupFilter)
    .select('_id groupCode groupName slug productIds primaryProductId')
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
    'meta.deletedAt': null,
  });

  const standaloneFilter = { _id: { $nin: allGroupedMemberIds } };
  if (resolvedCatFilter) {
    standaloneFilter.categoryIds = resolvedCatFilter;
  }

  const condition = {
    $or: [
      { _id: { $in: repProductIds } },
      ...(featuredHandpickedIds.length ? [{ _id: { $in: featuredHandpickedIds } }] : []),
      standaloneFilter,
    ],
  };

  return { groupMetaByRepId, condition };
}

function buildAttributeMatchCondition(ids, fields) {
  if (!ids.length) return { _id: { $in: [] } };
  if (fields.length === 1) return { [fields[0]]: { $in: ids } };
  return { $or: fields.map((field) => ({ [field]: { $in: ids } })) };
}

async function resolveMasterFilterByIdOrName(Model, inputs, rowFields, extraKey = null) {
  if (!inputs.length) return null;
  const objectIds = inputs
    .filter((v) => mongoose.isValidObjectId(v))
    .map((v) => new mongoose.Types.ObjectId(v));
  const nonIds = inputs.filter((v) => !mongoose.isValidObjectId(v));

  let resolvedIds = objectIds;
  if (nonIds.length > 0) {
    const orClauses = [{ name: { $in: nonIds.map((v) => new RegExp(`^${escapeRegex(v)}$`, 'i')) } }];
    if (extraKey) {
      orClauses.push({ [extraKey]: { $in: nonIds.map((v) => v.toLowerCase()) } });
    }
    const extraIds = await Model.find({ $or: orClauses, 'meta.deletedAt': null }).distinct('_id');
    resolvedIds = [...resolvedIds, ...extraIds];
  }

  return buildAttributeMatchCondition(resolvedIds, rowFields);
}

/**
 * Builds all dynamic attribute filters (diamondType, diamondShape, diamondColor,
 * clarity, gemstone, gemstoneShape, carat, collection, metal, stockStatus).
 */
async function buildDynamicCatalogFilters(queryParams = {}) {
  const andConditions = [];

  if (queryParams.diamondType) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondType,
      parseCsvList(queryParams.diamondType),
      ['typeId', 'centerDiamondRows.diamondTypeId', 'sideDiamondRows.diamondTypeId', 'variants.diamondTypeId']
    );
    if (cond) andConditions.push(cond);
  }

  if (queryParams.clarity) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondClarity,
      parseCsvList(queryParams.clarity),
      ['clarityId', 'centerDiamondRows.diamondClarityId', 'sideDiamondRows.diamondClarityId', 'variants.diamondClarityId']
    );
    if (cond) andConditions.push(cond);
  }

  if (queryParams.diamondShape) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondShape,
      parseCsvList(queryParams.diamondShape),
      ['shapeId', 'centerDiamondRows.diamondShapeId', 'sideDiamondRows.diamondShapeId']
    );
    if (cond) andConditions.push(cond);
  }

  if (queryParams.diamondColor) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondColor,
      parseCsvList(queryParams.diamondColor),
      ['colorId', 'centerDiamondRows.diamondColorId', 'sideDiamondRows.diamondColorId', 'variants.diamondColorId']
    );
    if (cond) andConditions.push(cond);
  }

  if (queryParams.gemstone) {
    const cond = await resolveMasterFilterByIdOrName(
      GemstoneType,
      parseCsvList(queryParams.gemstone),
      ['gemstoneTypeIds'],
      'slug'
    );
    if (cond) andConditions.push(cond);
  }

  if (queryParams.gemstoneShape) {
    const cond = await resolveMasterFilterByIdOrName(
      GemstoneShape,
      parseCsvList(queryParams.gemstoneShape),
      ['gemstoneShapeIds', 'centerDiamondRows.diamondShapeId'],
      'code'
    );
    if (cond) andConditions.push(cond);
  }

  if (queryParams.carat) {
    const carats = parseCsvList(queryParams.carat);
    if (carats.length) {
      const numericCarats = carats.map((c) => parseFloat(c.replace(/[^\d.]/g, ''))).filter((n) => !isNaN(n));
      const orBranches = [];
      numericCarats.forEach((num) => {
        orBranches.push(
          { carat: { $gte: num - 0.25, $lte: num + 0.25 } },
          { 'centerDiamondRows.caratWeight': { $gte: num - 0.25, $lte: num + 0.25 } },
          { 'variants.caratWeight': { $gte: num - 0.25, $lte: num + 0.25 } },
          { 'pricing.baseCarat': { $gte: num - 0.25, $lte: num + 0.25 } }
        );
      });
      andConditions.push(orBranches.length ? { $or: orBranches } : { _id: { $in: [] } });
    }
  }

  if (queryParams.collection) {
    const collectionVals = parseCsvList(queryParams.collection);
    if (collectionVals.length) {
      const featuredItems = await Featured.find({
        $or: [
          { _id: { $in: collectionVals.filter((v) => mongoose.isValidObjectId(v)) } },
          { name: { $in: collectionVals.map((v) => new RegExp(`^${escapeRegex(v)}$`, 'i')) } },
        ],
        'meta.deletedAt': null,
      }).select('productIds categoryId').lean();

      const pIds = featuredItems.flatMap((f) => (f.productIds || []).map((id) => (id._id || id))).filter(Boolean);
      const catIds = featuredItems.map((f) => (f.categoryId?._id || f.categoryId)).filter(Boolean);

      const branches = [];
      if (pIds.length) branches.push({ _id: { $in: pIds } });
      else if (catIds.length) branches.push({ categoryIds: { $in: catIds } });

      andConditions.push(branches.length ? (branches.length === 1 ? branches[0] : { $or: branches }) : { _id: { $in: [] } });
    }
  }

  if (queryParams.metal) {
    const metals = parseCsvList(queryParams.metal);
    if (metals.length) {
      const orBranches = [];
      const metalRegexes = metals.map((m) => new RegExp(escapeRegex(m), 'i'));

      metals.forEach((m, idx) => {
        const reg = metalRegexes[idx];
        if (/silver/i.test(m)) {
          orBranches.push({ productType: 'silver' }, { 'ornate.metalName': reg });
        } else if (/gold/i.test(m)) {
          orBranches.push({ productType: 'gold' }, { 'ornate.metalName': reg });
        } else if (/platinum/i.test(m)) {
          orBranches.push({ 'ornate.metalName': reg });
        }
      });

      try {
        const MetalColorModel = mongoose.model('MetalColor');
        const matchingColors = await MetalColorModel.find({ name: { $in: metalRegexes } }).distinct('_id');
        if (matchingColors.length) {
          orBranches.push(
            { metalColorIds: { $in: matchingColors } },
            { 'variants.metalColorId': { $in: matchingColors } },
            { 'colorImages.metalColorId': { $in: matchingColors } }
          );
        }
      } catch {
        // ignore optional MetalColor lookup errors
      }
      andConditions.push(orBranches.length ? { $or: orBranches } : { _id: { $in: [] } });
    }
  }

  if (queryParams.stockStatus) {
    const statuses = parseCsvList(queryParams.stockStatus);
    if (statuses.length) {
      const orBranches = [{ stockStatus: { $in: statuses } }];
      if (statuses.includes('In Stock')) {
        orBranches.push({ stockStatus: { $nin: ['Out of Stock', 'Sold'] }, 'ornate.stockQty': { $gt: 0 } });
      }
      if (statuses.includes('Out of Stock')) {
        orBranches.push({ 'ornate.stockQty': { $lte: 0 } });
      }
      andConditions.push({ $or: orBranches });
    }
  }

  return andConditions;
}

/**
 * Computes shopFor audience facet counts from base listing filter.
 */
async function buildShopForFacets(facetFilter) {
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
}

module.exports = {
  resolveProductByCodeOrId,
  getWishlistSet,
  buildBaseListFilter,
  resolveCategoryFilter,
  resolveFeaturedFilter,
  buildGroupListingCondition,
  buildDynamicCatalogFilters,
  buildShopForFacets,
};
