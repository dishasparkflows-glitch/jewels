const mongoose = require('mongoose');

const newsletterSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    subscriberKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
      index: true,
    },
    whatsapp: {
      _id: false,
      countryCode: {
        type: String,
        trim: true,
        default: '91',
      },
      number: {
        type: String,
        trim: true,
        default: '',
      },
    },
    name: {
      type: String,
      trim: true,
      default: '',
    },
    welcomeCouponCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: '',
    },
    status: {
      type: String,
      enum: ['subscribed', 'unsubscribed'],
      default: 'subscribed',
      index: true,
    },
    subscribedAt: {
      type: Date,
      default: Date.now,
    },
    unsubscribedAt: {
      type: Date,
      default: null,
    },
  },
  {
    versionKey: false,
    collection: 'newsletters',
  }
);

newsletterSchema.index({ status: 1, 'meta.createdAt': -1 });
newsletterSchema.index({ 'whatsapp.number': 1 });

module.exports = mongoose.model('Newsletter', newsletterSchema, 'newsletters');
