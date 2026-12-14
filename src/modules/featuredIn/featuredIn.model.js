const mongoose = require('mongoose');

const featuredInSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    logo: {
      url: { type: String, required: true, trim: true },
      key: { type: String, default: '', trim: true },
    },
    linkUrl: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
  },
  { versionKey: false }
);

featuredInSchema.index({ status: 1, name: 1 });

module.exports = mongoose.model('FeaturedIn', featuredInSchema, 'featured_ins');
