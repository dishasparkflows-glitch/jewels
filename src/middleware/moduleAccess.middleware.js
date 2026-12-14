const mongoose = require('mongoose');
const { decodeTokenFromRequest } = require('./auth.middleware');
const Owner = require('../modules/owner/owner.model');
const moduleService = require('../modules/module/module.service');
const { getModulesForApiPath } = require('../modules/owner/owner.modules');

// Endpoints that are always reachable regardless of owner module selection
const ALWAYS_ALLOWED_PREFIXES = ['/auth', '/otp', '/common', '/notifications', '/owners/access', '/owners/modules', '/modules'];

/**
 * Enforces owner-level module access restrictions.
 * When `req.owner` is resolved from domain, NEVER trusts frontend `x-owner-id` headers.
 * On Master domain (`!req.owner`), `x-owner-id` preview is permitted only when authenticated.
 */
const moduleAccessMiddleware = async (req, res, next) => {
  try {
    const reqPath = '/' + String(req.path || '').replace(/^\/+/, '').toLowerCase();

    if (ALWAYS_ALLOWED_PREFIXES.some((p) => reqPath === p || reqPath.startsWith(`${p}/`))) {
      return next();
    }

    let owner = req.owner || null;
    let ownerId = owner?._id ? String(owner._id) : null;

    if (!ownerId) {
      const { decoded } = decodeTokenFromRequest(req);
      if (decoded?.ownerId) {
        ownerId = decoded.ownerId;
      } else if (decoded?.role === 'super_admin' && req.headers['x-owner-id']) {
        ownerId = req.headers['x-owner-id'];
      }
    }

    if (!ownerId || !mongoose.Types.ObjectId.isValid(ownerId)) {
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

    if (!owner) {
      owner = await Owner.findOne({ _id: ownerId, 'meta.deletedAt': null })
        .select('name status allowedModules')
        .lean();
    }

    if (!owner || owner.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Client portal is inactive or access is revoked.',
      });
    }

    // Owners management endpoints themselves require Master domain + Super Admin (blocked for tenant contexts)
    if (reqPath === '/owners' || reqPath.startsWith('/owners/')) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Client accounts cannot manage system owners.',
      });
    }

    const matchingModules = getModulesForApiPath(reqPath);
    if (matchingModules.length === 0) {
      return next();
    }

    const allowedSet = new Set(Array.isArray(owner.allowedModules) ? owner.allowedModules : []);
    const isPermitted = matchingModules.some((modId) => allowedSet.has(modId));

    if (!isPermitted) {
      return res.status(403).json({
        success: false,
        message: `Access denied. This module is not enabled for ${owner.name}.`,
      });
    }

    req.ownerAccess = owner;
    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = moduleAccessMiddleware;
