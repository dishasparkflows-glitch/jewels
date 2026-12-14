const mongoose = require('mongoose');

const collectionLayoutConfigSchema = new mongoose.Schema(
  {
    gridStyle: {
      type: String,
      enum: [
        'grid_4',
        'grid_2x2',
        'grid_3',
        'bento',
        'bento_reverse',
        'hero_left',
        'hero_top',
        'center_spotlight',
        'staggered',
        'filmstrip',
        'stack',
      ],
      default: 'grid_4',
    },
    shape: {
      type: String,
      enum: [
        'rounded',
        'square',
        'circle',
        'oval',
        'arch',
        'pill',
        'leaf',
        'diamond',
        'pentagon',
        'hexagon',
        'octagon',
        'heart',
        'teardrop',
        'marquise',
        'cushion',
        'shield',
        'star',
        'scallop',
        'ticket',
        'ngon',
        'custom_corners',
        'custom_clip',
      ],
      default: 'rounded',
    },
    sides: { type: Number, min: 3, max: 16, default: 6 },
    rotation: { type: Number, min: 0, max: 360, default: 0 },
    cornerRadius: { type: Number, min: 0, max: 64, default: 20 },
    corners: {
      tl: { type: Number, min: 0, max: 50, default: 16 },
      tr: { type: Number, min: 0, max: 50, default: 16 },
      br: { type: Number, min: 0, max: 50, default: 16 },
      bl: { type: Number, min: 0, max: 50, default: 16 },
    },
    aspectRatio: {
      type: String,
      enum: ['1/1', '3/4', '4/3', '5/4', '16/10', '2/3'],
      default: '4/3',
    },
    labelStyle: {
      type: String,
      enum: ['gradient', 'pill', 'below', 'none'],
      default: 'gradient',
    },
    gap: {
      type: String,
      enum: ['compact', 'normal', 'airy'],
      default: 'normal',
    },
    frameStyle: {
      type: String,
      enum: ['clean', 'bordered', 'matted'],
      default: 'clean',
    },
    customClipPath: { type: String, trim: true, maxlength: 600, default: '' },
  },
  { _id: false }
);

const bannerSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    content: {
      _id: false,
      title: {
        type: String,
        trim: true,
      },
      description: {
        type: String,
        trim: true,
      },
    },
    type: {
      type: String,
      enum: [
        'herobanner',
        'collectionbanner',
        'categorybanner',
        'offerbanner',
        'customizebanner',
        'websitebanner',
        'mobileappbanner',
        'bookappointbanner',
        'showcasebanner',
      ],
      default: 'herobanner',
      required: [true, 'Please specify the banner type'],
    },
    display: {
      _id: false,
      categoryId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Category',
        required: false,
      },
      menuItemIds: {
        type: [{
          type: mongoose.Schema.Types.ObjectId,
          ref: 'MenuItem',
        }],
        default: undefined,
      },
      platform: {
        type: String,
        enum: ['web', 'mobile', 'common'],
        default: 'web',
        index: true,
      },
      order: {
        type: Number,
        default: 0,
      },
    },
    image: {
      _id: false,
      url: String,
      key: String,
      mediaType: {
        type: String,
        default: 'image',
      },
    },
    mobileImage: {
      _id: false,
      url: String,
      key: String,
      mediaType: {
        type: String,
        default: 'image',
      },
    },
    collectionLayout: {
      type: String,
      enum: [
        'bento_collage',
        'bento_collage_reverse',
        'curated_grid_2x2',
        'four_column_portrait',
        'editorial_split',
        'arch_showcase',
        'circle_medallions',
        'oval_cameo',
        'pill_capsules',
        'diamond_tiles',
        'octagon_facets',
        'hexagon_facets',
        'featured_left_strip',
        'featured_top_strip',
        'staggered_masonry',
        'polaroid_frames',
        'magazine_lookbook',
        'horizontal_filmstrip',
        'panoramic_stack',
        'leaf_petal',
        'heart_lockets',
        'teardrop_pear',
        'marquise_eyes',
        'cushion_squircles',
        'shield_crests',
        'starburst_gems',
        'scallop_florals',
        'ticket_notches',
        'pentagon_gems',
        'center_spotlight',
        'tiered_arch_trio',
        'diamond_mosaic',
        'signature_spotlight',
        'twin_split_hero',
        'coverflow_carousel',
        'custom',
      ],
      default: 'bento_collage',
    },
    collectionLayoutConfig: {
      type: collectionLayoutConfigSchema,
      default: undefined,
    },
    collectionImages: {
      type: [{
        _id: { type: mongoose.Schema.Types.ObjectId, default: () => new mongoose.Types.ObjectId() },
        categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
        title: { type: String, trim: true, default: '' },
        keywords: { type: String, trim: true, default: '' },
        url: { type: String, required: true },
        key: { type: String },
        order: { type: Number, default: 0 },
      }],
      default: undefined,
    },
    startDate: {
      type: Date,
    },
    endDate: {
      type: Date,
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
  }
);

bannerSchema.index({ type: 1, status: 1 });
bannerSchema.index({ 'display.categoryId': 1, status: 1 });
bannerSchema.index({ 'display.order': 1 });

module.exports = mongoose.model('Banner', bannerSchema);
