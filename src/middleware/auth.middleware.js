const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { JWT } = require('../config/constants');
const User = require('../modules/user/user.model');
const { setRequestContext, asyncLocalStorage } = require('../utils/context');

/**
 * Decodes the Bearer JWT from req.headers.authorization.
 */
function decodeTokenFromRequest(req) {
  const authHeader = req.headers?.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { hasToken: false, decoded: null, error: null };
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT.SECRET);
    return { hasToken: true, decoded, error: null };
  } catch (error) {
    return { hasToken: true, decoded: null, error };
  }
}

/**
 * Verifies whether a decoded JWT belongs to the active request's tenant context.
 * Prevents cross-tenant token reuse (e.g., Owner 1 token accessing Owner 2, or tenant token hitting Master).
 */
function validateTokenTenantBinding(req, decoded) {
  const tokenTenantId = decoded?.tenantId ? String(decoded.tenantId) : null;
  const reqTenantId = req.tenant?._id ? String(req.tenant._id) : null;

  if (req.isSuperAdminPreview) {
    if (decoded?.role === 'super_admin' && !tokenTenantId) {
      return { valid: true };
    }
    return {
      valid: false,
      statusCode: 403,
      message: 'Access denied. Only Master Super Admin accounts can preview tenant portals.',
    };
  }

  if (reqTenantId) {
    if (!tokenTenantId || tokenTenantId !== reqTenantId) {
      return {
        valid: false,
        statusCode: 403,
        message: 'Access denied. Authentication token does not belong to this domain.',
      };
    }
    return { valid: true };
  }

  // On Master domain, reject tenant-scoped tokens
  if (tokenTenantId) {
    return {
      valid: false,
      statusCode: 403,
      message: 'Access denied. Tenant authentication tokens cannot access Master platform APIs.',
    };
  }

  return { valid: true };
}

/**
 * Resolves the authenticated user from req.headers.authorization
 * using a lean User query on the active DB (tenant DB when resolved, Master DB otherwise).
 */
async function resolveUserFromHeader(req) {
  const { hasToken, decoded, error } = decodeTokenFromRequest(req);
  if (!hasToken) {
    return { statusCode: 401, message: 'Access denied. No token provided.', user: null, decoded: null };
  }
  if (error) {
    const msg = error.name === 'TokenExpiredError'
      ? 'Token expired. Please login again.'
      : 'Invalid token.';
    return { statusCode: 401, message: msg, user: null, decoded: null };
  }

  const tenantCheck = validateTokenTenantBinding(req, decoded);
  if (!tenantCheck.valid) {
    return { statusCode: tenantCheck.statusCode, message: tenantCheck.message, user: null, decoded };
  }

  const userQueryModel = req.isSuperAdminPreview
    ? (mongoose.connection.models?.User || User)
    : User;

  const user = await userQueryModel
    .findById(decoded.id)
    .select('-auth.password')
    .lean();
  if (!user) {
    return { statusCode: 401, message: 'Invalid token. User not found.', user: null, decoded };
  }
  if (req.isSuperAdminPreview && user.role !== 'super_admin') {
    return {
      statusCode: 403,
      message: 'Access denied. Tenant preview requires a Master Super Admin account.',
      user: null,
      decoded,
    };
  }
  if (req.tenant?._id && !req.isSuperAdminPreview && user.tenantId && String(user.tenantId) !== String(req.tenant._id)) {
    return {
      statusCode: 403,
      message: 'Access denied. User account does not belong to this tenant.',
      user: null,
      decoded,
    };
  }
  if (!user.isActive) {
    return { statusCode: 403, message: 'Account is deactivated. Contact admin.', user: null, decoded };
  }

  return { statusCode: 200, message: null, user, decoded };
}

function runWithUserContext(user, next) {
  if (asyncLocalStorage.getStore()) {
    setRequestContext('userId', user._id);
    return next();
  }
  return asyncLocalStorage.run(new Map([['userId', user._id]]), next);
}

// Authenticate JWT token from Authorization header
const authenticate = async (req, res, next) => {
  try {
    const { user, statusCode, message } = await resolveUserFromHeader(req);
    if (!user) {
      return res.status(statusCode).json({
        success: false,
        message,
      });
    }

    req.user = user;
    return runWithUserContext(user, next);
  } catch {
    return res.status(401).json({
      success: false,
      message: 'Invalid token.',
    });
  }
};

// Authorize by role(s)
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.',
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action.',
      });
    }

    next();
  };
};

// Optional JWT token authentication - rejects cross-tenant tokens explicitly, otherwise allows guests
const optionalAuth = async (req, res, next) => {
  try {
    const { hasToken, decoded, error } = decodeTokenFromRequest(req);
    if (hasToken && !error && decoded) {
      const tenantCheck = validateTokenTenantBinding(req, decoded);
      if (!tenantCheck.valid) {
        return res.status(tenantCheck.statusCode).json({
          success: false,
          message: tenantCheck.message,
        });
      }
    }

    const { user, statusCode, message } = await resolveUserFromHeader(req);
    if (!user && statusCode === 403) {
      return res.status(403).json({
        success: false,
        message,
      });
    }
    if (user) {
      req.user = user;
      return runWithUserContext(user, next);
    }
  } catch {
    // Ignore invalid/expired optional tokens so public guests continue cleanly
  }
  return next();
};

module.exports = {
  authenticate,
  authorize,
  optionalAuth,
  decodeTokenFromRequest,
  resolveUserFromHeader,
  validateTokenTenantBinding,
};
