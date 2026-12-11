const crypto = require('crypto');
const ApiError = require('./ApiError');

// Predefined map of common MIME types to safe extensions
const MIME_EXTENSION_MAP = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/tiff': 'tiff',
  'video/mp4': 'mp4',
  'video/x-m4v': 'm4v',
  'video/webm': 'webm',
  'video/webm;codecs=vp9': 'webm',
  'video/webm;codecs=vp8': 'webm',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi',
  'video/x-matroska': 'mkv',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'application/pdf': 'pdf',
  'application/json': 'json',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'font/woff': 'woff',
  'font/woff2': 'woff2',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
};

function resolveSafeExtension(baseMimeType, normalizedContentType, filename) {
  const mapped = MIME_EXTENSION_MAP[baseMimeType] || MIME_EXTENSION_MAP[normalizedContentType];
  if (mapped) return mapped;

  if (typeof filename === 'string' && filename.includes('.')) {
    const extMatch = filename.trim().match(/\.([a-z0-9]{1,10})(?:[?#].*)?$/i);
    if (extMatch) return extMatch[1].toLowerCase();
  }

  const slashIdx = baseMimeType.indexOf('/');
  if (slashIdx !== -1) {
    const subtype = baseMimeType.slice(slashIdx + 1).split('+')[0].replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (subtype && subtype !== 'octetstream' && subtype.length <= 10) {
      return subtype;
    }
  }

  return 'bin';
}

// Logical module names mapped to canonical R2 folders and filename prefixes
const MODULE_CONFIG = {
  users: { folder: 'users', prefix: 'user' },
  categories: { folder: 'categories', prefix: 'category' },
  products: { folder: 'products', prefix: 'product' },
  banners: { folder: 'banners', prefix: 'banner' },
  diamonds: { folder: 'diamonds', prefix: 'diamond' },
  reviews: { folder: 'reviews', prefix: 'review' },
  vto: { folder: 'vto', prefix: 'vto' },
  featured: { folder: 'featured', prefix: 'featured' },
  settings: { folder: 'settings', prefix: 'setting' },
  'settings/seasonaleffects': { folder: 'settings/seasonal-effects', prefix: 'seasonal-effect' },
  'seasonal-effects': { folder: 'settings/seasonal-effects', prefix: 'seasonal-effect' },
  'brand-logos': { folder: 'brand-logos', prefix: 'brand-logo' },
  'happy-clients': { folder: 'happy-clients', prefix: 'happy-client' },
  'trust-badges': { folder: 'settings/trust-badges', prefix: 'trust-badge' },
  certificates: { folder: 'certificates', prefix: 'certificate' },
  'home-sections': { folder: 'home-sections', prefix: 'home-section' },
  'website-themes': { folder: 'website-themes', prefix: 'website-theme' },
  'before-after': { folder: 'before-after', prefix: 'before-after' },
  'custom-inquiries': { folder: 'custom-inquiries', prefix: 'custom-inquiry' },
  'instagram-posts': { folder: 'instagram-posts', prefix: 'instagram-post' },
  instagram: { folder: 'instagram-posts', prefix: 'instagram-post' },
  blogs: { folder: 'blogs', prefix: 'blog' },
  navigation: { folder: 'navigation', prefix: 'navigation' },
  'gemstone-types': { folder: 'gemstones/types', prefix: 'gemstone-type' },
  'gemstone-shapes': { folder: 'gemstones/shapes', prefix: 'gemstone-shape' },
  gemstones: { folder: 'gemstones', prefix: 'gemstone' },
  stores: { folder: 'stores', prefix: 'store' },
  returns: { folder: 'returns', prefix: 'return' },
  general: { folder: 'general', prefix: 'general' },
};

const CANONICAL_MODULES = Object.keys(MODULE_CONFIG);

// ------------------------------- generate r2 object key ----------------------------
function generateR2ObjectKey({ module: rawModule, contentType, filename: originalFilename, productId, subfolder }) {
  if (!rawModule || typeof rawModule !== 'string' || !rawModule.trim()) {
    throw new ApiError(400, 'Module is required. Examples: "users", "categories", "products"');
  }

  const moduleName = rawModule.trim().toLowerCase();
  const normalizedKey = moduleName.startsWith('diamond/')
    ? 'diamonds'
    : moduleName.startsWith('gemstone/')
    ? (moduleName.includes('shape') ? 'gemstone-shapes' : 'gemstone-types')
    : moduleName.startsWith('navigation')
    ? 'navigation'
    : moduleName.includes('banner')
    ? 'banners'
    : moduleName;

  const config =
    MODULE_CONFIG[normalizedKey] ||
    MODULE_CONFIG[normalizedKey + 's'] ||
    MODULE_CONFIG[normalizedKey.replace(/s$/, '')] ||
    MODULE_CONFIG[normalizedKey.replace(/y$/, 'ies')] ||
    MODULE_CONFIG[normalizedKey.replace(/ies$/, 'y')];

  if (!config) {
    throw new ApiError(
      400,
      `Unsupported module "${rawModule}". Allowed modules: ${CANONICAL_MODULES.join(', ')}`
    );
  }

  const normalizedContentType =
    typeof contentType === 'string' && contentType.trim()
      ? contentType.trim().toLowerCase()
      : 'application/octet-stream';
  const baseMimeType = normalizedContentType.split(';')[0].trim() || 'application/octet-stream';
  const extension = resolveSafeExtension(baseMimeType, normalizedContentType, originalFilename);

  const timestamp = Date.now();
  const shortId = crypto.randomBytes(2).toString('hex');
  const filename = `${config.prefix}-${timestamp}-${shortId}.${extension}`;
  let folder = config.folder;
  if (productId !== undefined && productId !== null && productId !== '') {
    folder = `${config.folder}/${String(productId).toLowerCase()}`;
  }
  if (subfolder) {
    if (moduleName !== 'product' && moduleName !== 'products') {
      throw new ApiError(400, 'Subfolders are only supported for product media');
    }
    if (subfolder !== 'compressed') throw new ApiError(400, 'Unsupported product media subfolder');
    folder = `${folder}/compressed`;
  }
  const key = `${folder}/${filename}`;

  return {
    key,
    filename,
    folder,
    prefix: config.prefix,
    module: moduleName,
    contentType: baseMimeType,
    extension,
    timestamp,
    shortId,
    uuid: shortId,
  };
}

module.exports = {
  MIME_EXTENSION_MAP,
  MODULE_CONFIG,
  CANONICAL_MODULES,
  generateR2ObjectKey,
};
