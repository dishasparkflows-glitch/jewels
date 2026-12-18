const mongoose = require('mongoose');

const footerLinkSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      required: true,
    },
    path: {
      type: String,
      trim: true,
      required: true,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
    },
  },
  { _id: false }
);

const themeColorFields = {
  topBarBgColor: {
    type: String,
    trim: true,
    default: '#201e1b',
  },
  topBarTextColor: {
    type: String,
    trim: true,
    default: '#ffffff',
  },
  headerBgColor: {
    type: String,
    trim: true,
    default: '#201e1b',
  },
  headerTextColor: {
    type: String,
    trim: true,
    default: '#ffffff',
  },
  navBgColor: {
    type: String,
    trim: true,
    default: '#201e1b',
  },
  navTextColor: {
    type: String,
    trim: true,
    default: '#d6d3d1',
  },
  megaMenuBgColor: {
    type: String,
    trim: true,
    default: '#1c1a19',
  },
  megaMenuTextColor: {
    type: String,
    trim: true,
    default: '#e7e5e4',
  },
  couponBgColor: {
    type: String,
    trim: true,
    default: '#201e1b',
  },
  couponTextColor: {
    type: String,
    trim: true,
    default: '#ffffff',
  },
  footerBgColor: {
    type: String,
    trim: true,
    default: '#0f0d0b',
  },
  footerTextColor: {
    type: String,
    trim: true,
    default: '#c8b89e',
  },
  homeBgColor: {
    type: String,
    trim: true,
    default: '#fbf9f5',
  },
  homeTextColor: {
    type: String,
    trim: true,
    default: '#29251f',
  },
  primaryAccentBgColor: {
    type: String,
    trim: true,
    default: '#8b6f4e',
  },
  primaryAccentTextColor: {
    type: String,
    trim: true,
    default: '#ffffff',
  },
  sectionBgColor: {
    type: String,
    trim: true,
    default: '#f4efe6',
  },
  sectionTextColor: {
    type: String,
    trim: true,
    default: '#29251f',
  },
};

const frontendConfigSchema = new mongoose.Schema(
  {
    frontendId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Frontend',
      default: null,
    },
    ...themeColorFields,
  },
  { _id: false }
);

const settingSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true,
    },
    // Business & Identity
    businessDetails: {
      companyName: {      
        type: String,
        trim: true,
      },
      emailAddress: {
        type: String,
        trim: true,
      },
      mobileNumber: {
        type: String,
        trim: true,
      },
      storeAddress: {
        type: String,
        trim: true,
      },
      gstCode: {
        type: String,
        trim: true,
      },
      panCode: {
        type: String,
        trim: true,
      },
      playStoreUrl: {
        type: String,
        trim: true,
        default: '',
      },
      appStoreUrl: {
        type: String,
        trim: true,
        default: '',
      },
      googleReviewUrl: {
        type: String,
        trim: true,
        default: '',
      },
      trustpilotReviewUrl: {
        type: String,
        trim: true,
        default: '',
      },
      manufacturer: {
        type: String,
        trim: true,
        default: '',
      },
      countryOfOrigin: {
        type: String,
        trim: true,
        default: '',
      },
      // Monetary Settlement
      bankName: {
        type: String,
        trim: true,
      },
      bankAccountNumber: {
        type: String,
        trim: true,
      },
      ifscCode: {
        type: String,
        trim: true,
      },
    },
    logoImage: {
      url: { type: String, default: '' },
      key: { type: String, default: '' },
    },
    mobileLogoImage: {
      url: { type: String, default: '' },
      key: { type: String, default: '' },
    },
    certificateImage: {
      url: { type: String, default: '' },
      key: { type: String, default: '' },
    },
    loginModalImage: {
      url: { type: String, default: '' },
      key: { type: String, default: '' },
    },

    // trust badges
    trustBadges: [{
      title: { type: String, trim: true, default: '' },
      image: {
        url: { type: String, trim: true, default: '' },
        key: { type: String, trim: true, default: '' },
      },
      order: { type: Number, default: 0 },
    }],

    // media compression
    mediaCompression: {
      enabled: { type: Boolean, default: true },
      quality: { type: Number, min: 0, max: 100, default: 82 },
      format: { type: String, default: 'image/webp' },
    },

    // Third-Party Provider Configuration
    thirdPartyConfig: {
      _id: false,
      paymentProvider: {
        type: String,
        enum: ['razorpay', 'ccavenue', 'cashfree', 'phonepe'],
        default: 'razorpay',
        trim: true,
      },
      logisticsProvider: {
        type: String,
        enum: ['shiprocket', 'delhivery', 'bluedart', 'dtdc', 'manual'],
        default: 'shiprocket',
        trim: true,
      },
      smsProvider: {
        type: String,
        enum: ['netsms', 'twilio'],
        default: 'netsms',
        trim: true,
      },
    },

    // Active Storefront Frontend Reference
    frontendId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Frontend',
      default: null,
    },

    // Storefront Theme
    themeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Theme',
      default: null,
    },

    // Active frontend theme configuration & colors
    themeColors: {
      frontendId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Frontend',
        default: null,
      },
      ...themeColorFields,
    },

    // Per-frontend saved color configurations keyed by frontendId
    frontendConfigs: {
      type: [frontendConfigSchema],
      default: [],
    },

    // Social Proof & Urgency
    socialProof: {
      showSoldCounter: { type: Boolean, default: true },
      soldTimeHours: { type: Number, default: 3, min: 1, max: 72 },
      defaultSoldCount: { type: Number, default: 24 },
      showReviews: { type: Boolean, default: true },
      defaultReviewCount: { type: Number, default: 13 },
      defaultRating: { type: Number, default: 5, min: 1, max: 5 },
      trustedClientsCount: { type: String, trim: true, default: '' },
      liveWatchCount: { type: Boolean, default: true },
    },

    // Social Media Links
    socialMedia: {
      instagram: { type: String, default: '', trim: true },
      facebook: { type: String, default: '', trim: true },
      youtube: { type: String, default: '', trim: true },
      pinterest: { type: String, default: '', trim: true },
      twitter: { type: String, default: '', trim: true },
      linkedin: { type: String, default: '', trim: true },
      whatsapp: { type: String, default: '', trim: true },
    },

    // Top Announcement Bar Settings
    topAnnouncement: {
      _id: false,
      isEnabled: {
        type: Boolean,
        default: true,
      },
      autoplayInterval: {
        type: Number,
        default: 4000,
      },
      displayDirection: {
        type: String,
        enum: ['horizontal', 'vertical'],
        default: 'horizontal',
      },
    },

    // Feature & Storefront Visibility Flags
    featureFlags: {
      _id: false,
      showCurrency: {
        type: Boolean,
        default: true,
      },
      showStoreLocator: {
        type: Boolean,
        default: true,
      },
      enableRegistrationOtp: {
        type: Boolean,
        default: true,
      },
      enableOrderOtp: {
        type: Boolean,
        default: true,
      },
      showFeaturedIn: {
        type: Boolean,
        default: true,
      },
      showHappyClients: {
        type: Boolean,
        default: true,
      },
    },

    // Dynamic Footer Links Configuration
    footerLinks: {
      _id: false,
      brand: {
        type: [footerLinkSchema],
        default: [],
      },
      support: {
        type: [footerLinkSchema],
        default: [],
      },
      policies: {
        type: [footerLinkSchema],
        default: [],
      },
    },

    // Footer Section Titles & Visibility Configuration
    footerConfig: {
      _id: false,
      brandTitle: {
        type: String,
        trim: true,
        default: 'Explore',
      },
      supportTitle: {
        type: String,
        trim: true,
        default: 'Customer Care',
      },
      categoriesTitle: {
        type: String,
        trim: true,
        default: 'Categories',
      },
      policiesTitle: {
        type: String,
        trim: true,
        default: 'Our Policies',
      },
      tagline: {
        type: String,
        trim: true,
        default: 'Fine lab-grown & natural diamond jewellery crafted with ethical precision.',
      },
      showCategories: {
        type: Boolean,
        default: true,
      },
      showContactInfo: {
        type: Boolean,
        default: true,
      },
      showSocialLinks: {
        type: Boolean,
        default: true,
      },
      showNewsletter: {
        type: Boolean,
        default: true,
      },
      showAppLinks: {
        type: Boolean,
        default: true,
      },
      showPaymentBadges: {
        type: Boolean,
        default: true,
      },
      copyrightText: {
        type: String,
        trim: true,
        default: '',
      },
    },

    // Homepage Brand Vision / Intro Section ("Your Vision. Our Craftsmanship")
    brandVision: {
      type: {
        _id: false,
        isEnabled: {
          type: Boolean,
          default: true,
        },
        showOnAllTemplates: {
          type: Boolean,
          default: false,
        },
        title: {
          type: String,
          default: 'Your Vision. Our Craftsmanship',
        },
        description: {
          type: String,
          default:
            'At Jewels, We Offer Beautifully Crafted Fine Jewelry That Blends Timeless Elegance With Modern Sophistication. Each Piece Is Designed With Care To Mark Life\u2019s Special Occasions And Become Part Of Your Story.',
        },
        titleStyle: {
          _id: false,
          fontFamily: { type: String, trim: true, default: 'Adelia' },
          fontSize: { type: Number, min: 12, max: 72, default: 28 },
          fontWeight: { type: String, enum: ['300', '400', '500', '600', '700'], default: '400' },
          fontStyle: { type: String, enum: ['normal', 'italic'], default: 'normal' },
          textAlign: { type: String, enum: ['left', 'center', 'right'], default: 'center' },
          textTransform: { type: String, enum: ['none', 'uppercase', 'lowercase', 'capitalize'], default: 'none' },
          color: { type: String, trim: true, default: '#1a1a1a' },
          letterSpacing: { type: Number, min: -2, max: 12, default: 0.5 },
          lineHeight: { type: Number, min: 0.9, max: 2.5, default: 1.3 },
        },
        descriptionStyle: {
          _id: false,
          fontFamily: { type: String, trim: true, default: 'inherit' },
          fontSize: { type: Number, min: 10, max: 36, default: 16 },
          fontWeight: { type: String, enum: ['300', '400', '500', '600', '700'], default: '400' },
          fontStyle: { type: String, enum: ['normal', 'italic'], default: 'normal' },
          textAlign: { type: String, enum: ['left', 'center', 'right', 'justify'], default: 'center' },
          textTransform: { type: String, enum: ['none', 'uppercase', 'lowercase', 'capitalize'], default: 'none' },
          color: { type: String, trim: true, default: '#6D6D6D' },
          letterSpacing: { type: Number, min: -2, max: 10, default: 0.3 },
          lineHeight: { type: Number, min: 1.0, max: 2.8, default: 1.7 },
        },
      },
      default: undefined,
    },

    // Newsletter Welcome Coupon Configuration
    newsletter: {
      _id: false,
      enableWelcomeCoupon: {
        type: Boolean,
        default: false,
      },
      welcomeCouponCode: {
        type: String,
        trim: true,
        uppercase: true,
        default: '',
      },
    },

    // Storefront Seasonal / Festive Particle Effects (Snow, Sparkles, Petals, Custom)
    seasonalEffect: {
      _id: false,
      enabled: {
        type: Boolean,
        default: false,
      },
      type: {
        type: String,
        trim: true,
        lowercase: true,
        default: 'snow',
      },
      shape: {
        type: String,
        trim: true,
        lowercase: true,
        default: '',
      },
      presetId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'SeasonalEffect',
        default: null,
      },
      customSymbol: {
        type: String,
        trim: true,
        maxlength: 16,
        default: 'â„',
      },
      customImageUrl: {
        type: String,
        trim: true,
        default: '',
      },
      intensity: {
        type: String,
        enum: ['low', 'medium', 'high'],
        default: 'medium',
      },
      speed: {
        type: String,
        enum: ['slow', 'normal', 'fast'],
        default: 'normal',
      },
      color: {
        type: String,
        trim: true,
        default: '#8b77f2',
      },
      scope: {
        type: String,
        enum: ['home', 'all'],
        default: 'home',
      },
    },

    // Encrypted Per-Tenant Credentials (Cloudflare R2 & Payment Gateways)
    integrations: {
      _id: false,
      cloudflareR2: {
        _id: false,
        accountId: { type: String, trim: true, default: '' },
        accessKeyId: { type: String, trim: true, default: '' },
        secretAccessKey: { type: String, trim: true, default: '' },
        bucketName: { type: String, trim: true, default: '' },
        endpoint: { type: String, trim: true, default: '' },
        publicDomain: { type: String, trim: true, default: '' },
      },
      payment: {
        _id: false,
        razorpay: {
          _id: false,
          keyId: { type: String, trim: true, default: '' },
          keySecret: { type: String, trim: true, default: '' },
          webhookSecret: { type: String, trim: true, default: '' },
        },
        ccavenue: {
          _id: false,
          merchantId: { type: String, trim: true, default: '' },
          accessCode: { type: String, trim: true, default: '' },
          workingKey: { type: String, trim: true, default: '' },
          environment: { type: String, trim: true, default: '' },
          url: { type: String, trim: true, default: '' },
        },
      },
      googleOAuth: {
        _id: false,
        clientId: { type: String, trim: true, default: '' },
        clientSecret: { type: String, trim: true, default: '' },
        callbackUrl: { type: String, trim: true, default: '' },
      },
      smtp: {
        _id: false,
        host: { type: String, trim: true, default: '' },
        port: { type: String, trim: true, default: '' },
        user: { type: String, trim: true, default: '' },
        pass: { type: String, trim: true, default: '' },
        storeName: { type: String, trim: true, default: '' },
        from: { type: String, trim: true, default: '' },
      },
      ornate: {
        _id: false,
        baseUrl: { type: String, trim: true, default: '' },
        username: { type: String, trim: true, default: '' },
        password: { type: String, trim: true, default: '' },
        ftpHost: { type: String, trim: true, default: '' },
        ftpUser: { type: String, trim: true, default: '' },
        ftpPassword: { type: String, trim: true, default: '' },
        ftpPort: { type: String, trim: true, default: '' },
        timeout: { type: String, trim: true, default: '' },
        syncEnabled: { type: String, trim: true, default: '' },
        syncCron: { type: String, trim: true, default: '' },
      },
      ga4: {
        _id: false,
        propertyId: { type: String, trim: true, default: '' },
        serviceAccountKey: { type: String, trim: true, default: '' },
      },
      ipinfo: {
        _id: false,
        token: { type: String, trim: true, default: '' },
      },
      redis: {
        _id: false,
        url: { type: String, trim: true, default: '' },
      },
      whatsapp: {
        _id: false,
        apiUrl: { type: String, trim: true, default: '' },
        apiKey: { type: String, trim: true, default: '' },
        token: { type: String, trim: true, default: '' },
        instanceId: { type: String, trim: true, default: '' },
        phoneNumber: { type: String, trim: true, default: '' },
        phoneNumberId: { type: String, trim: true, default: '' },
        wabaId: { type: String, trim: true, default: '' },
      },
      shiprocket: {
        _id: false,
        email: { type: String, trim: true, default: '' },
        password: { type: String, trim: true, default: '' },
        pickupLocation: { type: String, trim: true, default: '' },
        pickupPincode: { type: String, trim: true, default: '' },
        mockMode: { type: String, trim: true, default: '' },
        webhookToken: { type: String, trim: true, default: '' },
      },
    },
  },
  {
    versionKey: false,
  }
);

module.exports = mongoose.model('Setting', settingSchema);
