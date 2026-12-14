const mongoose = require('mongoose');

const centerDiamondPriceSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    diamondTypeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondType',
      required: true,
      index: true,
    },
    diamondShapeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondShape',
      required: true,
      index: true,
    },
    diamondClarityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondClarity',
      required: true,
      index: true,
    },
    diamondColorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondColor',
      required: true,
      index: true,
    },
    priceUSD: {
      type: Number,
      default: 0,
    },
    priceINR: {
      type: Number,
      default: 0,
    },
    sizeFrom: {
      type: Number,
      default: 0,
    },
    sizeTo: {
      type: Number,
      default: 0,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    versionKey: false,
    strictPopulate: false,
    collection: 'center_diamond_prices',
  }
);

centerDiamondPriceSchema.index(
  {
    diamondTypeId: 1,
    diamondShapeId: 1,
    diamondClarityId: 1,
    diamondColorId: 1,
    sizeFrom: 1,
    sizeTo: 1,
  },
  { unique: true }
);


module.exports = mongoose.model('CenterDiamondPrice', centerDiamondPriceSchema, 'center_diamond_prices');
