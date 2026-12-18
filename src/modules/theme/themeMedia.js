const mongoose = require('mongoose');
const ApiError = require('../../utils/ApiError');
const { publicUrl } = require('../../utils/media');
const { getTenantR2Config } = require('../../utils/tenantCredentials');
const { Theme } = require('./theme.model');
const Banner = require('../banner/banner.model');
const Category = require('../category/category.model');
const Featured = require('../featured/featured.model');

// ------------------------------- Theme Media Targets ----------------------------
// (Legacy ThemeMediaAsset collection removed in favor of ThemeMediaMapping)

// ------------------------------- Target Models Resolver ----------------------------
const getTargetModels = () => ({
  banner: Banner,
  category: Category,
  featured: Featured,
});

// ------------------------------- validate target ----------------------------
async function validateTarget(module, recordId, slot) {
  const models = getTargetModels();
  const Model = models[module];

  if (!Model || !mongoose.isValidObjectId(recordId)) {
    throw new ApiError(400, 'Invalid image target');
  }

  const record = await Model.findOne({ _id: recordId, 'meta.deletedAt': null }).lean();
  if (!record) {
    throw new ApiError(404, 'Save the record before adding theme images');
  }

  const allowed = module === 'category' ? ['banner', 'icon'] : ['image'];

  if (module === 'banner' && Array.isArray(record.collectionImages)) {
    record.collectionImages.forEach((image) => {
      allowed.push(`collection:${image._id}`);
    });
  }

  if (module === 'category' && Array.isArray(record.promoBanners)) {
    record.promoBanners.forEach((image) => {
      allowed.push(`promo:${image._id}`);
    });
  }

  if (!allowed.includes(slot)) {
    throw new ApiError(400, 'This image slot no longer exists');
  }

  return record;
}

// ------------------------------- save theme media ----------------------------
async function save(themeId, body, actorId) {
  const { module, recordId, slot, key } = body || {};
  await validateTarget(module, recordId, slot);

  if (!mongoose.isValidObjectId(themeId)) {
    throw new ApiError(400, 'Invalid theme');
  }

  const theme = await Theme.findOne({ _id: themeId, 'meta.deletedAt': null });
  if (!theme) {
    throw new ApiError(404, 'Theme not found');
  }
  if (theme.status === 'archived') {
    throw new ApiError(409, 'Archived themes cannot receive images.');
  }

  const ThemeMediaMapping = require('./themeMediaMapping.model');
  const Gallery = require('../gallery/gallery.model');
  const themeMediaMappingService = require('./themeMediaMapping.service');

  if (!key) {
    await ThemeMediaMapping.deleteOne({ themeId, recordId });
    return { mediaOverrides: [] };
  }

  if (typeof key !== 'string' || !/^(website-)?themes\/[a-zA-Z0-9._/-]+$/.test(key) || key.includes('..')) {
    throw new ApiError(400, 'Invalid theme upload key');
  }

  const { publicDomain } = await getTenantR2Config();
  const url = publicUrl(key, publicDomain);
  let galleryDoc = await Gallery.findOne({ 'image.key': key, 'meta.deletedAt': null });
  if (!galleryDoc) {
    galleryDoc = await Gallery.create({
      name: `${module}-${slot}-${Date.now()}`,
      themeId: theme._id,
      module: module === 'category' ? 'category' : 'banner',
      image: { url, key },
      status: 'active',
      meta: { createdBy: actorId || null, updatedBy: actorId || null },
    });
  }

  const res = await themeMediaMappingService.upsertMapping({
    themeId,
    recordId,
    galleryId: galleryDoc._id,
    status: 'active',
  });

  return {
    mapping: res.mapping,
    mediaOverrides: [
      {
        module,
        recordId,
        slot,
        asset: { url: res.mapping?.imageUrl || url, key: res.mapping?.imageKey || key },
      },
    ],
  };
}

// ------------------------------- storefront middleware ----------------------------
function storefront(module) {
  return async (req, res, next) => {
    if (req.method !== 'GET' || req.query.themeMedia === 'false') {
      return next();
    }

    try {
      const themeMediaMappingService = require('./themeMediaMapping.service');
      const originalJson = res.json.bind(res);

      res.json = async function (body) {
        try {
          if (!body || typeof body !== 'object') {
            return originalJson(body);
          }

          let clonedBody = JSON.parse(JSON.stringify(body));

          // Resolve dynamic ThemeMediaMapping records for the active theme
          if (Array.isArray(clonedBody.data)) {
            clonedBody.data = await themeMediaMappingService.resolveRecordsForStorefront(module, clonedBody.data);
          } else if (Array.isArray(clonedBody.data?.items)) {
            clonedBody.data.items = await themeMediaMappingService.resolveRecordsForStorefront(module, clonedBody.data.items);
          } else if (Array.isArray(clonedBody)) {
            clonedBody = await themeMediaMappingService.resolveRecordsForStorefront(module, clonedBody);
          } else if (clonedBody.data && typeof clonedBody.data === 'object' && clonedBody.data._id) {
            clonedBody.data = await themeMediaMappingService.resolveRecordsForStorefront(module, clonedBody.data);
          }

          return originalJson(clonedBody);
        } catch (err) {
          console.error('[ThemeMedia storefront resolution error]', err);
          return originalJson(body);
        }
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}

module.exports = {
  save,
  validateTarget,
  storefront,
};
