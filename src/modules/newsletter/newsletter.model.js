const mongoose = require('mongoose');

const newsletterSchema = new mongoose.Schema(
  {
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
    source: {
      type: String,
      enum: ['footer', 'popup', 'checkout', 'landing', 'admin', 'other'],
      default: 'footer',
      index: true,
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
