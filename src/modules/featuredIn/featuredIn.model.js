const mongoose = require('mongoose');

const featuredInSchema = new mongoose.Schema(
  {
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
    meta: {
      createdAt: { type: Date, default: Date.now },
      updatedAt: { type: Date, default: Date.now },
      deletedAt: { type: Date, default: null },
    },
  },
  { versionKey: false }
);

featuredInSchema.pre('save', function () {
  this.meta.updatedAt = new Date();
});

featuredInSchema.index({ status: 1, name: 1 });
featuredInSchema.index({ 'meta.deletedAt': 1 });

module.exports = mongoose.model('FeaturedIn', featuredInSchema, 'featured_ins');
