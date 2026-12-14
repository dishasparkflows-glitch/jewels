const mongoose = require('mongoose');
const metaPlugin = require('../../utils/metaPlugin');

const basicInfoSchema = new mongoose.Schema({
  title: { type: String, trim: true },
  sku: { type: String, trim: true },
  slug: { type: String, trim: true },
  description: { type: String },
  remark: { type: String, trim: true },
  gender: {
    type: [{
      type: String,
      enum: ['Male', 'Female', 'Unisex', 'Kids'],
    }],
    default: undefined,
  },
}, { _id: false });

const pricingSchema = new mongoose.Schema({
  baseCarat: { type: Number, min: 0, default: 1 },
  rate: { type: Number, min: 0, default: 0 },
  gstPercentage: { type: Number, min: 0, default: 3 },
  mrp: { type: Number, default: 0 },
  salePrice: { type: Number, default: 0 },
  costPrice: { type: Number, default: 0 },
  ornatePrice: { type: Number, default: 0 },
  markupPercentage: { type: Number, default: 0 },
  mrpMarkupPercentage: { type: Number, default: 0 },
  calculatedPrice: { type: Number, default: 0 },
  baseLabourCharge: { type: Number, default: 0 },
  certificateCharge: { type: Number, default: 0 },
  otherAmountPercentage: { type: Number, default: 0 },
}, { _id: false });

const specificationsSchema = new mongoose.Schema({
  metalWeight: { type: Number },
}, { _id: false });

const ornateSchema = new mongoose.Schema({
  tagNo: { type: String },
  barcode: { type: String },
  itemCode: { type: String },
  customGroupName: { type: String },
  companyCode: { type: String },
  carat: { type: String },
  groupName: { type: String },
  metalName: { type: String },
  remark: { type: String },
  ornateImages: {
    type: [{
      url: String,
      key: String,
      mediaType: { type: String, default: 'image' },
    }],
    default: undefined,
  },
  goldAmt: { type: Number },
  labourAmt: { type: Number },
  diamondAmt: { type: Number },
  stockQty: { type: Number },
}, { _id: false });

const variantSchema = new mongoose.Schema({
  metalColorId: { type: mongoose.Schema.Types.ObjectId, ref: 'MetalColor' },
  combination: String,
  sku: String,
  price: Number,
  stock: Number,
  metalPurityId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'MetalPurity',
  },
  diamondTypeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DiamondType',
  },
  diamondShapeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DiamondShape',
  },
  metalWeight: { type: Number, default: 0 },
  labourCharge: { type: Number, default: 0 },
  isCalculated: { type: Boolean, default: false },
  sideDiamondCost: Number,
  sideDiamondWeight: Number,
  centerDiamondCost: Number,
  centerDiamondWeight: Number,
  centerDiamondRate: Number,
  colorStoneCost: Number,
  colorStoneWeight: Number,
  colorStoneRate: { type: Number, default: 3000 },
  sideColorStoneCost: Number,
  sideColorStoneWeight: Number,
  sideColorStoneRate: { type: Number, default: 3000 },
  metalCost: Number,
  metalRate: Number,
  diamondCost: Number,
  computedMakingCharge: Number,
  computedGst: Number,
  diamondClarityId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DiamondClarity',
  },
  diamondColorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'DiamondColor',
  },
  sizeFrom: Number,
  sizeTo: Number,
  caratWeight: { type: Number, default: 0 },
  otherAmount: { type: Number, default: 0 },
}, { _id: true });

const seoSchema = new mongoose.Schema({
  metaTitle: { type: String, trim: true },
  metaDescription: { type: String, trim: true },
  keywords: { type: String, trim: true },
}, { _id: false });

const productSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    // â”€â”€ Structured Product Blocks â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    basicInfo: {
      type: basicInfoSchema,
      default: undefined,
    },
    pricing: {
      type: pricingSchema,
      default: undefined,
    },
    specifications: {
      type: specificationsSchema,
      default: undefined,
    },
    ornate: {
      type: ornateSchema,
      default: undefined,
    },
    categoryIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Category',
      }],
      default: undefined,
    },
    menuItemIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MenuItem',
      }],
      default: undefined,
    },
    promoBannerIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
      }],
      default: undefined,
    },
    sizeIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Size',
      }],
      default: undefined,
    },
    metalColorIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MetalColor',
      }],
      default: undefined,
    },
    metalPurityIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'MetalPurity',
      }],
      default: undefined,
    },
    gemstoneTypeIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'GemstoneType',
      }],
      default: undefined,
    },
    gemstoneShapeIds: {
      type: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'GemstoneShape',
      }],
      default: undefined,
    },

    // â”€â”€ Media & Color Images â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    productType: {
      type: String,
      enum: ['gold', 'silver', 'diamond'],
      default: 'gold',
      index: true,
    },
    isOrnate: {
      type: Boolean,
      default: false,
      index: true,
    },
    // â”€â”€ Loose Diamond Fields (when productType === 'diamond') â”€
    price: {
      type: Number,
      min: [0, 'Price cannot be negative'],
      default: undefined,
    },
    rate: {
      type: Number,
      min: [0, 'Rate cannot be negative'],
      default: undefined,
    },
    carat: {
      type: Number,
      min: [0, 'Carat cannot be negative'],
      index: true,
      default: undefined,
    },
    colorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondColor',
      index: true,
      default: undefined,
    },
    clarityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondClarity',
      index: true,
      default: undefined,
    },
    shapeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondShape',
      index: true,
      default: undefined,
    },
    typeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DiamondType',
      index: true,
      default: undefined,
    },
    image: {
      url: String,
      key: String,
    },
    images: {
      type: [{
        url: String,
        key: String,
        mediaType: { type: String, default: 'image' },
      }],
      default: undefined,
    },
    colorImages: {
      type: [{
        status: {
          type: String,
          enum: ['active', 'inactive'],
          default: 'active',
          required: true,
        },
        metalColorId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'MetalColor',
          required: false,
          default: null,
        },
        images: [{
          url: String,
          key: String,
          mediaType: { type: String, default: 'image' },
        }],
        variantIcon: {
          url: String,
          key: String,
        },
        vto: {
          _id: false,
          vtoImage: {
            url: String,
            key: String,
          },
          vtoCategory: {
            type: String,
            enum: ['hand', 'neck', 'ear', 'wrist', 'none'],
            default: 'none',
          },
          vtoConfig: {
            top: { type: Number, default: 50 },
            left: { type: Number, default: 50 },
            scale: { type: Number, default: 100 },
            clipBottom: { type: Number, default: 0 },
            rotation: { type: Number, default: 0 },
          },
        },
      }],
      default: undefined,
    },

    // â”€â”€ Stone Configurations â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    stoneConfigType: {
      type: String,
      enum: ['centerDiamond', 'colorStone'],
      default: 'centerDiamond',
    },
    colorStoneRows: {
      type: [{
        diamondTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondType' },
        diamondType: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondType' },
        diamondShapeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondShape' },
        diamondShape: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondShape' },
        caratWeight: Number,
        pricePerCarat: { type: Number, default: 3000 },
      }],
      default: undefined,
    },
    centerDiamondRows: {
      type: [{
        diamondTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondType' },
        diamondShapeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondShape' },
        diamondColorId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondColor' },
        diamondClarityId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondClarity' },
        caratWeight: Number,
        pricePerCarat: Number,
        rateSource: { type: String, enum: ['master', 'manual'], default: 'master' },
      }],
      default: undefined,
    },
    sideStoneConfigType: {
      type: String,
      enum: ['sideDiamond', 'sideColorStone', 'both', 'none'],
      default: 'sideDiamond',
    },
    sideColorStoneRows: {
      type: [{
        diamondTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondType' },
        diamondType: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondType' },
        diamondShapeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondShape' },
        diamondShape: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondShape' },
        pieces: Number,
        caratWeight: Number,
        pricePerCarat: { type: Number, default: 3000 },
      }],
      default: undefined,
    },
    sideDiamondRows: {
      type: [{
        diamondTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondType' },
        diamondShapeId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondShape' },
        diamondColorId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondColor' },
        diamondClarityId: { type: mongoose.Schema.Types.ObjectId, ref: 'DiamondClarity' },
        sizeFrom: Number,
        sizeTo: Number,
        pieces: Number,
        caratWeight: Number,
        priceINR: Number,
        rateSource: { type: String, enum: ['master', 'manual'], default: 'master' },
      }],
      default: undefined,
    },

    // â”€â”€ Product Variants â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    variants: {
      type: [variantSchema],
      default: undefined,
    },

    // â”€â”€ Status & Metadata â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    stockStatus: {
      type: String,
    },
    status: {
      type: String,
      enum: ['draft', 'approved'],
      default: 'draft',
      index: true,
    },  
    visibility: {
      web: { type: Boolean, default: true, index: true },
      app: { type: Boolean, default: true, index: true },
    },
    seo: {
      type: seoSchema,
      default: undefined,
    },
    productSpecifications: {
      type: [{
        key: String,
        value: String,
      }],
      default: undefined,
    },
    descriptionSections: {
      type: [{
        header: { type: String, trim: true },
        description: { type: String, trim: true },
      }],
      default: undefined,
    },

    // â”€â”€ Social Proof & Urgency (Demo Metrics) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    demoMetrics: {
      soldCount: {
        type: Number,
        default: 0,
        min: 0,
      },
      reviewCount: {
        type: Number,
        default: 0,
        min: 0,
      },
      rating: {
        type: Number,
        default: 5,
        min: 0,
      },
    },
  },
  {
    versionKey: false,
  }
);

// Indexes for high performance querying
productSchema.index({ status: 1, isOrnate: 1 });
productSchema.index({ productType: 1, status: 1 });
productSchema.index({ productType: 1, carat: 1, 'pricing.salePrice': 1 });
productSchema.index({ 'meta.deletedAt': 1, productType: 1, typeId: 1, shapeId: 1 });
productSchema.index({ categoryIds: 1, status: 1 });
productSchema.index({ 'pricing.salePrice': 1 });
productSchema.index({ 'meta.createdAt': -1 });
productSchema.index({ 'meta.deletedAt': 1, status: 1, 'visibility.web': 1, 'pricing.salePrice': 1 });
productSchema.index({ 'meta.deletedAt': 1, status: 1, categoryIds: 1 });
productSchema.index({ 'meta.deletedAt': 1, status: 1, 'basicInfo.sku': 1 });
productSchema.index({ 'basicInfo.slug': 1 });
productSchema.index({ 'basicInfo.sku': 1 });
productSchema.index({ 'ornate.tagNo': 1 });
productSchema.index({ 'meta.deletedAt': 1, 'variants.diamondTypeId': 1 });
productSchema.pre('save', function (next) {
  const isOrnate = Boolean(this.isOrnate);
  const tagNo = this.ornate?.tagNo;
  if (isOrnate && tagNo) {
    if (!this.basicInfo) this.basicInfo = {};
    this.basicInfo.sku = tagNo;
  }
  if (isOrnate && this.productType !== 'silver') {
    this.productType = 'silver';
  }
  if (this.productType === 'diamond') {
    const resolvedPrice =
      this.price !== undefined && this.price !== null
        ? Number(this.price)
        : Number(this.pricing?.salePrice ?? this.pricing?.mrp ?? 0);
    const resolvedRate =
      this.rate !== undefined && this.rate !== null
        ? Number(this.rate)
        : Number(this.pricing?.rate ?? 0);
    const resolvedCarat =
      this.carat !== undefined && this.carat !== null
        ? Number(this.carat)
        : Number(this.pricing?.baseCarat ?? 0);

    if (!this.pricing) this.pricing = {};
    if (!this.pricing.salePrice && resolvedPrice >= 0) this.pricing.salePrice = resolvedPrice;
    if (!this.pricing.mrp && resolvedPrice >= 0) this.pricing.mrp = resolvedPrice;
    if (!this.pricing.calculatedPrice && resolvedPrice >= 0) this.pricing.calculatedPrice = resolvedPrice;
    if (this.price === undefined || this.price === null) this.price = this.pricing.salePrice;
    if (this.rate === undefined || this.rate === null) this.rate = resolvedRate;
    if (!this.pricing.rate && resolvedRate >= 0) this.pricing.rate = resolvedRate;
    if (resolvedCarat > 0 && !this.pricing.baseCarat) this.pricing.baseCarat = resolvedCarat;
  }
  const activeTitle = this.basicInfo?.title;
  if (this.basicInfo && activeTitle) {
    if (isOrnate) {
      const barcode = this.ornate?.barcode;
      const slugBase = barcode ? `${activeTitle}-${barcode}` : (this.basicInfo.sku ? `${activeTitle}-${this.basicInfo.sku}` : activeTitle);
      this.basicInfo.slug = slugBase
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    } else if (!this.basicInfo.slug) {
      this.basicInfo.slug = activeTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    }
  }
  if (Array.isArray(this.colorImages)) {
    this.colorImages.forEach((ci) => {
      if (!ci.metalColorId || !mongoose.isValidObjectId(ci.metalColorId)) {
        ci.metalColorId = null;
      }
    });
  }
  if (Array.isArray(this.variants)) {
    this.variants.forEach((v) => {
      if (v.meta !== undefined) {
        v.meta = undefined;
        if (v._doc) {
          delete v._doc.meta;
        }
      }
    });
  }
  next();
});

productSchema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function (next) {
  const update = this.getUpdate();
  if (update) {
    if (Array.isArray(update.variants)) {
      update.variants.forEach((v) => {
        if (v && typeof v === 'object') delete v.meta;
      });
    }
    if (update.$set && Array.isArray(update.$set.variants)) {
      update.$set.variants.forEach((v) => {
        if (v && typeof v === 'object') delete v.meta;
      });
    }
  }
  next();
});



productSchema.plugin(metaPlugin);

module.exports = mongoose.model('Product', productSchema);
