const mongoose = require('mongoose');

const addressSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User ID is required'],
      index: true,
    },
    address: {
      type: {
        type: String,
        enum: ['home', 'office', 'other'],
        default: 'home',
      },

      phone: String,
      countryCode: {
        type: String,
        default: '+91',
        trim: true,
      },

      addressLine: String,
      street: String,

      city: String,
      state: String,
      pincode: String,
      country: String,
    },

    defaults: {
      isDefault: {
        type: Boolean,
        default: false,
      },
      isBillingDefault: {
        type: Boolean,
        default: false,
      },
      isShippingDefault: {
        type: Boolean,
        default: false,
      },
    },
  },
  {
    versionKey: false
  }
);

// Indexes for fast lookup
addressSchema.index({ userId: 1, 'defaults.isDefault': -1 });
addressSchema.index({ userId: 1, 'defaults.isShippingDefault': -1 });
addressSchema.index({ userId: 1, 'defaults.isBillingDefault': -1 });


module.exports = mongoose.model('Address', addressSchema);
