const mongoose = require('mongoose');

const metalPuritySchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide metal purity name'],
      unique: true,
      trim: true,
      index: true,
    },
    metalType: {
      type: String,
      enum: ['Gold', 'Platinum', 'Silver'],
      default: 'Gold',
      required: true,
      index: true,
    },
    karat: {
      type: Number,
      default: 0,
    },
    order: {
      type: Number,
      default: 0,
      index: true,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      index: true,
    },
  },
  {
    versionKey: false,
    collection: 'metal_purities',
  }
);

metalPuritySchema.index({ metalType: 1, status: 1 });


module.exports = mongoose.model('MetalPurity', metalPuritySchema, 'metal_purities');

