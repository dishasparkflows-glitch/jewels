const mongoose = require('mongoose');

const custJewelleryBeforAfterSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    beforeImage: {
      url: {
        type: String,
        required: true,
      },
      key: {
        type: String,
        required: true,
      },
    },
    afterImage: {
      url: {
        type: String,
        required: true,
      },
      key: {
        type: String,
        required: true,
      },
    },
    alt: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      index: true,
    },
    position: {
      type: Number,
      default: 0,
      index: true,
    },
  },
  {
    versionKey: false,
    collection: 'cust_jewellery_before_afters',
  }
);


module.exports = mongoose.model('CustJewelleryBeforAfter', custJewelleryBeforAfterSchema, 'cust_jewellery_before_afters');
