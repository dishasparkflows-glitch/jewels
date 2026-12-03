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
const cloudflareR2 = require('../../utils/cloudflareR2');
const { escapeRegex, parseCsvList } = require('../../utils/string');
const {
  getProductPopulateOptions,
  buildProductSearchFilter,
  buildProductTypeFilter,
  isTruthyFlag,
} = require('./product.utils');

/**
 * Resolves a product by ObjectId, slug, sku, or ornate tagNo.
 * Supports fallback to stripped sequence slugs and product groups.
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

  // Prefer direct _id primary-key lookup when valid ObjectId, falling back to slug/sku/tag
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

  // Fallback 1: If not found and id ends with group sequence (e.g. -000030), try stripping the sequence
  if (!product && typeof codeOrId === 'string' && /-\d{6}$/.test(codeOrId)) {
    const strippedSlug = codeOrId.replace(/-\d{6}$/, '');
    product = await findPopulated({ 'basicInfo.slug': strippedSlug });
  }

  // Fallback 2: Check ProductGroup by slug, groupCode, or _id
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
 * Fetches and caches media file sizes using Cloudflare R2 metadata
 */
async function populateMediaSizes(product) {
  if (!product) return;
  let hasUpdates = false;

  if (Array.isArray(product.colorImages)) {
    for (const colorGroup of product.colorImages) {
      if (Array.isArray(colorGroup.images)) {
        await Promise.all(
          colorGroup.images.map(async (img) => {
            if ((!img.fileSize || !img.size) && (img.key || img.url)) {
              try {
                const meta = await cloudflareR2.getFileMetadata(img.key || img.url);
                if (meta && meta.fileSize) {
                  img.fileSize = meta.fileSize;
                  img.size = meta.size;
                  img.allowCompression = meta.allowCompression;
                  hasUpdates = true;
                }
              } catch {
                // ignore
              }
            } else if (img.fileSize && !img.size) {
              const isKb = img.fileSize < 1024 * 1024;
              img.size = isKb ? `${Math.round(img.fileSize / 1024)} KB` : `${(img.fileSize / (1024 * 1024)).toFixed(1)} MB`;
              img.allowCompression = !isKb;
            }
          })
        );
      }
    }
  }

  if (Array.isArray(product.ornate?.ornateImages)) {
    await Promise.all(
      product.ornate.ornateImages.map(async (img) => {
        if ((!img.fileSize || !img.size) && (img.key || img.url)) {
          try {
            const meta = await cloudflareR2.getFileMetadata(img.key || img.url);
            if (meta && meta.fileSize) {
              img.fileSize = meta.fileSize;
              img.size = meta.size;
              img.allowCompression = meta.allowCompression;
              hasUpdates = true;
            }
          } catch {
            // ignore
          }
        }
      })
    );
  }

  if (hasUpdates && product._id) {
    try {
      await Product.updateOne(
        { _id: product._id },
        {
          $set: {
            ...(product.colorImages ? { colorImages: product.colorImages } : {}),
            ...(product.ornate?.ornateImages ? { 'ornate.ornateImages': product.ornate.ornateImages } : {}),
          },
        }
      );
    } catch (err) {
      console.warn('[ProductQuery] Failed to persist media sizes:', err.message);
    }
  }
}

/**
 * Builds administrative listing filters for product catalog management
 */
function buildAdminFilter(queryParams) {
  const filter = { 'meta.deletedAt': null };

  if (queryParams.search) {
    const searchConditions = buildProductSearchFilter(queryParams.search);
    if (searchConditions) filter.$or = searchConditions;
  }

  const isOrnateSpecified = queryParams.isOrnate !== undefined && queryParams.isOrnate !== '';
  if (queryParams.productType) {
    const typeCondition = buildProductTypeFilter(queryParams.productType, isOrnateSpecified);
    if (typeCondition) {
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, typeCondition];
        delete filter.$or;
      } else {
        Object.assign(filter, typeCondition);
      }
    }
  }

  if (isOrnateSpecified) {
    filter.isOrnate = queryParams.isOrnate === 'true';
  }

  if (queryParams.category) {
    filter.categoryIds = queryParams.category;
  }

  if (queryParams.status && queryParams.status !== 'all') {
    filter.status = queryParams.status;
  }

  return filter;
}

/**
 * Shared base filter for product listing (search, productType, isOrnate, status)
 */
function buildBaseListFilter(queryParams = {}) {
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
        { slug: clean },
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

    groupFilter.$or = [
      { categoryId: resolvedCatFilter },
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

const STONE_DIAMOND_TYPE_FIELDS = [
  'typeId',
  'variants.diamondTypeId',
  'centerDiamondRows.diamondTypeId',
  'sideDiamondRows.diamondTypeId',
  'colorStoneRows.diamondTypeId',
  'sideColorStoneRows.diamondTypeId',
];

async function buildDiamondOriginCondition(nameRegex) {
  const typeIds = await DiamondType.find({
    name: { $regex: nameRegex },
    'meta.deletedAt': null,
  }).distinct('_id');

  return {
    $or: [
      ...STONE_DIAMOND_TYPE_FIELDS.map((field) => ({ [field]: { $in: typeIds } })),
      { 'variants.combination': { $regex: nameRegex } },
    ],
  };
}

async function buildDiamondFilterConditions(rawDiamondFilter) {
  const activeFilters = [...new Set(parseCsvList(rawDiamondFilter))];
  if (!activeFilters.length) return [];

  const typeConditions = [];
  const colorstoneConditions = [];
  const placementConditions = [];
  const otherConditions = [];

  for (const df of activeFilters) {
    if (df === 'labgrown' || df === 'lab_grown') {
      typeConditions.push(await buildDiamondOriginCondition(/lab\s*grown|lab/i));
    } else if (df === 'natural') {
      typeConditions.push(await buildDiamondOriginCondition(/natural/i));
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
            $or: [{ 'centerDiamondRows.0': { $exists: true } }, { 'variants.centerDiamondCost': { $gt: 0 } }],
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
            $or: [{ 'centerDiamondRows.0': { $exists: true } }, { 'variants.centerDiamondCost': { $gt: 0 } }],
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
          $or: STONE_DIAMOND_TYPE_FIELDS.map((field) => ({ [field]: typeObjId })),
        });
      }
    }
  }

  return [typeConditions, colorstoneConditions, placementConditions, otherConditions]
    .filter((group) => group.length > 0)
    .map((group) => (group.length > 1 ? { $or: group } : group[0]));
}

async function resolveMasterFilterByIdOrName(Model, inputs, rowFields) {
  if (!inputs.length) return null;
  const docs = await Model.find({
    $or: [
      { _id: { $in: inputs.filter((v) => mongoose.isValidObjectId(v)) } },
      { name: { $in: inputs.map((v) => new RegExp(`^${escapeRegex(v)}$`, 'i')) } },
    ],
  }).distinct('_id');

  const ids = docs.length ? docs : inputs.filter((v) => mongoose.isValidObjectId(v));
  const regexList = inputs.map((v) => new RegExp(escapeRegex(v), 'i'));

  return {
    $or: [
      ...(ids.length ? rowFields.map((field) => ({ [field]: { $in: ids } })) : []),
      { 'basicInfo.title': { $in: regexList } },
      { 'basicInfo.description': { $in: regexList } },
    ],
  };
}

/**
 * Builds all dynamic attribute filters (diamondFilter, diamondType, clarity, gemstone,
 * gemstoneShape, carat, collection, metal, stockStatus/availability).
 */
async function buildDynamicCatalogFilters(queryParams = {}) {
  const andConditions = [];

  const rawDiamondFilter = queryParams.diamondFilter || queryParams.filter?.diamondFilter;
  if (rawDiamondFilter) {
    andConditions.push(...(await buildDiamondFilterConditions(rawDiamondFilter)));
  }

  if (queryParams.diamondType) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondType,
      parseCsvList(queryParams.diamondType),
      ['typeId', 'centerDiamondRows.diamondTypeId', 'sideDiamondRows.diamondTypeId', 'variants.diamondTypeId']
    );
    if (cond) andConditions.push(cond);
  }

  const clarityParam = queryParams.clarity || queryParams.diamondClarity;
  if (clarityParam) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondClarity,
      parseCsvList(clarityParam),
      ['clarityId', 'centerDiamondRows.diamondClarityId', 'sideDiamondRows.diamondClarityId', 'variants.diamondClarityId']
    );
    if (cond) andConditions.push(cond);
  }

  const diamondShapeParam = queryParams.diamondShape || queryParams.shape;
  if (diamondShapeParam) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondShape,
      parseCsvList(diamondShapeParam),
      ['shapeId', 'centerDiamondRows.diamondShapeId', 'sideDiamondRows.diamondShapeId']
    );
    if (cond) andConditions.push(cond);
  }

  const diamondColorParam = queryParams.diamondColor || queryParams.color;
  if (diamondColorParam) {
    const cond = await resolveMasterFilterByIdOrName(
      DiamondColor,
      parseCsvList(diamondColorParam),
      ['colorId', 'centerDiamondRows.diamondColorId', 'sideDiamondRows.diamondColorId', 'variants.diamondColorId']
    );
    if (cond) andConditions.push(cond);
  }

  const gemstoneParam = queryParams.gemstone || queryParams.stone_names;
  if (gemstoneParam) {
    const gemstones = parseCsvList(gemstoneParam);
    if (gemstones.length) {
      const gtDocs = await GemstoneType.find({
        $or: [
          { _id: { $in: gemstones.filter((g) => mongoose.isValidObjectId(g)) } },
          { slug: { $in: gemstones.map((g) => g.toLowerCase()) } },
          { name: { $in: gemstones.map((g) => new RegExp(`^${escapeRegex(g)}$`, 'i')) } },
        ],
      }).lean();
      const stoneIds = gtDocs.map((d) => d._id);
      const stoneNames = gtDocs.length ? gtDocs.map((d) => d.name) : gemstones;
      const regexList = stoneNames.map((n) => new RegExp(escapeRegex(n), 'i'));

      andConditions.push({
        $or: [
          ...(stoneIds.length ? [{ gemstoneTypeIds: { $in: stoneIds } }] : []),
          { gemstone: { $in: stoneNames } },
          { 'specifications.gemstone': { $in: stoneNames } },
          { 'basicInfo.title': { $in: regexList } },
          { 'basicInfo.description': { $in: regexList } },
        ],
      });
    }
  }

  const gemstoneShapeParam = queryParams.gemstoneShape || queryParams.stone_shapes;
  if (gemstoneShapeParam) {
    const shapes = parseCsvList(gemstoneShapeParam);
    if (shapes.length) {
      const gsDocs = await GemstoneShape.find({
        $or: [
          { _id: { $in: shapes.filter((sh) => mongoose.isValidObjectId(sh)) } },
          { code: { $in: shapes.map((sh) => sh.toLowerCase()) } },
          { name: { $in: shapes.map((sh) => new RegExp(`^${escapeRegex(sh)}$`, 'i')) } },
        ],
      }).lean();
      const shapeIds = gsDocs.map((d) => d._id);
      const shapeNames = gsDocs.length ? gsDocs.map((d) => d.name) : shapes;
      const regexList = shapeNames.map((sh) => new RegExp(escapeRegex(sh), 'i'));

      andConditions.push({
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
      });
    }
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
      carats.forEach((c) => {
        orBranches.push({ 'basicInfo.title': new RegExp(escapeRegex(c), 'i') });
      });
      if (orBranches.length) andConditions.push({ $or: orBranches });
    }
  }

  const minCarat = queryParams.minCarat !== undefined && queryParams.minCarat !== '' ? Number(queryParams.minCarat) : null;
  const maxCarat = queryParams.maxCarat !== undefined && queryParams.maxCarat !== '' ? Number(queryParams.maxCarat) : null;
  if ((minCarat !== null && !Number.isNaN(minCarat)) || (maxCarat !== null && !Number.isNaN(maxCarat))) {
    const range = {};
    if (minCarat !== null && !Number.isNaN(minCarat)) range.$gte = minCarat;
    if (maxCarat !== null && !Number.isNaN(maxCarat)) range.$lte = maxCarat;
    andConditions.push({
      $or: [
        { carat: range },
        { 'pricing.baseCarat': range },
        { 'centerDiamondRows.caratWeight': range },
        { 'variants.caratWeight': range },
      ],
    });
  }

  if (queryParams.collection) {
    const collectionVals = parseCsvList(queryParams.collection);
    if (collectionVals.length) {
      const featuredItems = await Featured.find({
        $or: [
          { _id: { $in: collectionVals.filter((v) => mongoose.isValidObjectId(v)) } },
          { name: { $in: collectionVals.map((v) => new RegExp(`^${escapeRegex(v)}$`, 'i')) } },
        ],
      }).select('productIds categoryId name').lean();

      const pIds = featuredItems.flatMap((f) => (f.productIds || []).map((id) => (id._id || id))).filter(Boolean);
      const catIds = featuredItems.map((f) => (f.categoryId?._id || f.categoryId)).filter(Boolean);
      const regexList = collectionVals.map((v) => new RegExp(escapeRegex(v), 'i'));

      andConditions.push({
        $or: [
          ...(pIds.length ? [{ _id: { $in: pIds } }] : []),
          ...(pIds.length === 0 && catIds.length ? [{ categoryIds: { $in: catIds } }] : []),
          { 'ornate.groupName': { $in: regexList } },
          { 'ornate.customGroupName': { $in: regexList } },
          { 'basicInfo.title': { $in: regexList } },
        ],
      });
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
        orBranches.push({ 'basicInfo.title': reg });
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
      } catch (_) {
        // ignore optional MetalColor lookup errors
      }
      if (orBranches.length) andConditions.push({ $or: orBranches });
    }
  }

  const stockParam = queryParams.stockStatus || queryParams.availability;
  if (stockParam) {
    const statuses = parseCsvList(stockParam);
    if (statuses.length) {
      const orBranches = [{ stockStatus: { $in: statuses } }];
      if (statuses.includes('In Stock')) {
        orBranches.push({ 'ornate.isSold': false, 'ornate.stockQty': { $gt: 0 } });
      }
      if (statuses.includes('Out of Stock')) {
        orBranches.push({ $or: [{ 'ornate.isSold': true }, { 'ornate.stockQty': { $lte: 0 } }] });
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
  populateMediaSizes,
  buildAdminFilter,
  buildBaseListFilter,
  resolveCategoryFilter,
  resolveFeaturedFilter,
  buildGroupListingCondition,
  buildDynamicCatalogFilters,
  buildShopForFacets,
};
