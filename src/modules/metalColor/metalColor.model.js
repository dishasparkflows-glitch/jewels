const mongoose = require('mongoose');

const metalColorSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Owner',
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide metal color name'],
      unique: true,
      trim: true,
      index: true,
    },
    colorCode: {
      type: String,
      trim: true,
      default: '',
    },
    colorCodeEnd: {
      type: String,
      trim: true,
      default: '',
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
    collection: 'metal_colors',
  }
);

module.exports = mongoose.model('MetalColor', metalColorSchema, 'metal_colors');

