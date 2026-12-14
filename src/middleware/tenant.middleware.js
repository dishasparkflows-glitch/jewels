const mongoose = require('mongoose');
const Tenant = require('../modules/tenant/tenant.model');
require('../modules/frontend/frontend.model');
const env = require('../config/env');
const tenantDbManager = require('../db/tenantDbManager');
const { setRequestContext } = require('../utils/context');
const { decodeTokenFromRequest } = require('./auth.middleware');

const HOSTNAME_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const TENANT_LOOKUP_CACHE_TTL_MS = 30 * 1000;
let tenantDomainCache = {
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

function extractTenantDomains(websiteUrl = '') {
  return String(websiteUrl || '')
    .split(/[\s,;|\n]+/)
    .map((entry) => normalizeHostname(entry))
    .filter(Boolean);
}

function invalidateTenantLookupCache() {
  tenantDomainCache = {
    expiresAt: 0,
    byDomain: new Map(),
  };
}

async function getTenantDomainMap() {
  if (tenantDomainCache.expiresAt > Date.now() && tenantDomainCache.byDomain.size > 0) {
    return tenantDomainCache.byDomain;
  }

  const tenants = await Tenant.find({ 'meta.deletedAt': null })
    .populate('selectedFrontend', 'key name status')
    .lean();

  const map = new Map();
  for (const tenant of tenants) {
    const domains = extractTenantDomains(tenant.websiteUrl);
    for (const domain of domains) {
      if (!map.has(domain)) {
        map.set(domain, tenant);
      }
      const withoutWww = domain.replace(/^www\./, '');
      const withWww = domain.startsWith('www.') ? domain : `www.${domain}`;
      if (withoutWww !== domain && !map.has(withoutWww)) {
        map.set(withoutWww, tenant);
      }
      if (withWww !== domain && !map.has(withWww)) {
        map.set(withWww, tenant);
      }
    }
  }

  tenantDomainCache = {
    expiresAt: Date.now() + TENANT_LOOKUP_CACHE_TTL_MS,
    byDomain: map,
  };
  return map;
}

function sanitizeTenantForRequest(tenant) {
  if (!tenant) return null;
  return {
    _id: tenant._id,
    name: tenant.name,
    websiteUrl: tenant.websiteUrl,
    status: tenant.status,
    allowedModules: Array.isArray(tenant.allowedModules) ? tenant.allowedModules : [],
    selectedFrontend: tenant.selectedFrontend || null,
  };
}

function slugifyTenantKey(name = '') {
  return String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

function isMasterOnlyManagementPath(reqPath = '') {
  const p = '/' + String(reqPath || '').replace(/^\/+/, '').toLowerCase();
  if (p === '/frontends' || p.startsWith('/frontends/')) return true;
  if (p === '/tenants' || p === '/tenants/' || p === '/tenants/lookup' || p === '/tenants/bulk-delete') {
    return true;
  }
  if (/^\/tenants\/[a-f0-9]{24}(?:\/(?:seed-preview|seed-data))?$/.test(p)) {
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
function resolveIncomingHostname(req, tenantMap, masterDomains) {
  const hostHeaderRaw = req.hostname || req.headers?.host;
  const hostName = normalizeHostname(hostHeaderRaw);
  if (!hostName) {
    return { error: 'Invalid or malformed request hostname' };
  }

  if (tenantMap.has(hostName)) {
    return { hostname: hostName };
  }

  if (masterDomains.has(hostName)) {
    const originHeader = req.headers?.origin || req.headers?.referer || '';
    if (originHeader) {
      const originHost = normalizeHostname(originHeader);
      if (!originHost) {
        return { error: 'Invalid Origin header' };
      }
      if (!masterDomains.has(originHost) || tenantMap.has(originHost)) {
        return { hostname: originHost };
      }
    }
  }

  return { hostname: hostName };
}

/**
 * Multi-tenant Domain & Database Resolution Middleware.
 * Resolves tenant strictly from validated incoming domain (or authenticated super_admin x-tenant-id preview),
 * connects/reuses the tenant's isolated MongoDB pool, and binds `req.tenant` + `req.tenantDb`.
 */
const tenantMiddleware = async (req, res, next) => {
  try {
    const [tenantMap] = await Promise.all([getTenantDomainMap()]);
    const masterDomains = getConfiguredMasterDomains();

    const { hostname, error } = resolveIncomingHostname(req, tenantMap, masterDomains);
    if (error || !hostname) {
      return res.status(400).json({
        success: false,
        message: error || 'Invalid domain hostname.',
      });
    }

    let matchedTenant = tenantMap.get(hostname) || null;
    let isSuperAdminPreview = false;

    if (!matchedTenant) {
      if (masterDomains.has(hostname)) {
        const rawPreviewTenantId = String(req.headers?.['x-tenant-id'] || '').trim();
        if (
          rawPreviewTenantId &&
          mongoose.Types.ObjectId.isValid(rawPreviewTenantId) &&
          !isMasterOnlyManagementPath(req.path)
        ) {
          const { decoded, error: tokenErr } = decodeTokenFromRequest(req);
          const isAuthenticatedSuperAdmin = Boolean(
            !tokenErr && decoded?.role === 'super_admin' && !decoded?.tenantId
          );
          const allowLocalStorefrontPreview = env.NODE_ENV !== 'production';

          if (isAuthenticatedSuperAdmin || allowLocalStorefrontPreview) {
            const previewTenant = await Tenant.findOne({
              _id: rawPreviewTenantId,
              'meta.deletedAt': null,
            })
              .populate('selectedFrontend', 'key name status')
              .lean();

            if (!previewTenant) {
              return res.status(404).json({
                success: false,
                message: 'Preview tenant not found.',
              });
            }
            matchedTenant = previewTenant;
            isSuperAdminPreview = isAuthenticatedSuperAdmin;
          }
        }

        if (!matchedTenant) {
          req.tenant = null;
          req.tenantDb = null;
          req.tenantDomain = hostname;
          req.isSuperAdminPreview = false;
          return next();
        }
      } else {
        return res.status(404).json({
          success: false,
          message: `Domain "${hostname}" is not registered. Tenant access denied.`,
        });
      }
    }

    if (matchedTenant.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: `Access denied. Tenant "${matchedTenant.name}" is currently inactive.`,
      });
    }

    if (isMasterOnlyManagementPath(req.path)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Master tenant management endpoints are not accessible from tenant domains.',
      });
    }

    if (!matchedTenant.databaseUrl) {
      return res.status(500).json({
        success: false,
        message: 'Tenant database URL is missing for this tenant.',
      });
    }

    const tenantConnection = await tenantDbManager.getTenantConnection(matchedTenant);
    const safeTenant = sanitizeTenantForRequest(matchedTenant);

    req.tenant = safeTenant;
    req.tenantDb = tenantConnection;
    req.tenantDomain = hostname;
    req.isSuperAdminPreview = isSuperAdminPreview;

    setRequestContext('tenant', safeTenant);
    setRequestContext('tenantId', String(safeTenant._id));
    setRequestContext('tenantSlug', slugifyTenantKey(safeTenant.name));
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
  const map = await getTenantDomainMap();
  return Boolean(map.get(host));
}

module.exports = tenantMiddleware;
module.exports.normalizeHostname = normalizeHostname;
module.exports.invalidateTenantLookupCache = invalidateTenantLookupCache;
module.exports.sanitizeTenantForRequest = sanitizeTenantForRequest;
module.exports.isRegisteredOrigin = isRegisteredOrigin;
