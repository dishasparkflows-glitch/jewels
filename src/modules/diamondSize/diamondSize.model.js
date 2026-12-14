const mongoose = require('mongoose');

const diamondSizeSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide diamond size name'],
      unique: true,
      trim: true,
      index: true,
    },
    sizeFrom: {
      type: Number,
      required: [true, 'Please provide size from'],
      min: [0, 'sizeFrom cannot be negative'],
    },
    sizeTo: {
      type: Number,
      required: [true, 'Please provide size to'],
      min: [0, 'sizeTo cannot be negative'],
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
    collection: 'diamond_sizes',
  }
);

diamondSizeSchema.index({ sizeFrom: 1, sizeTo: 1 });


module.exports = mongoose.model('DiamondSize', diamondSizeSchema, 'diamond_sizes');

