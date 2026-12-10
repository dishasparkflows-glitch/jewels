const mongoose = require('mongoose');
const ApiError = require('./ApiError');
const { EXCLUDED_MODELS } = require('./metaPlugin');

const REFERENCE_RULES = {
  Category: [
    { model: 'Product', label: 'Product', fields: ['categoryIds'] },
    { model: 'Banner', label: 'Banner', fields: ['display.categoryId', 'collectionImages.categoryId'] },
    { model: 'Coupon', label: 'Coupon', fields: ['categoryId'] },
    { model: 'Featured', label: 'Featured Collection', fields: ['categoryId'] },
    { model: 'Filter', label: 'Filter Config', fields: ['categoryConfigs.categoryId'] },
    { model: 'MenuSection', label: 'Menu Section', fields: ['categoryId'] },
    { model: 'Size', label: 'Size Master', fields: ['categoryId'] },
  ],
  BlogCategory: [
    { model: 'Blog', label: 'Blog', fields: ['blogCategory'] },
  ],
  MenuSection: [
    { model: 'MenuItem', label: 'Menu Item', fields: ['menuSectionId'] },
  ],
  MenuItem: [
    { model: 'Product', label: 'Product', fields: ['menuItemIds'] },
    { model: 'Banner', label: 'Banner', fields: ['display.menuItemIds'] },
    { model: 'Featured', label: 'Featured Collection', fields: ['menuItemIds'] },
  ],
  MetalColor: [
    { model: 'Product', label: 'Product', fields: ['metalColorIds', 'variants.metalColorId', 'colorImages.metalColorId'] },
  ],
  MetalPurity: [
    { model: 'Product', label: 'Product', fields: ['metalPurityIds', 'variants.metalPurityId'] },
  ],
  Size: [
    { model: 'Product', label: 'Product', fields: ['sizeIds'] },
  ],
  DiamondType: [
    {
      model: 'Product',
      label: 'Product',
      fields: [
        'variants.diamondTypeId',
        'centerDiamondRows.diamondTypeId',
        'sideDiamondRows.diamondTypeId',
        'colorStoneRows.diamondTypeId',
        'colorStoneRows.diamondType',
        'sideColorStoneRows.diamondTypeId',
        'sideColorStoneRows.diamondType',
      ],
    },
    { model: 'Diamond', label: 'Diamond', fields: ['typeId'] },
    { model: 'CenterDiamondPrice', label: 'Center Diamond Price', fields: ['diamondTypeId'] },
    { model: 'SideDiamondPrice', label: 'Side Diamond Price', fields: ['diamondTypeId'] },
    { model: 'DiamondPrice', label: 'Diamond Price', fields: ['diamondTypeId'] },
  ],
  DiamondShape: [
    {
      model: 'Product',
      label: 'Product',
      fields: [
        'variants.diamondShapeId',
        'centerDiamondRows.diamondShapeId',
        'sideDiamondRows.diamondShapeId',
        'colorStoneRows.diamondShapeId',
        'colorStoneRows.diamondShape',
        'sideColorStoneRows.diamondShapeId',
        'sideColorStoneRows.diamondShape',
      ],
    },
    { model: 'Diamond', label: 'Diamond', fields: ['shapeId'] },
    { model: 'CenterDiamondPrice', label: 'Center Diamond Price', fields: ['diamondShapeId'] },
    { model: 'SideDiamondPrice', label: 'Side Diamond Price', fields: ['diamondShapeId'] },
    { model: 'DiamondPrice', label: 'Diamond Price', fields: ['diamondShapeId'] },
  ],
  DiamondColor: [
    {
      model: 'Product',
      label: 'Product',
      fields: [
        'variants.diamondColorId',
        'centerDiamondRows.diamondColorId',
        'sideDiamondRows.diamondColorId',
      ],
    },
    { model: 'Diamond', label: 'Diamond', fields: ['colorId'] },
    { model: 'CenterDiamondPrice', label: 'Center Diamond Price', fields: ['diamondColorId'] },
    { model: 'SideDiamondPrice', label: 'Side Diamond Price', fields: ['diamondColorId'] },
    { model: 'DiamondPrice', label: 'Diamond Price', fields: ['diamondColorId'] },
  ],
  DiamondClarity: [
    {
      model: 'Product',
      label: 'Product',
      fields: [
        'variants.diamondClarityId',
        'centerDiamondRows.diamondClarityId',
        'sideDiamondRows.diamondClarityId',
      ],
    },
    { model: 'Diamond', label: 'Diamond', fields: ['clarityId'] },
    { model: 'CenterDiamondPrice', label: 'Center Diamond Price', fields: ['diamondClarityId'] },
    { model: 'SideDiamondPrice', label: 'Side Diamond Price', fields: ['diamondClarityId'] },
    { model: 'DiamondPrice', label: 'Diamond Price', fields: ['diamondClarityId'] },
  ],
  GemstoneType: [
    { model: 'Product', label: 'Product', fields: ['gemstoneTypeIds'] },
  ],
  GemstoneShape: [
    { model: 'Product', label: 'Product', fields: ['gemstoneShapeIds'] },
  ],
  Coupon: [
    { model: 'Order', label: 'Order', fields: ['coupon.couponId'] },
  ],
  Banner: [
    { model: 'Product', label: 'Product', fields: ['promoBannerIds'] },
  ],
};

function getRegisteredModel(modelName) {
  if (mongoose.models[modelName]) return mongoose.models[modelName];
  try {
    return mongoose.model(modelName);
  } catch {
    return null;
  }
}

function modelHasSoftDelete(Model, modelName) {
  if (Model?.schema?.path?.('meta.deletedAt')) return true;
  const normalized = String(modelName || '').toLowerCase();
  return !EXCLUDED_MODELS.has(normalized);
}

/**
 * Checks whether the given master record ID (or IDs) is referenced in any dependent model.
 * Throws a 409 ApiError naming the referencing model(s) if any reference exists.
 *
 * @param {string} masterModelName Key in REFERENCE_RULES (e.g. 'Category', 'MetalColor')
 * @param {string|string[]} idOrIds Single record ID or array of IDs
 * @param {string} [recordLabel] Human-readable name for the master record being deleted
 */
async function assertNotReferenced(masterModelName, idOrIds, recordLabel = masterModelName) {
  const rules = REFERENCE_RULES[masterModelName];
  if (!Array.isArray(rules) || rules.length === 0) return;

  const isBulk = Array.isArray(idOrIds);
  const rawIds = isBulk ? idOrIds : [idOrIds];
  const objectIds = [
    ...new Set(
      rawIds
        .map((val) => String(val?._id || val || '').trim())
        .filter((id) => mongoose.isValidObjectId(id))
    ),
  ].map((id) => new mongoose.Types.ObjectId(id));

  if (objectIds.length === 0) return;

  const idMatch = objectIds.length === 1 ? objectIds[0] : { $in: objectIds };

  const checks = await Promise.all(
    rules.map(async (rule) => {
      const TargetModel = getRegisteredModel(rule.model);
      if (!TargetModel) return null;

      const fieldConditions = rule.fields.map((field) => ({ [field]: idMatch }));
      const filter =
        fieldConditions.length === 1 ? fieldConditions[0] : { $or: fieldConditions };

      if (modelHasSoftDelete(TargetModel, rule.model)) {
        filter['meta.deletedAt'] = null;
      }

      const exists = await TargetModel.exists(filter);
      return exists ? rule.label || rule.model : null;
    })
  );

  const usedInModels = [...new Set(checks.filter(Boolean))];
  if (usedInModels.length > 0) {
    const modelsText = usedInModels.join(', ');
    const message = isBulk
      ? `Cannot delete selected ${recordLabel}(s): this record is used in ${modelsText}, so please do not delete them.`
      : `Cannot delete ${recordLabel}: this record is used in ${modelsText}, so please do not delete it.`;
    throw new ApiError(409, message);
  }
}

module.exports = {
  REFERENCE_RULES,
  assertNotReferenced,
};
