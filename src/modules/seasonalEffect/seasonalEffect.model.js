const mongoose = require('mongoose');

const seasonalEffectSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Please provide festival / effect name'],
      trim: true,
      maxlength: 80,
      index: true,
    },
    key: {
      type: String,
      required: [true, 'Please provide unique effect key'],
      unique: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    tag: {
      type: String,
      trim: true,
      maxlength: 60,
      default: '',
    },
    effectType: {
      type: String,
      trim: true,
      lowercase: true,
      default: 'custom',
    },
    icon: {
      type: String,
      trim: true,
      maxlength: 16,
      default: 'â„',
    },
    image: {
      url: { type: String, trim: true, default: '' },
      key: { type: String, trim: true, default: '' },
    },
    defaultColor: {
      type: String,
      trim: true,
      default: '#8b77f2',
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
    collection: 'seasonal_effects',
  }
);

seasonalEffectSchema.index({ status: 1, name: 1 });

module.exports = mongoose.model('SeasonalEffect', seasonalEffectSchema, 'seasonal_effects');
