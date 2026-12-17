const mongoose = require('mongoose');

const goldPriceBreakupSchema = new mongoose.Schema(
  {
    metalWeight: { type: Number, min: 0, default: 0 },
    metalRate: { type: Number, min: 0, default: 0 },
    metalCost: { type: Number, min: 0, default: 0 },
    centerDiamondWeight: { type: Number, min: 0, default: 0 },
    centerDiamondRate: { type: Number, min: 0, default: 0 },
    centerDiamondCost: { type: Number, min: 0, default: 0 },
    colorStoneWeight: { type: Number, min: 0, default: 0 },
    colorStoneRate: { type: Number, min: 0, default: 0 },
    colorStoneCost: { type: Number, min: 0, default: 0 },
    sideDiamondWeight: { type: Number, min: 0, default: 0 },
    sideDiamondRate: { type: Number, min: 0, default: 0 },
    sideDiamondCost: { type: Number, min: 0, default: 0 },
    sideColorStoneWeight: { type: Number, min: 0, default: 0 },
    sideColorStoneRate: { type: Number, min: 0, default: 0 },
    sideColorStoneCost: { type: Number, min: 0, default: 0 },
    labourCharge: { type: Number, min: 0, default: 0 },
    certificateCharge: { type: Number, min: 0, default: 0 },
    otherAmount: { type: Number, min: 0, default: 0 },
    subtotal: { type: Number, min: 0, default: 0 },
    gstPercentage: { type: Number, min: 0, default: 3 },
    gstAmount: { type: Number, min: 0, default: 0 },
    unitFinalPrice: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

const invoiceItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      default: null,
    },
    variantId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    productType: {
      type: String,
      enum: ['gold', 'silver', 'diamond'],
      default: 'gold',
    },
    isOrnate: {
      type: Boolean,
      default: false,
    },
    title: {
      type: String,
      required: [true, 'Item title is required'],
      trim: true,
    },
    sku: {
      type: String,
      trim: true,
      default: '',
    },
    hsnCode: {
      type: String,
      trim: true,
      default: '7113',
    },
    imageUrl: {
      type: String,
      trim: true,
      default: '',
    },
    variantLabel: {
      type: String,
      trim: true,
      default: '',
    },
    metalPurity: {
      type: String,
      trim: true,
      default: '',
    },
    metalColor: {
      type: String,
      trim: true,
      default: '',
    },
    size: {
      type: String,
      trim: true,
      default: '',
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1'],
      default: 1,
    },
    showPriceBreakup: {
      type: Boolean,
      default: false,
    },
    priceBreakup: {
      type: goldPriceBreakupSchema,
      default: undefined,
    },
    mrp: {
      type: Number,
      min: 0,
      default: 0,
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    gstPercentage: {
      type: Number,
      min: 0,
      default: 0,
    },
    gstAmount: {
      type: Number,
      min: 0,
      default: 0,
    },
    lineTotal: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
  },
  { _id: true }
);

const invoiceSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    invoiceNumber: {
      type: String,
      required: [true, 'Invoice number is required'],
      unique: true,
      trim: true,
      index: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      default: null,
      index: true,
    },
    orderNumber: {
      type: String,
      trim: true,
      default: '',
    },
    invoiceType: {
      type: String,
      enum: ['tax_invoice', 'proforma', 'retail_invoice'],
      default: 'tax_invoice',
    },
    invoiceDate: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: ['draft', 'issued', 'paid', 'cancelled'],
      default: 'issued',
      index: true,
    },
    seller: {
      companyName: { type: String, trim: true, default: '' },
      gstNumber: { type: String, trim: true, default: '' },
      panNumber: { type: String, trim: true, default: '' },
      email: { type: String, trim: true, default: '' },
      phone: { type: String, trim: true, default: '' },
      address: { type: String, trim: true, default: '' },
    },
    customer: {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
      },
      name: {
        type: String,
        required: [true, 'Customer name is required'],
        trim: true,
      },
      phone: { type: String, trim: true, default: '' },
      email: { type: String, trim: true, default: '' },
      gstNumber: { type: String, trim: true, default: '' },
      billingAddress: { type: String, trim: true, default: '' },
      shippingAddress: { type: String, trim: true, default: '' },
    },
    bankDetails: {
      accountHolderName: { type: String, trim: true, default: '' },
      bankName: { type: String, trim: true, default: '' },
      accountNumber: { type: String, trim: true, default: '' },
      ifscCode: { type: String, trim: true, default: '' },
      branchName: { type: String, trim: true, default: '' },
    },
    items: {
      type: [invoiceItemSchema],
      validate: [
        (val) => Array.isArray(val) && val.length > 0,
        'Invoice must contain at least one product item',
      ],
    },
    pricing: {
      goldTaxableSubtotal: { type: Number, min: 0, default: 0 },
      silverMrpSubtotal: { type: Number, min: 0, default: 0 },
      diamondSubtotal: { type: Number, min: 0, default: 0 },
      subtotal: { type: Number, min: 0, default: 0 },
      discount: { type: Number, min: 0, default: 0 },
      shipping: { type: Number, min: 0, default: 0 },
      gstTotal: { type: Number, min: 0, default: 0 },
      grandTotal: { type: Number, min: 0, default: 0 },
    },
    payment: {
      method: {
        type: String,
        enum: ['cash', 'bank_transfer', 'upi', 'card', 'online', 'cod', 'other'],
        default: 'bank_transfer',
      },
      status: {
        type: String,
        enum: ['unpaid', 'partially_paid', 'paid'],
        default: 'unpaid',
      },
      paidAmount: { type: Number, min: 0, default: 0 },
      reference: { type: String, trim: true, default: '' },
    },
    termsAndConditions: {
      type: String,
      trim: true,
      default: '',
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    versionKey: false,
    collection: 'invoices',
  }
);

function getFinancialYearSegment(dateInput = new Date()) {
  const d = new Date(dateInput);
  const month = d.getMonth(); // 0 = Jan, 3 = Apr
  const year = d.getFullYear();
  const startYear = month >= 3 ? year : year - 1;
  const endYearShort = String(startYear + 1).slice(-2);
  return `${startYear}-${endYearShort}`;
}

/**
 * Generates sequential custom invoice number: INV/2026-27/0001
 */
invoiceSchema.statics.generateInvoiceNumber = async function (invoiceDate = new Date()) {
  const fy = getFinancialYearSegment(invoiceDate);
  const counterKey = `custom_invoice_${fy}`;
  const counters = this.db.collection('counters');

  let res = await counters.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { returnDocument: 'after' }
  );

  let nextSeq = res?.seq;
  if (!nextSeq) {
    const pattern = new RegExp(`^INV/${fy}/(\\d+)$`, 'i');
    const lastInvoice = await this.findOne({ invoiceNumber: { $regex: pattern } })
      .sort({ _id: -1 })
      .select('invoiceNumber')
      .lean();
    const match = lastInvoice?.invoiceNumber?.match(pattern);
    const seedSeq = match ? parseInt(match[1], 10) : 0;

    await counters.updateOne(
      { _id: counterKey },
      { $setOnInsert: { seq: seedSeq } },
      { upsert: true }
    );

    res = await counters.findOneAndUpdate(
      { _id: counterKey },
      { $inc: { seq: 1 } },
      { returnDocument: 'after' }
    );
    nextSeq = res.seq;
  }

  return `INV/${fy}/${String(nextSeq).padStart(4, '0')}`;
};

invoiceSchema.statics.peekNextInvoiceNumber = async function (invoiceDate = new Date()) {
  const fy = getFinancialYearSegment(invoiceDate);
  const counterKey = `custom_invoice_${fy}`;
  const counters = this.db.collection('counters');
  const existing = await counters.findOne({ _id: counterKey });
  let nextSeq = Number(existing?.seq || 0) + 1;

  if (!existing) {
    const pattern = new RegExp(`^INV/${fy}/(\\d+)$`, 'i');
    const lastInvoice = await this.findOne({ invoiceNumber: { $regex: pattern } })
      .sort({ _id: -1 })
      .select('invoiceNumber')
      .lean();
    const match = lastInvoice?.invoiceNumber?.match(pattern);
    nextSeq = (match ? parseInt(match[1], 10) : 0) + 1;
  }

  return `INV/${fy}/${String(nextSeq).padStart(4, '0')}`;
};

invoiceSchema.pre('validate', async function (next) {
  if (!this.invoiceNumber) {
    try {
      this.invoiceNumber = await this.constructor.generateInvoiceNumber(this.invoiceDate || new Date());
    } catch (err) {
      return next(err);
    }
  }
  next();
});

invoiceSchema.index({ 'meta.deletedAt': 1, invoiceDate: -1 });
invoiceSchema.index({ 'meta.deletedAt': 1, status: 1, 'meta.createdAt': -1 });
invoiceSchema.index({ 'customer.name': 1 });
invoiceSchema.index({ 'customer.phone': 1 });

module.exports = mongoose.model('Invoice', invoiceSchema, 'invoices');
