const mongoose = require('mongoose');
const { decodeTokenFromRequest } = require('./auth.middleware');
const Tenant = require('../modules/tenant/tenant.model');
const moduleService = require('../modules/module/module.service');
const { getModulesForApiPath } = require('../modules/tenant/tenant.modules');

// Endpoints that are always reachable regardless of tenant module selection
const ALWAYS_ALLOWED_PREFIXES = ['/auth', '/otp', '/common', '/notifications', '/tenants/access', '/tenants/modules', '/modules'];

/**
 * Enforces tenant-level module access restrictions.
 * When `req.tenant` is resolved from domain, NEVER trusts frontend `x-tenant-id` headers.
 * On Master domain (`!req.tenant`), `x-tenant-id` preview is permitted only when authenticated.
 */
const moduleAccessMiddleware = async (req, res, next) => {
  try {
    const reqPath = '/' + String(req.path || '').replace(/^\/+/, '').toLowerCase();

    if (ALWAYS_ALLOWED_PREFIXES.some((p) => reqPath === p || reqPath.startsWith(`${p}/`))) {
      return next();
    }

    let tenant = req.tenant || null;
    let tenantId = tenant?._id ? String(tenant._id) : null;

    if (!tenantId) {
      const { decoded } = decodeTokenFromRequest(req);
      if (decoded?.tenantId) {
        tenantId = decoded.tenantId;
      } else if (decoded?.role === 'super_admin' && req.headers['x-tenant-id']) {
        tenantId = req.headers['x-tenant-id'];
      }
    }

    if (!tenantId || !mongoose.Types.ObjectId.isValid(tenantId)) {
      const matchingLocalModules = getModulesForApiPath(reqPath);
      if (matchingLocalModules.length > 0) {
        const localAllowed = await moduleService.getLocalRestrictedModuleIds();
        if (Array.isArray(localAllowed)) {
          const allowedSet = new Set(localAllowed);
          const isPermitted = matchingLocalModules.some((modId) => allowedSet.has(modId));
          if (!isPermitted) {
            return res.status(403).json({
              success: false,
              message: 'Access denied. This module is currently inactive in this database.',
            });
          }
        }
      }
      return next();
    }

    if (!tenant) {
      tenant = await Tenant.findOne({ _id: tenantId, 'meta.deletedAt': null })
        .select('name status allowedModules')
        .lean();
    }

    if (!tenant || tenant.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Tenant portal is inactive or access is revoked.',
      });
    }

    // Tenant management endpoints themselves require Master domain + Super Admin (blocked for tenant contexts)
    if (reqPath === '/tenants' || reqPath.startsWith('/tenants/')) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Tenant accounts cannot manage system tenants.',
      });
    }

    const matchingModules = getModulesForApiPath(reqPath);
    if (matchingModules.length === 0) {
      return next();
    }

    const allowedSet = new Set(Array.isArray(tenant.allowedModules) ? tenant.allowedModules : []);
    const isPermitted = matchingModules.some((modId) => allowedSet.has(modId));

    if (!isPermitted) {
      return res.status(403).json({
        success: false,
        message: `Access denied. This module is not enabled for ${tenant.name}.`,
      });
    }

    req.tenantAccess = tenant;
    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = moduleAccessMiddleware;
