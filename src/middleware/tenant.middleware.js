const Owner = require('../modules/owner/owner.model');
const env = require('../config/env');
const tenantDbManager = require('../db/tenantDbManager');
const { setRequestContext } = require('../utils/context');

const HOSTNAME_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const OWNER_LOOKUP_CACHE_TTL_MS = 30 * 1000;
let ownerDomainCache = {
  expiresAt: 0,
  byDomain: new Map(),
};

/**
 * Parses and normalizes a raw domain, host, or URL into a clean lowercase hostname.
 * Returns null if malformed or potentially spoofed (e.g., userinfo `@`, slashes, whitespace).
 */
function normalizeHostname(raw = '') {
  const input = String(raw || '').trim();
  if (!input) return null;

  let candidate = input;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.username || parsed.password) return null;
      candidate = parsed.hostname;
    } catch {
      return null;
    }
  } else {
    if (candidate.includes('@') || /[\s/?#\\]/.test(candidate)) {
      return null;
    }
    // Strip optional port (IPv4/domain)
    const parts = candidate.split(':');
    if (parts.length > 2) return null;
    candidate = parts[0];
  }

  const normalized = candidate.replace(/\.+$/, '').toLowerCase();
  if (!normalized || normalized.length > 253 || !HOSTNAME_REGEX.test(normalized)) {
    return null;
  }
  return normalized;
}

function getConfiguredMasterDomains() {
  const domains = new Set();

  const addHost = (val) => {
    const h = normalizeHostname(val);
    if (h) domains.add(h);
  };

  addHost(env.URL?.BACKEND_URL);
  addHost(env.URL?.ADMIN_URL);
  addHost(env.URL?.FRONTEND_URL);

  String(env.MASTER_DOMAINS || '')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean)
    .forEach(addHost);

  if (env.NODE_ENV !== 'production') {
    domains.add('localhost');
    domains.add('127.0.0.1');
  }

  return domains;
}

function extractOwnerDomains(websiteUrl = '') {
  return String(websiteUrl || '')
    .split(/[\s,;|\n]+/)
    .map((entry) => normalizeHostname(entry))
    .filter(Boolean);
}

function invalidateOwnerLookupCache() {
  ownerDomainCache = {
    expiresAt: 0,
    byDomain: new Map(),
  };
}

async function getOwnerDomainMap() {
  if (ownerDomainCache.expiresAt > Date.now() && ownerDomainCache.byDomain.size > 0) {
    return ownerDomainCache.byDomain;
  }

  const owners = await Owner.find({ 'meta.deletedAt': null })
    .populate('selectedFrontend', 'key name status')
    .lean();

  const map = new Map();
  for (const owner of owners) {
    const domains = extractOwnerDomains(owner.websiteUrl);
    for (const domain of domains) {
      if (!map.has(domain)) {
        map.set(domain, owner);
      }
      // Register www alias only if exact key is not already claimed
      const withoutWww = domain.replace(/^www\./, '');
      const withWww = domain.startsWith('www.') ? domain : `www.${domain}`;
      if (withoutWww !== domain && !map.has(withoutWww)) {
        map.set(withoutWww, owner);
      }
      if (withWww !== domain && !map.has(withWww)) {
        map.set(withWww, owner);
      }
    }
  }

  ownerDomainCache = {
    expiresAt: Date.now() + OWNER_LOOKUP_CACHE_TTL_MS,
    byDomain: map,
  };
  return map;
}

function sanitizeOwnerForRequest(owner) {
  if (!owner) return null;
  return {
    _id: owner._id,
    name: owner.name,
    websiteUrl: owner.websiteUrl,
    status: owner.status,
    allowedModules: Array.isArray(owner.allowedModules) ? owner.allowedModules : [],
    selectedFrontend: owner.selectedFrontend || null,
  };
}

function isMasterOnlyManagementPath(reqPath = '') {
  const p = '/' + String(reqPath || '').replace(/^\/+/, '').toLowerCase();
  if (p === '/frontends' || p.startsWith('/frontends/')) return true;
  if (p === '/owners' || p === '/owners/' || p === '/owners/lookup' || p === '/owners/bulk-delete') {
    return true;
  }
  if (/^\/owners\/[a-f0-9]{24}(?:\/(?:seed-preview|seed-data))?$/.test(p)) {
    return true;
  }
  return false;
}

/**
 * Extracts the authoritative incoming website domain:
 * 1. Express-validated `req.hostname` (respects `trust proxy`; blocks untrusted `X-Forwarded-Host` spoofing).
 * 2. If `req.hostname` is the shared API/Master host AND the browser sent `Origin` / `Referer`
 *    from a client domain, use that Origin hostname so cross-origin SPAs resolve cleanly.
 */
function resolveIncomingHostname(req, ownerMap, masterDomains) {
  const hostHeaderRaw = req.hostname || req.headers?.host;
  const hostName = normalizeHostname(hostHeaderRaw);
  if (!hostName) {
    return { error: 'Invalid or malformed request hostname' };
  }

  // Direct reverse-proxy or host-based routing directly matches an Owner domain
  if (ownerMap.has(hostName)) {
    return { hostname: hostName };
  }

  // Cross-origin SPA calling a shared Master/API host: inspect Origin / Referer
  if (masterDomains.has(hostName)) {
    const originHeader = req.headers?.origin || req.headers?.referer || '';
    if (originHeader) {
      const originHost = normalizeHostname(originHeader);
      if (!originHost) {
        return { error: 'Invalid Origin header' };
      }
      if (!masterDomains.has(originHost) || ownerMap.has(originHost)) {
        return { hostname: originHost };
      }
    }
  }

  return { hostname: hostName };
}

/**
 * Multi-tenant Domain & Database Resolution Middleware.
 * Resolves owner strictly from validated incoming domain (never frontend ownerId / DB URLs),
 * connects/reuses the owner's isolated MongoDB pool, and binds `req.owner` + `req.tenantDb`.
 */
const tenantMiddleware = async (req, res, next) => {
  try {
    const [ownerMap] = await Promise.all([getOwnerDomainMap()]);
    const masterDomains = getConfiguredMasterDomains();

    const { hostname, error } = resolveIncomingHostname(req, ownerMap, masterDomains);
    if (error || !hostname) {
      return res.status(400).json({
        success: false,
        message: error || 'Invalid domain hostname.',
      });
    }

    const matchedOwner = ownerMap.get(hostname) || null;

    if (!matchedOwner) {
      // Allow Master / Super Admin domain requests to operate on the Master DB
      if (masterDomains.has(hostname)) {
        req.owner = null;
        req.tenantDb = null;
        req.ownerDomain = hostname;
        return next();
      }

      return res.status(404).json({
        success: false,
        message: `Domain "${hostname}" is not registered. Tenant access denied.`,
      });
    }

    if (matchedOwner.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: `Access denied. Website owner "${matchedOwner.name}" is currently inactive.`,
      });
    }

    // Tenant domains can never mutate or list Master DB Owners / Frontends catalog
    if (isMasterOnlyManagementPath(req.path)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Master owner management endpoints are not accessible from tenant domains.',
      });
    }

    if (!matchedOwner.databaseUrl) {
      return res.status(500).json({
        success: false,
        message: 'Tenant database URL is missing for this website owner.',
      });
    }

    const tenantConnection = await tenantDbManager.getTenantConnection(matchedOwner);
    const safeOwner = sanitizeOwnerForRequest(matchedOwner);

    req.owner = safeOwner;
    req.tenantDb = tenantConnection;
    req.ownerDomain = hostname;

    setRequestContext('owner', safeOwner);
    setRequestContext('ownerId', String(safeOwner._id));
    setRequestContext('tenantDb', tenantConnection);

    return next();
  } catch (err) {
    const statusCode = err?.statusCode || 503;
    return res.status(statusCode).json({
      success: false,
      message: err?.message || 'Unable to resolve tenant database connection.',
    });
  }
};

async function isRegisteredOrigin(origin) {
  const host = normalizeHostname(origin);
  if (!host) return false;
  const masterDomains = getConfiguredMasterDomains();
  if (masterDomains.has(host)) return true;
  const map = await getOwnerDomainMap();
  return Boolean(map.get(host));
}

module.exports = tenantMiddleware;
module.exports.normalizeHostname = normalizeHostname;
module.exports.invalidateOwnerLookupCache = invalidateOwnerLookupCache;
module.exports.sanitizeOwnerForRequest = sanitizeOwnerForRequest;
module.exports.isRegisteredOrigin = isRegisteredOrigin;
