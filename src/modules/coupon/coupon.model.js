const mongoose = require('mongoose');

const couponSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      default: null,
      index: true,
    },
    menuItemIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'MenuItem',
        },
      ],
      default: [],
    },
    // 1. Coupon Details
    coupon: {
      code: {
        type: String,
        required: [true, 'Please add a coupon code'],
        unique: true,
        trim: true,
        uppercase: true,
      },
      description: {
        type: String,
        trim: true,
        default: '',
      },
    },

    // 2. Discount Details
    discount: {
      type: {
        type: String,
        enum: ['Percentage', 'Fixed'],
        default: 'Percentage',
      },
      value: {
        type: Number,
        required: [true, 'Please add a discount value'],
        min: [0, 'Discount value cannot be negative'],
      },
      minimumOrderAmount: {
        type: Number,
        default: 0,
        min: [0, 'Minimum order amount cannot be negative'],
      },
    },

    // 3. Validity Period
    validity: {
      startDate: {
        type: Date,
        default: null,
      },
      endDate: {
        type: Date,
        default: null,
      },
    },

    // 4. Usage Limits
    usage: {
      usageLimit: {
        type: Number,
        default: null,
      },
      usedCount: {
        type: Number,
        default: 0,
      },
      perUserLimit: {
        type: Number,
        default: 1,
      },
    },

    status: {
      type: String,
      enum: ['active', 'inactive', 'expired'],
      default: 'active',
      index: true,
    },
  },
  {
    versionKey: false,
  }
);

couponSchema.index({ 'validity.startDate': 1, 'validity.endDate': 1 });
couponSchema.index({ status: 1, 'meta.createdAt': -1 });


module.exports = mongoose.model('Coupon', couponSchema);
