const invalidators = new Map();

const BOOTSTRAP_INVALIDATION_PREFIXES = [
  'settings:',
  'categories:',
  'menu-sections:',
  'menu-items:',
  'themes:',
  'instagram-posts:',
  'reviews:',
  'currencies:',
  'featured-in:',
  'happy-clients:',
  'gemstone-types:',
  'gemstone-shapes:',
  'stores:',
  'top-announcements:',
  'products:',
];

const FILTER_INVALIDATION_PREFIXES = [
  'categories:',
  'filters:',
  'gemstone-types:',
  'gemstone-shapes:',
  'diamond-types:',
  'diamond-clarities:',
  'featured:',
  'products:',
];

function registerCacheInvalidator(key, handler) {
  if (typeof handler === 'function') {
    invalidators.set(key, handler);
  }
}

function invalidateCaches(...keys) {
  keys.forEach((key) => {
    const fn = invalidators.get(key);
    if (fn) fn();
  });
}

function invalidateByPattern(pattern = '') {
  const normalized = String(pattern || '').trim().toLowerCase();
  if (!normalized) return;

  if (BOOTSTRAP_INVALIDATION_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    invalidateCaches('bootstrap');
  }
  if (FILTER_INVALIDATION_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    invalidateCaches('filters');
  }
}

module.exports = {
  registerCacheInvalidator,
  invalidateCaches,
  invalidateByPattern,
};
