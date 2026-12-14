const mongoose = require('mongoose');

const happyClientSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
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
  },
  {
    versionKey: false,
    collection: 'happy_clients',
  }
);

happyClientSchema.index({ status: 1, order: 1, 'meta.createdAt': -1 });

module.exports = mongoose.model('HappyClient', happyClientSchema, 'happy_clients');
