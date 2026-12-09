const mongoose = require('mongoose');

const happyClientSchema = new mongoose.Schema(
  {
    image: {
      url: { type: String, required: true, trim: true },
      key: { type: String, default: '', trim: true },
    },
    clientName: {
      type: String,
      trim: true,
      default: '',
    },
    caption: {
      type: String,
      trim: true,
      default: '',
    },
    linkUrl: {
      type: String,
      trim: true,
      default: '',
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
    meta: {
      createdAt: { type: Date, default: Date.now },
      updatedAt: { type: Date, default: Date.now },
      deletedAt: { type: Date, default: null },
    },
  },
  {
    versionKey: false,
    collection: 'happy_clients',
  }
);

happyClientSchema.pre('save', function () {
  this.meta.updatedAt = new Date();
});

happyClientSchema.index({ status: 1, order: 1, 'meta.createdAt': -1 });
happyClientSchema.index({ 'meta.deletedAt': 1 });

module.exports = mongoose.model('HappyClient', happyClientSchema, 'happy_clients');
