const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema(
  {
    itemType: {
      type: String,
      default: 'product',
      required: true,
    },
    refId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    sku: {
      type: String,
      default: '',
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      default: 0,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      default: 1,
    },
    totalItemPrice: {
      type: Number,
      default: 0,
    },
    selectedMetal: {
      type: String,
      default: '',
    },
    selectedSize: {
      type: String,
      default: '',
    },
    selectedAttributes: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { _id: true }
);

const addressSnapshotSchema = new mongoose.Schema(
  {
    firstName: { type: String, default: '' },
    lastName: { type: String, default: '' },
    fullName: { type: String, default: '' },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
    countryCode: { type: String, default: '+91' },
    addressLine: { type: String, default: '' },
    apartment: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    postalCode: { type: String, default: '' },
    country: { type: String, default: 'India' },
  },
  { _id: false }
);

const orderTimelineSchema = new mongoose.Schema(
  {
    placed: {
      at: { type: Date, default: Date.now },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
    accepted: {
      at: { type: Date, default: null },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
    cancelled: {
      at: { type: Date, default: null },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
    shipped: {
      at: { type: Date, default: null },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
    delivered: {
      at: { type: Date, default: null },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    orderNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    customer: {
      firstName: { type: String, default: '' },
      lastName: { type: String, default: '' },
      email: { type: String, default: '', index: true },
      phone: { type: String, default: '', index: true },
      countryCode: { type: String, default: '+91' },
    },
    shippingAddress: {
      type: addressSnapshotSchema,
      required: true,
    },
    items: {
      type: [orderItemSchema],
      validate: [(val) => val && val.length > 0, 'Order must contain at least one item'],
    },
    pricing: {
      subtotal: { type: Number, required: true, default: 0 },
      shipping: { type: Number, required: true, default: 0 },
      tax: { type: Number, required: true, default: 0 },
      discount: { type: Number, default: 0 },
      total: { type: Number, required: true, default: 0 },
      codDueNow: { type: Number, default: 0 },
      codRemaining: { type: Number, default: 0 },
      paidAmount: { type: Number, default: 0 },
    },
    coupon: {
      code: { type: String, default: null },
      discountAmount: { type: Number, default: 0 },
      discountType: { type: String, enum: ['Percentage', 'Fixed', null], default: null },
      discountValue: { type: Number, default: 0 },
      couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', default: null },
    },
    payment: {
      method: {
        type: String,
        enum: ['online', 'cod'],
        default: 'online',
      },
      provider: {
        type: String,
        enum: ['razorpay', 'ccavenue', 'cod'],
        default: 'razorpay',
      },
      status: {
        type: String,
        enum: ['pending', 'processing', 'paid', 'partially_paid', 'failed', 'refunded'],
        default: 'pending',
        index: true,
      },
      transactionId: { type: String, default: null, index: true },
      gatewayOrderId: { type: String, default: null, index: true },
      signature: { type: String, default: null },
      paymentMode: { type: String, default: null }, // e.g. 'UPI', 'NetBanking', 'Credit Card'
      paidAt: { type: Date, default: null },
      paymentDetails: { type: mongoose.Schema.Types.Mixed, default: null },
      failureReason: { type: String, default: null },
    },
    orderStatus: {
      type: String,
      enum: ['pending', 'processing', 'accepted', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'return_requested', 'returned'],
      default: 'pending',
      index: true,
    },
    logisticsProvider: {
      type: String,
      enum: ['Shiprocket', 'Sequel', null],
      default: null,
    },
    shiprocketInfo: {
      status: {
        type: String,
        enum: ['not_started', 'creating', 'success', 'failed', 'cancelled'],
      },
      creatingSince: { type: Date},
      shiprocketOrderId: { type: String },
      shiprocketShipmentId: { type: String},
      awbCode: { type: String, index: true },
      courierName: { type: String },
      courierId: { type: Number },
      labelUrl: { type: String },
      manifestUrl: { type: String },
      pickupScheduledDate: { type: Date },
      lastError: { type: String },
    },
    orderTimeline: {
      type: orderTimelineSchema,
      default: () => ({
        placed: { at: new Date(), by: null },
        accepted: { at: null, by: null },
        cancelled: { at: null, by: null },
        shipped: { at: null, by: null },
        delivered: { at: null, by: null },
      }),
    },
    notes: {
      type: String
    },
  },
  {
    versionKey: false,
    collection: 'orders',
  }
);

/**
 * Generate formatted sequential order numbers: RJ/ORD-0001, RJ/ORD-0002, etc.
 */
orderSchema.statics.generateOrderNumber = async function () {
  const counters = this.db.collection('counters');
  let res = await counters.findOneAndUpdate(
    { _id: 'order_number' },
    { $inc: { seq: 1 } },
    { returnDocument: 'after' }
  );

  let nextSeq = res?.seq;
  if (!nextSeq) {
    const lastOrder = await this.findOne({ orderNumber: { $regex: /^RJ\/ORD-(\d+)/i } })
      .sort({ _id: -1 })
      .select('orderNumber')
      .lean();
    const match = lastOrder?.orderNumber?.match(/^RJ\/ORD-(\d+)/i);
    const seedSeq = match ? parseInt(match[1], 10) : await this.countDocuments();

    await counters.updateOne(
      { _id: 'order_number' },
      { $setOnInsert: { seq: seedSeq } },
      { upsert: true }
    );

    res = await counters.findOneAndUpdate(
      { _id: 'order_number' },
      { $inc: { seq: 1 } },
      { returnDocument: 'after' }
    );
    nextSeq = res.seq;
  }

  return `RJ/ORD-${String(nextSeq).padStart(4, '0')}`;
};

orderSchema.pre('validate', async function (next) {
  if (!this.orderNumber) {
    try {
      this.orderNumber = await this.constructor.generateOrderNumber();
    } catch (err) {
      return next(err);
    }
  }

  // Ensure orderTimeline placed object contains order creation timestamp and userId
  if (!this.orderTimeline) {
    this.orderTimeline = {};
  }
  if (!this.orderTimeline.placed) {
    this.orderTimeline.placed = { at: new Date(), by: this.userId || null };
  } else {
    if (!this.orderTimeline.placed.at) {
      this.orderTimeline.placed.at = new Date();
    }
    if (!this.orderTimeline.placed.by && this.userId) {
      this.orderTimeline.placed.by = this.userId;
    }
  }

  next();
});

orderSchema.index({ userId: 1, 'meta.createdAt': -1 });
orderSchema.index({ orderStatus: 1, 'meta.createdAt': -1 });
orderSchema.index({ 'customer.email': 1, 'meta.createdAt': -1 });
orderSchema.index({ 'customer.phone': 1, 'meta.createdAt': -1 });

module.exports = mongoose.model('Order', orderSchema);

