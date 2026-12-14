/**
 * ============================================================================
 * Schema Alignment & Cross-Database Migration Script
 * ============================================================================
 *
 * Purpose:
 * 1. Reads collections one by one from FROM_DB (read-only), maps every record to
 *    match the latest Mongoose schemas, and inserts/upserts into TO_DB.
 * 2. Automatically syncs `filters` (remapped to TO_DB category IDs/slugs),
 *    `settings`, `top_announcements`, and `modules` from MASTER_DB (read-only)
 *    into TO_DB.
 * Always strictly uses process.env.FROM_DB, TO_DB, and MASTER_DB (no fallbacks).
 *
 * Key Rules & Guarantees:
 * 1. Read-Only Sources: FROM_DB and MASTER_DB are NEVER modified or deleted.
 * 2. Media Safety: NEVER deletes any 3rd-party or Cloudflare R2 media assets.
 * 3. Audit Migration: Moves any top-level `createdAt`, `createdBy`, `updatedAt`,
 *    `updatedBy` fields into `meta` and REMOVES those top-level fields.
 * 4. Soft-Delete Handling: Skips `isDeleted: true` records from source DBs, and
 *    does NOT store `isDeleted` (`isDeleted: false`) in `TO_DB` (uses `meta.deletedAt`).
 * 5. Version Key Cleanup: Removes `__v` from every record.
 * 6. Mapped vs Extra Fields: Removes legacy fields once mapped into new schema
 *    blocks; preserves genuinely extra fields (except `featured` & `subType` on products).
 * 7. Product Slugs & Nested Mapping: Generates `basicInfo.slug` from `title`,
 *    sets `productType: "gold"`, `isOrnate: false`, maps `status` (`active`->`approved`,
 *    `inactive`->`draft`), converts `promoBannerIds` to `ObjectId[]`, maps `basicInfo`,
 *    `pricing`, `specifications`, `*Ids`, `variants`, stone rows, and `colorImages`.
 * 8. Master Sync: Syncs `filters` (with `categoryConfigs` mapped to TO_DB
 *    categories), `settings`, `top_announcements`, and `modules` from MASTER_DB
 *    into TO_DB automatically.
 *
 * Usage:
 *   node src/scripts/migrateSchemaToLatest.js --dry-run
 *   node src/scripts/migrateSchemaToLatest.js --execute
 *   node src/scripts/migrateSchemaToLatest.js --execute --collection=products
 *   node src/scripts/migrateSchemaToLatest.js --execute --collection=filters
 *   node src/scripts/migrateSchemaToLatest.js --execute --collection=settings
 *   node src/scripts/migrateSchemaToLatest.js --execute --collection=top_announcements
 *   node src/scripts/migrateSchemaToLatest.js --execute --collection=modules
 * ============================================================================
 */

const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { extractKey } = require('../utils/media');

// Models excluded from automatic metaPlugin (matching src/utils/metaPlugin.js)
const EXCLUDED_META_COLLECTIONS = new Set([
  'carts',
  'wishlists',
  'cod_sequences',
  'codsequences',
  'currencies',
  'integration_tokens',
  'integrationtokens',
  'whatsapp_messages',
  'whatsappmessages',
  'notifications',
  'addresses',
  'theme_media_mappings',
  'thememediamappings',
]);

const TOP_AUDIT_FIELDS = ['createdAt', 'createdBy', 'updatedAt', 'updatedBy'];

// Matches Product model slug normalization
function generateSlug(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function toObjectId(val) {
  if (!val) return null;
  if (val instanceof mongoose.Types.ObjectId) return val;
  return mongoose.isValidObjectId(val) ? new mongoose.Types.ObjectId(String(val)) : val;
}

// Normalizes { url, key } without deleting any media
function normalizeMediaObject(media) {
  if (!media) return { url: '', key: '' };
  if (typeof media === 'string') {
    return { url: media, key: extractKey(media) || '' };
  }
  const url = typeof media.url === 'string' ? media.url.trim() : '';
  const rawKey = typeof media.key === 'string' ? media.key.trim() : '';
  const rawPublicId = typeof media.public_id === 'string' ? media.public_id.trim() : '';
  const key = rawKey || rawPublicId || extractKey(url) || '';
  const res = { url, key };
  if (media.mediaType) res.mediaType = media.mediaType;
  if (media.title) res.title = media.title;
  return res;
}

// Moves top-level createdAt/By & updatedAt/By into meta and removes those top-level keys
function migrateAuditFieldsToMeta(doc, collectionName) {
  const hasTopAudit = TOP_AUDIT_FIELDS.some((k) => doc[k] !== undefined);
  const isExcluded = EXCLUDED_META_COLLECTIONS.has(String(collectionName).toLowerCase());

  if (!isExcluded || hasTopAudit || doc.meta) {
    const existingMeta = doc.meta && typeof doc.meta === 'object' ? { ...doc.meta } : {};
    const createdAt = existingMeta.createdAt || doc.createdAt || new Date();
    const updatedAt = existingMeta.updatedAt || doc.updatedAt || createdAt;
    const createdBy =
      existingMeta.createdBy !== undefined && existingMeta.createdBy !== null
        ? existingMeta.createdBy
        : doc.createdBy ?? null;
    const updatedBy =
      existingMeta.updatedBy !== undefined && existingMeta.updatedBy !== null
        ? existingMeta.updatedBy
        : doc.updatedBy ?? null;
    const isDeleted = Boolean(doc.isDeleted);
    const deletedAt =
      existingMeta.deletedAt !== undefined
        ? existingMeta.deletedAt
        : isDeleted
        ? doc.updatedAt || new Date()
        : null;
    const deletedBy =
      existingMeta.deletedBy !== undefined && existingMeta.deletedBy !== null
        ? existingMeta.deletedBy
        : doc.deletedBy ?? null;

    doc.meta = {
      ...existingMeta,
      createdBy,
      updatedBy,
      deletedBy,
      createdAt: new Date(createdAt),
      updatedAt: new Date(updatedAt),
      deletedAt: deletedAt ? new Date(deletedAt) : null,
    };
  }

  for (const field of TOP_AUDIT_FIELDS) {
    delete doc[field];
  }
  delete doc.isDeleted;
  delete doc.__v;
}

function mapStoneRowIds(row, includeColorAndClarity = false) {
  if (!row || typeof row !== 'object') return row;
  const r = { ...row };
  if (!r.diamondTypeId && r.diamondType) r.diamondTypeId = r.diamondType;
  if (!r.diamondShapeId && r.diamondShape) r.diamondShapeId = r.diamondShape;
  delete r.diamondType;
  delete r.diamondShape;
  if (includeColorAndClarity) {
    if (!r.diamondColorId && r.diamondColor) r.diamondColorId = r.diamondColor;
    if (!r.diamondClarityId && r.diamondClarity) r.diamondClarityId = r.diamondClarity;
    delete r.diamondColor;
    delete r.diamondClarity;
  }
  return r;
}

// Collection-specific schema transformers (operate on cloned document `doc`, preserving extra fields)
function mapBirthMonthsToGemstoneTypeIds(doc, ctx) {
  const existingGemIds = Array.isArray(doc.gemstoneTypeIds)
    ? doc.gemstoneTypeIds.map(toObjectId).filter((id) => id && mongoose.isValidObjectId(id))
    : [];
  const seenGemIds = new Set(existingGemIds.map((id) => String(id)));
  const resolvedGemIds = [...existingGemIds];

  const birthMonthList = Array.isArray(doc.birthMonth)
    ? doc.birthMonth
    : doc.birthMonth
    ? [doc.birthMonth]
    : [];

  if (birthMonthList.length > 0 && ctx?.stats) {
    ctx.stats.productsWithBirthMonth++;
  }

  let matchedFromBirthMonth = false;
  for (const rawVal of birthMonthList) {
    const monthStr = String(rawVal || '').trim();
    if (!monthStr) continue;

    const stoneName =
      ctx?.birthMonthToStoneName?.get(monthStr.toLowerCase()) ||
      ctx?.birthMonthToStoneName?.get(monthStr) ||
      '';
    const stoneKey = stoneName.trim().toLowerCase();
    const matchedGemId =
      (stoneKey &&
        (ctx?.stoneNameToGemstoneId?.get(stoneKey) ||
          ctx?.stoneNameToGemstoneId?.get(generateSlug(stoneName)))) ||
      null;

    if (matchedGemId) {
      const hex = String(matchedGemId);
      if (!seenGemIds.has(hex)) {
        seenGemIds.add(hex);
        resolvedGemIds.push(matchedGemId);
      }
      matchedFromBirthMonth = true;
    } else if (ctx?.stats) {
      const label = stoneName ? `${monthStr} -> ${stoneName}` : monthStr;
      ctx.stats.unmatchedBirthMonths.set(
        label,
        (ctx.stats.unmatchedBirthMonths.get(label) || 0) + 1
      );
    }
  }

  if (resolvedGemIds.length > 0) {
    doc.gemstoneTypeIds = resolvedGemIds;
    if (matchedFromBirthMonth && ctx?.stats) {
      ctx.stats.productsMappedGemstoneTypes++;
    }
  }
}

const transformers = {
  products: (doc, ctx) => {
    const currentBasic = doc.basicInfo || {};
    const title = currentBasic.title || doc.title || '';
    const sku = currentBasic.sku || doc.sku || '';
    const description =
      currentBasic.description !== undefined ? currentBasic.description : doc.description || '';
    const remark = currentBasic.remark !== undefined ? currentBasic.remark : doc.remark || '';

    // Always generate slug using title if missing, or normalize existing
    let baseSlug = currentBasic.slug || generateSlug(title);
    if (!baseSlug) {
      baseSlug = sku ? generateSlug(sku) : `product-${doc._id}`;
    }

    let slug = baseSlug;
    if (ctx && ctx.usedSlugs) {
      if (ctx.usedSlugs.has(slug)) {
        const suffix = sku ? generateSlug(sku) : String(doc._id).slice(-6);
        slug = `${baseSlug}-${suffix}`;
      }
      ctx.usedSlugs.add(slug);
    }

    let gender = currentBasic.gender;
    if (!gender && doc.gender) {
      gender = Array.isArray(doc.gender) ? doc.gender : [doc.gender];
    }

    doc.basicInfo = {
      title,
      sku,
      slug,
      description,
      remark,
      ...(gender ? { gender } : {}),
    };

    const currentPricing = doc.pricing || {};
    doc.pricing = {
      baseCarat: currentPricing.baseCarat ?? 1,
      gstPercentage: currentPricing.gstPercentage ?? doc.gstPercentage ?? 3,
      mrp: currentPricing.mrp ?? 0,
      salePrice: currentPricing.salePrice ?? doc.displayPrice ?? 0,
      costPrice: currentPricing.costPrice ?? 0,
      ornatePrice: currentPricing.ornatePrice ?? 0,
      markupPercentage: currentPricing.markupPercentage ?? 0,
      mrpMarkupPercentage: currentPricing.mrpMarkupPercentage ?? 0,
      calculatedPrice: currentPricing.calculatedPrice ?? 0,
      baseLabourCharge: currentPricing.baseLabourCharge ?? doc.baseLabourCharge ?? 0,
      certificateCharge: currentPricing.certificateCharge ?? doc.certificateCharge ?? 0,
      otherAmountPercentage: currentPricing.otherAmountPercentage ?? doc.otherAmountPercentage ?? 0,
    };

    const currentSpecs = doc.specifications || {};
    doc.specifications = {
      metalWeight: currentSpecs.metalWeight ?? doc.baseMetalWeight ?? 0,
    };

    if (!doc.categoryIds && doc.category) {
      doc.categoryIds = Array.isArray(doc.category) ? doc.category : [doc.category];
    }
    if (!doc.menuItemIds && doc.menuItem) {
      doc.menuItemIds = Array.isArray(doc.menuItem) ? doc.menuItem : [doc.menuItem];
    }
    if (!doc.sizeIds && doc.size) {
      doc.sizeIds = Array.isArray(doc.size) ? doc.size : [doc.size];
    }
    if (!doc.metalColorIds && doc.metalColors) {
      doc.metalColorIds = Array.isArray(doc.metalColors) ? doc.metalColors : [doc.metalColors];
    }

    mapBirthMonthsToGemstoneTypeIds(doc, ctx);

    // Convert promoBannerIds IDs from string to MongoDB ObjectId
    if (doc.promoBannerIds !== undefined) {
      const promoArr = Array.isArray(doc.promoBannerIds) ? doc.promoBannerIds : [doc.promoBannerIds];
      doc.promoBannerIds = promoArr
        .filter((id) => id && mongoose.isValidObjectId(id))
        .map((id) =>
          id instanceof mongoose.Types.ObjectId ? id : new mongoose.Types.ObjectId(String(id))
        );
    }

    // Always add top-level productType: "gold" & isOrnate: false on every product
    doc.productType = 'gold';
    doc.isOrnate = false;

    // Map legacy product status: active -> approved, inactive -> draft
    if (doc.status === 'active') {
      doc.status = 'approved';
    } else if (doc.status === 'inactive') {
      doc.status = 'draft';
    } else if (!['approved', 'draft'].includes(doc.status)) {
      doc.status = 'draft';
    }
    if (!doc.visibility) doc.visibility = { web: true, app: true };
    if (!doc.demoMetrics) doc.demoMetrics = { soldCount: 0, reviewCount: 0 };

    if (Array.isArray(doc.centerDiamondRows)) {
      doc.centerDiamondRows = doc.centerDiamondRows.map((r) => mapStoneRowIds(r, true));
    }
    if (Array.isArray(doc.sideDiamondRows)) {
      doc.sideDiamondRows = doc.sideDiamondRows.map((r) => mapStoneRowIds(r, true));
    }
    if (Array.isArray(doc.colorStoneRows)) {
      doc.colorStoneRows = doc.colorStoneRows.map((r) => mapStoneRowIds(r, false));
    }
    if (Array.isArray(doc.sideColorStoneRows)) {
      doc.sideColorStoneRows = doc.sideColorStoneRows.map((r) => mapStoneRowIds(r, false));
    }

    if (Array.isArray(doc.variants)) {
      doc.variants = doc.variants.map((v) => {
        const vObj = { ...v };
        delete vObj.meta;
        if (!vObj.metalPurityId && vObj.metalPurity) vObj.metalPurityId = vObj.metalPurity;
        if (!vObj.diamondTypeId && vObj.diamondType) vObj.diamondTypeId = vObj.diamondType;
        if (!vObj.diamondShapeId && vObj.diamondShape) vObj.diamondShapeId = vObj.diamondShape;
        if (!vObj.diamondClarityId && vObj.diamondClarity) vObj.diamondClarityId = vObj.diamondClarity;
        if (!vObj.diamondColorId && vObj.diamondColor) vObj.diamondColorId = vObj.diamondColor;
        delete vObj.metalPurity;
        delete vObj.diamondType;
        delete vObj.diamondShape;
        delete vObj.diamondClarity;
        delete vObj.diamondColor;
        return vObj;
      });
    }

    if (Array.isArray(doc.colorImages)) {
      doc.colorImages = doc.colorImages.map((ci) => {
        const ciObj = { ...ci };
        if (!ciObj.metalColorId && ciObj.metalColor) ciObj.metalColorId = ciObj.metalColor;
        delete ciObj.metalColor;
        if (!ciObj.status) ciObj.status = 'active';
        if (Array.isArray(ciObj.images)) {
          ciObj.images = ciObj.images.map((img) => {
            const norm = normalizeMediaObject(img);
            return {
              url: norm.url,
              key: norm.key,
              mediaType: norm.mediaType || 'image',
              ...(img._id ? { _id: img._id } : {}),
            };
          });
        }
        const rawVto = {
          ...(ciObj.vtoImage ? { vtoImage: ciObj.vtoImage } : {}),
          ...(ciObj.vtoCategory !== undefined ? { vtoCategory: ciObj.vtoCategory } : {}),
          ...(ciObj.vtoConfig !== undefined ? { vtoConfig: ciObj.vtoConfig } : {}),
          ...(ciObj.vto && typeof ciObj.vto === 'object' ? ciObj.vto : {}),
        };
        delete ciObj.vtoImage;
        delete ciObj.vtoCategory;
        delete ciObj.vtoConfig;
        if (rawVto.vtoImage) {
          const normVto = normalizeMediaObject(rawVto.vtoImage);
          rawVto.vtoImage = { url: normVto.url, key: normVto.key };
        }
        if (Object.keys(rawVto).length > 0) {
          ciObj.vto = rawVto;
        }
        if (ciObj.variantIcon) {
          const normIcon = normalizeMediaObject(ciObj.variantIcon);
          ciObj.variantIcon = { url: normIcon.url, key: normIcon.key };
        }
        return ciObj;
      });
    }

    // Remove top-level fields that have been moved into nested/new schema fields or explicitly skipped
    const mappedProductTopFields = [
      'title',
      'description',
      'sku',
      'remark',
      'gender',
      'gstPercentage',
      'baseMetalWeight',
      'baseLabourCharge',
      'certificateCharge',
      'otherAmountPercentage',
      'displayPrice',
      'category',
      'menuItem',
      'size',
      'metalColors',
      'birthMonth',
      'featured',
      'subType',
    ];
    for (const f of mappedProductTopFields) {
      delete doc[f];
    }
  },

  banners: (doc) => {
    doc.content = doc.content || { title: '', description: '' };
    const curDisplay = doc.display || {};
    const categoryId = toObjectId(
      curDisplay.categoryId !== undefined ? curDisplay.categoryId : doc.category || null
    );
    doc.type = doc.type || curDisplay.type || 'herobanner';
    doc.display = {
      categoryId,
      ...(Array.isArray(curDisplay.menuItemIds)
        ? { menuItemIds: curDisplay.menuItemIds.map(toObjectId) }
        : {}),
      platform: curDisplay.platform || 'web',
      order: curDisplay.order !== undefined ? curDisplay.order : Number(doc.position) || 0,
    };
    if (doc.image) {
      const norm = normalizeMediaObject(doc.image);
      doc.image = {
        url: norm.url,
        key: norm.key,
        mediaType: doc.mediaType || norm.mediaType || 'image',
      };
    }
    if (doc.mobileImage) {
      const normM = normalizeMediaObject(doc.mobileImage);
      doc.mobileImage = {
        url: normM.url,
        key: normM.key,
        mediaType: normM.mediaType || 'image',
      };
    }
    if (Array.isArray(doc.collectionImages)) {
      doc.collectionImages = doc.collectionImages
        .filter((img) => img && img.url)
        .map((img, idx) => {
          const normTile = normalizeMediaObject(img);
          const tileCatId = toObjectId(img.categoryId);
          return {
            _id: toObjectId(img._id) || new mongoose.Types.ObjectId(),
            ...(tileCatId ? { categoryId: tileCatId } : {}),
            title: String(img.title || '').trim(),
            keywords: String(img.keywords || '').trim(),
            url: normTile.url,
            key: normTile.key,
            order: img.order !== undefined && img.order !== null ? Number(img.order) : idx + 1,
          };
        });
    }
    delete doc.category;
    delete doc.position;
    delete doc.mediaType;
  },

  categories: (doc) => {
    if (!doc.slug && doc.name) {
      doc.slug = generateSlug(doc.name);
    }
    if (Array.isArray(doc.images)) {
      doc.images = doc.images.map((img) => {
        const norm = normalizeMediaObject(img);
        return {
          url: norm.url,
          key: norm.key,
          title: norm.title || img.title || '',
          ...(img._id ? { _id: img._id } : {}),
        };
      });
    }
    if (doc.sizeChart && typeof doc.sizeChart === 'object') {
      const normSC = normalizeMediaObject(doc.sizeChart);
      doc.sizeChart = { url: normSC.url, key: normSC.key };
    }
    delete doc.subTypes;
    if (!doc.sizingConfig) {
      doc.sizingConfig = [
        {
          sizeType: '',
          isScalable: false,
          sizeLabel: 'Size',
          baseSize: 7.0,
          stepSize: 1.0,
          percentPerStep: 2.5,
        },
      ];
    } else if (!Array.isArray(doc.sizingConfig)) {
      doc.sizingConfig = [
        {
          sizeType: doc.sizingConfig.sizeType || '',
          isScalable: Boolean(doc.sizingConfig.isScalable),
          sizeLabel: doc.sizingConfig.sizeLabel || 'Size',
          baseSize: Number(doc.sizingConfig.baseSize ?? 7.0),
          stepSize: Number(doc.sizingConfig.stepSize ?? 1.0),
          percentPerStep: Number(doc.sizingConfig.percentPerStep ?? 2.5),
        },
      ];
    }
    if (doc.order === undefined) doc.order = 0;
    const hasExistingPromoBanners = Array.isArray(doc.promoBanners) && doc.promoBanners.length > 0;
    if (!hasExistingPromoBanners && Array.isArray(doc.images) && doc.images.length > 0) {
      doc.promoBanners = doc.images.map((img, index) => ({
        ...(img._id ? { _id: img._id } : {}),
        title: (img.title || '').trim(),
        image: {
          url: img.url || '',
          key: img.key || '',
        },
        order: index + 1,
      }));
      doc.images = [];
    } else if (!Array.isArray(doc.promoBanners)) {
      doc.promoBanners = [];
    }
  },

  reviews: (doc) => {
    doc.customer = doc.customer || {
      name: doc.user || 'Customer',
      email: '',
    };
    doc.review = doc.review || {
      title: doc.title || '',
      rating: doc.rating !== undefined ? doc.rating : 5,
      comment: doc.comment || '',
      reviewDate: doc.createdAt ? new Date(doc.createdAt) : new Date(),
    };
    if (!doc.image && Array.isArray(doc.images) && doc.images[0]) {
      const norm = normalizeMediaObject(doc.images[0]);
      doc.image = { url: norm.url, key: norm.key };
    } else if (doc.image) {
      const norm = normalizeMediaObject(doc.image);
      doc.image = { url: norm.url, key: norm.key };
    } else {
      doc.image = { url: '', key: '' };
    }
    if (doc.productId === undefined) doc.productId = null;

    delete doc.user;
    delete doc.title;
    delete doc.rating;
    delete doc.comment;
    delete doc.images;
  },

  sizes: (doc) => {
    if (!doc.categoryId && doc.category) {
      doc.categoryId = doc.category;
    }
    delete doc.category;
  },

  metal_purities: (doc) => {
    if (doc.order === undefined) doc.order = 0;
  },

  metal_colors: (doc) => {
    if (doc.colorCode === undefined) doc.colorCode = '';
    if (doc.colorCodeEnd === undefined) doc.colorCodeEnd = '';
    if (doc.status === undefined) doc.status = 'active';
  },

  diamond_clarities: (doc) => {
    doc.image = doc.image ? normalizeMediaObject(doc.image) : { url: '', key: '' };
  },
  diamond_colors: (doc) => {
    doc.image = doc.image ? normalizeMediaObject(doc.image) : { url: '', key: '' };
  },
  diamond_shapes: (doc) => {
    doc.image = doc.image ? normalizeMediaObject(doc.image) : { url: '', key: '' };
  },
  diamond_types: (doc) => {
    doc.image = doc.image ? normalizeMediaObject(doc.image) : { url: '', key: '' };
  },

  coupons: (doc) => {
    if (doc.categoryId === undefined) doc.categoryId = null;
    doc.coupon = doc.coupon || {
      code: doc.couponcode ? String(doc.couponcode).toUpperCase().trim() : '',
      description: doc.description || '',
    };
    doc.discount = doc.discount || {
      type: doc.discounttype || 'Percentage',
      value: doc.discountvalue ?? 0,
      minimumOrderAmount: doc.minimumorderamount ?? 0,
    };
    doc.validity = doc.validity || {
      startDate: doc.startdate ?? null,
      endDate: doc.enddate ?? null,
    };
    doc.usage = doc.usage || {
      usageLimit: doc.usagelimit ?? null,
      usedCount: doc.usedCount ?? 0,
      perUserLimit: doc.peruserlimit ?? 1,
    };
    for (const f of [
      'couponcode',
      'description',
      'discounttype',
      'discountvalue',
      'minimumorderamount',
      'startdate',
      'enddate',
      'usagelimit',
      'usedCount',
      'peruserlimit',
    ]) {
      delete doc[f];
    }
  },

  featureds: (doc) => {
    if (!doc.display) {
      doc.display = {
        type: doc.placement || 'Celebrate',
        platform: 'web',
        order: Number(doc.position) || 0,
      };
    }
    if (doc.image) {
      const norm = normalizeMediaObject(doc.image);
      doc.image = { url: norm.url, key: norm.key };
    }
    if (doc.categoryId === undefined) doc.categoryId = null;
    if (!doc.menuItemIds) doc.menuItemIds = [];
    if (!doc.productIds) doc.productIds = [];
    delete doc.placement;
    delete doc.position;
  },

  users: (doc) => {
    if (doc.tenantId === undefined) doc.tenantId = null;
  },

  instagram_posts: (doc) => {
    if (doc.title === undefined) doc.title = '';
    if (doc.order === undefined) doc.order = Number(doc.position) || 0;
    if (doc.isActive !== undefined) {
      doc.status = doc.isActive ? 'approved' : 'draft';
    } else if (doc.status === 'active') {
      doc.status = 'approved';
    } else if (doc.status === 'inactive') {
      doc.status = 'draft';
    } else if (!['draft', 'approved'].includes(doc.status)) {
      doc.status = 'approved';
    }
    delete doc.isActive;
    delete doc.position;
  },

  menu_items: (doc) => {
    if (doc.icon && typeof doc.icon === 'object') {
      const norm = normalizeMediaObject(doc.icon);
      doc.icon = { url: norm.url, key: norm.key };
    }
    if (doc.order === undefined) doc.order = 0;
    if (doc.status === undefined) doc.status = 'active';
  },

  menu_sections: (doc) => {
    if (doc.order === undefined) doc.order = 0;
    if (doc.status === undefined) doc.status = 'active';
  },

  custom_inquiries: (doc) => {
    doc.customer = doc.customer || {
      name: doc.name || '',
      email: doc.email ? String(doc.email).toLowerCase().trim() : '',
      phone: {
        countryCode: doc.phoneNumberCountryCode || '91',
        number: doc.phoneNumber || '',
      },
    };
    doc.requirements = doc.requirements || {
      stoneType: doc.stoneType || '',
      jewelryTypes: Array.isArray(doc.jewelryTypes)
        ? doc.jewelryTypes
        : Array.isArray(doc.jewelryType)
        ? doc.jewelryType
        : doc.jewelryType
        ? [doc.jewelryType]
        : [],
      metalType: doc.metalType || '',
      comments: doc.comments || '',
      budget: doc.budget ?? '',
    };
    if (Array.isArray(doc.referenceImages)) {
      doc.referenceImages = doc.referenceImages.map((img) => {
        const norm = normalizeMediaObject(img);
        return {
          url: norm.url,
          key: norm.key,
          ...(img._id ? { _id: img._id } : {}),
        };
      });
    } else {
      doc.referenceImages = [];
    }
    if (doc.status === undefined) doc.status = 'pending';

    for (const f of [
      'name',
      'email',
      'phoneNumberCountryCode',
      'phoneNumber',
      'stoneType',
      'jewelryType',
      'jewelryTypes',
      'metalType',
      'budget',
      'comments',
    ]) {
      delete doc[f];
    }
  },
};

function transformDocument(doc, collectionName, ctx) {
  const cloned = { ...doc };
  const fn = transformers[collectionName];
  if (fn) {
    fn(cloned, ctx);
  }
  migrateAuditFieldsToMeta(cloned, collectionName);
  return cloned;
}

function getNestedValue(obj, dotPath) {
  return dotPath.split('.').reduce((acc, part) => (acc != null ? acc[part] : undefined), obj);
}

async function getUniqueIndexes(toColl) {
  try {
    const idxs = await toColl.indexes();
    return idxs.filter((i) => i.unique);
  } catch (_) {
    return [];
  }
}

async function resolveUniqueConflicts(toColl, docs, uniqueIndexes, isExecute) {
  let conflictCount = 0;
  if (!uniqueIndexes || uniqueIndexes.length === 0 || docs.length === 0) return 0;

  for (const idx of uniqueIndexes) {
    const keyFields = Object.keys(idx.key);
    for (const doc of docs) {
      const filter = {};
      let hasAllKeys = true;
      for (const kf of keyFields) {
        const val = getNestedValue(doc, kf);
        if (val === undefined) {
          hasAllKeys = false;
          break;
        }
        filter[kf] = val;
      }
      if (!hasAllKeys) continue;

      if (isExecute) {
        const res = await toColl.deleteMany({ ...filter, _id: { $ne: doc._id } });
        conflictCount += res.deletedCount || 0;
      } else {
        const count = await toColl.countDocuments({ ...filter, _id: { $ne: doc._id } });
        conflictCount += count;
      }
    }
  }
  return conflictCount;
}

async function flushBatchWithRecovery(toColl, batchDocs, uniqueIndexes, isExecute) {
  if (batchDocs.length === 0) return 0;
  let conflicts = await resolveUniqueConflicts(toColl, batchDocs, uniqueIndexes, isExecute);
  if (!isExecute) return conflicts;

  const ops = batchDocs.map((d) => ({
    replaceOne: {
      filter: { _id: d._id },
      replacement: d,
      upsert: true,
    },
  }));

  try {
    await toColl.bulkWrite(ops, { ordered: false });
  } catch (err) {
    if (err?.code === 11000) {
      const liveUniqueIndexes = await getUniqueIndexes(toColl);
      conflicts += await resolveUniqueConflicts(toColl, batchDocs, liveUniqueIndexes, true);
      await toColl.bulkWrite(ops, { ordered: false });
    } else {
      throw err;
    }
  }
  return conflicts;
}

function mapFilterForTarget(masterFilter, toCategories) {
  const doc = { ...masterFilter };

  // Include all active TO_DB categories enabled by default
  doc.categoryConfigs = toCategories.map((cat, idx) => ({
    categoryId: cat._id,
    categorySlug: cat.slug || '',
    enabled: true,
    order: idx + 1,
    customTitle: '',
  }));

  const originalId = doc._id;
  delete doc._id;
  migrateAuditFieldsToMeta(doc, 'filters');
  return { originalId, payload: doc };
}

async function syncFiltersFromMaster({ masterConn, toConn, fallbackCategories, isExecute }) {
  const masterDb = masterConn.db;
  const toDb = toConn.db;

  const masterFilters = await masterDb
    .collection('filters')
    .find({
      isDeleted: { $ne: true },
      $or: [{ 'meta.deletedAt': null }, { 'meta.deletedAt': { $exists: false } }],
    })
    .sort({ order: 1 })
    .toArray();

  let toCategories = await toDb
    .collection('categories')
    .find({
      isDeleted: { $ne: true },
      $or: [{ 'meta.deletedAt': null }, { 'meta.deletedAt': { $exists: false } }],
    })
    .sort({ order: 1, name: 1 })
    .toArray();

  if (toCategories.length === 0 && Array.isArray(fallbackCategories) && fallbackCategories.length > 0) {
    toCategories = fallbackCategories;
  }

  if (toCategories.length === 0) {
    throw new Error('No active categories found in TO_DB. Migrate categories before syncing filters.');
  }

  console.log(`\n🎛️  Syncing [filters] from MASTER_DB (${masterConn.name}) using ${toCategories.length} TO_DB categories...`);

  const toFiltersColl = toDb.collection('filters');
  let vCount = 0;
  let topAuditCount = 0;

  for (const mf of masterFilters) {
    if (mf.__v !== undefined) vCount++;
    if (TOP_AUDIT_FIELDS.some((f) => mf[f] !== undefined)) topAuditCount++;

    const { originalId, payload } = mapFilterForTarget(mf, toCategories);
    const existing = await toFiltersColl.findOne(
      { filterId: payload.filterId },
      { projection: { _id: 1 } }
    );

    if (isExecute) {
      await toFiltersColl.updateOne(
        { filterId: payload.filterId },
        {
          $set: payload,
          $setOnInsert: { _id: originalId },
        },
        { upsert: true }
      );
    }

    const action = existing ? 'UPDATE' : 'INSERT';
    console.log(
      `  [${action}] ${payload.filterId.padEnd(20)} | status: ${String(payload.status).padEnd(8)} | categoryConfigs: ${payload.categoryConfigs.length}`
    );
  }

  const toCountAfter = await toFiltersColl.countDocuments();
  return {
    collection: 'filters',
    fromDocs: masterFilters.length,
    skippedDeleted: 0,
    toDocs: isExecute ? toCountAfter : Math.max(toCountAfter, masterFilters.length),
    vCount,
    topAuditCount,
    conflictsResolved: 0,
  };
}

async function syncSettingsFromMaster({ masterConn, toConn, isExecute }) {
  const masterDb = masterConn.db;
  const toDb = toConn.db;

  const masterSettings = await masterDb
    .collection('settings')
    .find({
      isDeleted: { $ne: true },
      $or: [{ 'meta.deletedAt': null }, { 'meta.deletedAt': { $exists: false } }],
    })
    .toArray();

  console.log(`\n⚙️  Syncing [settings] from MASTER_DB (${masterConn.name}) -> TO_DB (${toConn.name})...`);

  const toSettingsColl = toDb.collection('settings');
  const toThemesColl = toDb.collection('themes');
  let vCount = 0;
  let topAuditCount = 0;

  for (const ms of masterSettings) {
    if (ms.__v !== undefined) vCount++;
    if (TOP_AUDIT_FIELDS.some((f) => ms[f] !== undefined)) topAuditCount++;

    const doc = { ...ms };
    const originalId = doc._id;
    delete doc._id;

    // Normalize media images without deleting any Cloudflare media
    for (const imgField of ['certificateImage', 'logoImage', 'mobileLogoImage', 'loginModalImage']) {
      if (doc[imgField] && typeof doc[imgField] === 'object') {
        const norm = normalizeMediaObject(doc[imgField]);
        doc[imgField] = { url: norm.url, key: norm.key };
      }
    }

    if (Array.isArray(doc.trustBadges)) {
      doc.trustBadges = doc.trustBadges.map((tb) => {
        const normImg = tb.image ? normalizeMediaObject(tb.image) : { url: '', key: '' };
        return {
          ...(tb._id ? { _id: tb._id } : {}),
          title: tb.title || '',
          image: { url: normImg.url, key: normImg.key },
          order: tb.order ?? 0,
        };
      });
    }

    // Clear dangling currentThemeId if that theme does not exist in TO_DB
    if (doc.currentThemeId) {
      const themeExists = await toThemesColl.findOne(
        { _id: doc.currentThemeId },
        { projection: { _id: 1 } }
      );
      if (!themeExists) {
        doc.currentThemeId = null;
      }
    }

    migrateAuditFieldsToMeta(doc, 'settings');

    const existing = await toSettingsColl.findOne(
      { $or: [{ 'meta.deletedAt': null }, { 'meta.deletedAt': { $exists: false } }] },
      { projection: { _id: 1 } }
    );

    if (isExecute) {
      if (existing) {
        await toSettingsColl.updateOne({ _id: existing._id }, { $set: doc });
      } else {
        await toSettingsColl.updateOne(
          { _id: originalId },
          { $set: doc },
          { upsert: true }
        );
      }
    }

    console.log(
      `  [${existing ? 'UPDATE' : 'INSERT'}] settings | trustBadges: ${Array.isArray(doc.trustBadges) ? doc.trustBadges.length : 0} | company: ${doc.businessDetails?.companyName || ''}`
    );
  }

  const toCountAfter = await toSettingsColl.countDocuments();
  return {
    collection: 'settings',
    fromDocs: masterSettings.length,
    skippedDeleted: 0,
    toDocs: isExecute ? toCountAfter : Math.max(toCountAfter, masterSettings.length),
    vCount,
    topAuditCount,
    conflictsResolved: 0,
  };
}

const MASTER_COLLECTIONS = new Set(['filters', 'settings', 'top_announcements', 'modules']);

// Merges legacy per-image collectionbanner docs into one entry with `collectionImages`
function consolidateCollectionBanners(transformedBanners) {
  const collectionDocs = [];
  const otherDocs = [];

  for (const doc of transformedBanners) {
    if (doc.type === 'collectionbanner') {
      collectionDocs.push(doc);
    } else {
      otherDocs.push(doc);
    }
  }

  if (collectionDocs.length === 0) {
    return { docs: transformedBanners, mergedBannerId: null, sourceCollectionCount: 0, tileCount: 0 };
  }

  collectionDocs.sort(
    (a, b) =>
      Number(a.display?.order ?? 0) - Number(b.display?.order ?? 0) ||
      String(a._id).localeCompare(String(b._id))
  );

  const primary = collectionDocs[0];
  const mergedTiles = [];

  for (const doc of collectionDocs) {
    if (Array.isArray(doc.collectionImages) && doc.collectionImages.length > 0) {
      for (const tile of doc.collectionImages) {
        if (!tile?.url) continue;
        const tileCatId = toObjectId(tile.categoryId ?? doc.display?.categoryId);
        mergedTiles.push({
          _id: toObjectId(tile._id) || new mongoose.Types.ObjectId(),
          ...(tileCatId ? { categoryId: tileCatId } : {}),
          url: tile.url,
          key: tile.key || '',
          order: Number(tile.order ?? mergedTiles.length + 1) || mergedTiles.length + 1,
        });
      }
    } else if (doc.image?.url) {
      const tileCatId = toObjectId(doc.display?.categoryId);
      mergedTiles.push({
        _id: toObjectId(doc._id) || new mongoose.Types.ObjectId(),
        ...(tileCatId ? { categoryId: tileCatId } : {}),
        url: doc.image.url,
        key: doc.image.key || '',
        order: Number(doc.display?.order) || mergedTiles.length + 1,
      });
    }
  }

  mergedTiles.sort((a, b) => a.order - b.order);

  const primaryCategoryId = toObjectId(primary.display?.categoryId);
  const consolidated = {
    _id: primary._id,
    content: {
      title: primary.content?.title || 'Collection Banner',
      description: primary.content?.description || '',
    },
    type: 'collectionbanner',
    display: {
      categoryId: primaryCategoryId || null,
      ...(Array.isArray(primary.display?.menuItemIds)
        ? { menuItemIds: primary.display.menuItemIds }
        : {}),
      platform: primary.display?.platform || 'web',
      order: 1,
    },
    collectionImages: mergedTiles,
    status: primary.status || 'active',
    meta: primary.meta,
  };

  return {
    docs: [...otherDocs, consolidated],
    mergedBannerId: consolidated._id,
    sourceCollectionCount: collectionDocs.length,
    tileCount: mergedTiles.length,
  };
}

async function buildProductLookupContext({ sourceDb, targetDb }) {
  const [birthstones, gemstoneTypes] = await Promise.all([
    sourceDb
      .collection('birthstones')
      .find({ isDeleted: { $ne: true } })
      .toArray(),
    targetDb
      .collection('gemstone_types')
      .find({
        isDeleted: { $ne: true },
        $or: [{ 'meta.deletedAt': null }, { 'meta.deletedAt': { $exists: false } }],
      })
      .toArray(),
  ]);

  const birthMonthToStoneName = new Map();
  for (const bs of birthstones) {
    const stoneName = String(bs.stoneName || '').trim();
    if (!stoneName) continue;
    const monthKey = String(bs.month || '').trim().toLowerCase();
    if (monthKey) birthMonthToStoneName.set(monthKey, stoneName);
    if (bs._id) birthMonthToStoneName.set(String(bs._id), stoneName);
  }

  const stoneNameToGemstoneId = new Map();
  for (const gt of gemstoneTypes) {
    const gtId = toObjectId(gt._id);
    if (!gtId) continue;
    const nameKey = String(gt.name || '').trim().toLowerCase();
    const slugKey = String(gt.slug || '').trim().toLowerCase();
    if (nameKey) stoneNameToGemstoneId.set(nameKey, gtId);
    if (slugKey) stoneNameToGemstoneId.set(slugKey, gtId);
    if (gt.name) stoneNameToGemstoneId.set(generateSlug(gt.name), gtId);
  }

  return {
    usedSlugs: new Set(),
    birthMonthToStoneName,
    stoneNameToGemstoneId,
    stats: {
      productsWithBirthMonth: 0,
      productsMappedGemstoneTypes: 0,
      unmatchedBirthMonths: new Map(),
    },
  };
}

async function migrateStandardCollection({ sourceDb, targetDb, sourceLabel, collName, isExecute }) {
  const fromColl = sourceDb.collection(collName);
  const totalFromCount = await fromColl.countDocuments();
  if (totalFromCount === 0) return null;

  const sourceFilter = { isDeleted: { $ne: true } };
  const skippedDeletedCount = await fromColl.countDocuments({ isDeleted: true });
  const count = await fromColl.countDocuments(sourceFilter);
  const vCount = await fromColl.countDocuments({ ...sourceFilter, __v: { $exists: true } });
  const topAuditCount = await fromColl.countDocuments({
    ...sourceFilter,
    $or: TOP_AUDIT_FIELDS.map((f) => ({ [f]: { $exists: true } })),
  });

  console.log(
    `Processing [${collName}] from ${sourceLabel} (${count} active docs | skipped isDeleted=true: ${skippedDeletedCount} | __v: ${vCount} | top-level audit: ${topAuditCount})...`
  );

  const toColl = targetDb.collection(collName);
  const uniqueIndexes = await getUniqueIndexes(toColl);

  const ctx =
    collName === 'products'
      ? await buildProductLookupContext({ sourceDb, targetDb })
      : { usedSlugs: null };

  const cursor = fromColl.find(sourceFilter);
  let processed = 0;
  let totalConflictsResolved = 0;
  let batchDocs = [];
  const allBannerDocs = collName === 'banners' ? [] : null;
  const previewCategories = [];

  while (await cursor.hasNext()) {
    const rawDoc = await cursor.next();
    const transformed = transformDocument(rawDoc, collName, ctx);
    if (collName === 'categories') {
      previewCategories.push(transformed);
    }
    if (allBannerDocs) {
      allBannerDocs.push(transformed);
    } else {
      batchDocs.push(transformed);
    }
    processed++;

    if (!allBannerDocs && batchDocs.length >= 250) {
      totalConflictsResolved += await flushBatchWithRecovery(toColl, batchDocs, uniqueIndexes, isExecute);
      batchDocs = [];
    }
  }

  let consolidatedInfo = '';
  let plannedBannerCount = null;
  if (allBannerDocs) {
    const { docs, mergedBannerId, sourceCollectionCount, tileCount } =
      consolidateCollectionBanners(allBannerDocs);
    plannedBannerCount = docs.length;

    if (mergedBannerId) {
      if (isExecute) {
        await toColl.deleteMany({
          type: 'collectionbanner',
          _id: { $ne: mergedBannerId },
        });
      }
      consolidatedInfo = ` Consolidated ${sourceCollectionCount} collectionbanner docs -> 1 doc (${tileCount} collectionImages tiles).`;
    }

    for (let i = 0; i < docs.length; i += 250) {
      const slice = docs.slice(i, i + 250);
      totalConflictsResolved += await flushBatchWithRecovery(toColl, slice, uniqueIndexes, isExecute);
    }
  } else if (batchDocs.length > 0) {
    totalConflictsResolved += await flushBatchWithRecovery(toColl, batchDocs, uniqueIndexes, isExecute);
  }

  const toCountAfter =
    !isExecute && plannedBannerCount !== null ? plannedBannerCount : await toColl.countDocuments();
  let productGemInfo = '';
  if (collName === 'products' && ctx.stats) {
    const unmatchedList = Array.from(ctx.stats.unmatchedBirthMonths.entries())
      .map(([k, cnt]) => `${k} (${cnt})`)
      .join(', ');
    productGemInfo = ` Mapped gemstoneTypeIds on ${ctx.stats.productsMappedGemstoneTypes}/${ctx.stats.productsWithBirthMonth} birthMonth products${
      unmatchedList ? ` [unmatched in TO_DB.gemstone_types: ${unmatchedList}]` : ''
    }.`;
  }
  console.log(
    `  -> Processed ${processed} docs (skipped ${skippedDeletedCount} deleted).${consolidatedInfo}${productGemInfo}${totalConflictsResolved ? ` Unique conflicts resolved: ${totalConflictsResolved}.` : ''}`
  );

  return {
    previewCategories,
    summary: {
      collection: collName,
      fromDocs: count,
      skippedDeleted: skippedDeletedCount,
      toDocs: toCountAfter,
      vCount,
      topAuditCount,
      conflictsResolved: totalConflictsResolved,
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const isExecute = args.includes('--execute');
  const targetColArg = args.find((a) => a.startsWith('--collection='));
  const targetCollection = targetColArg ? targetColArg.split('=')[1] : null;

  const fromUri = process.env.FROM_DB ? process.env.FROM_DB.trim() : '';
  const toUri = process.env.TO_DB ? process.env.TO_DB.trim() : '';
  const masterUri = process.env.MASTER_DB ? process.env.MASTER_DB.trim() : '';

  if (!fromUri || !toUri) {
    throw new Error('Both FROM_DB and TO_DB must be defined in .env.');
  }
  if (fromUri === toUri) {
    throw new Error('FROM_DB and TO_DB must point to different databases so FROM_DB is never modified.');
  }

  const willSyncMaster = Boolean(masterUri && Array.from(MASTER_COLLECTIONS).some((name) => !targetCollection || targetCollection === name));
  console.log(`\n======================================================`);
  console.log(`🚀 DATABASE SCHEMA MIGRATION & AUDIT TOOL`);
  console.log(`Mode: ${isExecute ? '⚡ LIVE EXECUTION' : '🔍 DRY RUN (Preview only, no DB writes)'}`);
  console.log(`Strategy: 📦 CROSS-DB (FROM_DB [read-only] -> TO_DB [write])`);
  if (willSyncMaster) console.log(`Master Sync: 🎛️  MASTER_DB [read-only] -> TO_DB (filters, settings, top_announcements, modules)`);
  if (targetCollection) console.log(`Target Collection: ${targetCollection}`);
  console.log(`======================================================\n`);

  const fromConn = await mongoose.createConnection(fromUri).asPromise();
  const toConn = await mongoose.createConnection(toUri).asPromise();
  console.log(`FROM_DB (READ-ONLY): ${fromConn.name}`);
  console.log(`TO_DB   (TARGET)   : ${toConn.name}\n`);

  const fromDb = fromConn.db;
  const toDb = toConn.db;

  const allFromCols = (await fromDb.listCollections().toArray()).map((c) => c.name).sort();

  const summaryRows = [];
  let migratedCategoriesPreview = [];

  for (const collName of allFromCols) {
    if (targetCollection && collName !== targetCollection) continue;
    // Collections in MASTER_COLLECTIONS are sourced from MASTER_DB when MASTER_DB is configured
    if (masterUri && MASTER_COLLECTIONS.has(collName)) continue;

    const result = await migrateStandardCollection({
      sourceDb: fromDb,
      targetDb: toDb,
      sourceLabel: `FROM_DB (${fromConn.name})`,
      collName,
      isExecute,
    });
    if (result) {
      if (result.previewCategories.length > 0) {
        migratedCategoriesPreview = result.previewCategories;
      }
      summaryRows.push(result.summary);
    }
  }

  // Sync filters, settings, top_announcements, and modules from MASTER_DB
  const shouldSyncMasterCol = (name) => !targetCollection || targetCollection === name;

  if (masterUri && Array.from(MASTER_COLLECTIONS).some(shouldSyncMasterCol)) {
    if (masterUri === toUri) {
      throw new Error('MASTER_DB and TO_DB must point to different databases.');
    }
    const masterConn = await mongoose.createConnection(masterUri).asPromise();
    try {
      if (shouldSyncMasterCol('top_announcements')) {
        const res = await migrateStandardCollection({
          sourceDb: masterConn.db,
          targetDb: toDb,
          sourceLabel: `MASTER_DB (${masterConn.name})`,
          collName: 'top_announcements',
          isExecute,
        });
        if (res) summaryRows.push(res.summary);
      }
      if (shouldSyncMasterCol('modules')) {
        const res = await migrateStandardCollection({
          sourceDb: masterConn.db,
          targetDb: toDb,
          sourceLabel: `MASTER_DB (${masterConn.name})`,
          collName: 'modules',
          isExecute,
        });
        if (res) summaryRows.push(res.summary);
      }
      if (shouldSyncMasterCol('filters')) {
        const filterSummary = await syncFiltersFromMaster({
          masterConn,
          toConn,
          fallbackCategories: migratedCategoriesPreview,
          isExecute,
        });
        summaryRows.push(filterSummary);
      }
      if (shouldSyncMasterCol('settings')) {
        const settingsSummary = await syncSettingsFromMaster({
          masterConn,
          toConn,
          isExecute,
        });
        summaryRows.push(settingsSummary);
      }
    } finally {
      await masterConn.close();
    }
  }

  console.log(`\n======================================================`);
  console.log(`📊 MIGRATION SUMMARY`);
  console.log(`======================================================`);
  summaryRows.forEach((r) => {
    console.log(
      `[${r.collection.padEnd(24)}] FROM(active): ${String(r.fromDocs).padStart(4)} | Skipped(del): ${String(r.skippedDeleted).padStart(3)} | TO: ${String(r.toDocs).padStart(4)} | __v cleaned: ${String(r.vCount).padStart(4)} | Top-level audit moved: ${String(r.topAuditCount).padStart(4)}${r.conflictsResolved ? ` | Conflicts resolved: ${r.conflictsResolved}` : ''}`
    );
  });

  await fromConn.close();
  await toConn.close();
  console.log(`\nDone. Execution completed.\n`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal error during migration:', err);
    process.exit(1);
  });
}

module.exports = {
  transformDocument,
  consolidateCollectionBanners,
  buildProductLookupContext,
};
