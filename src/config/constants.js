const env = require('./env');

module.exports = {
  ...env,

  // Roles & Permissions
  ROLES: {
    SUPER_ADMIN: 'super_admin',
    ADMIN: 'admin',
    USER: 'user',
  },

  // Pagination Defaults
  PAGINATION: {
    DEFAULT_PAGE: 1,
    DEFAULT_LIMIT: 10,
    MAX_LIMIT: 100,
  },

  // Cache
  CACHE_TTL: 86400, // 24 hours in seconds

  // Shiprocket API
  SHIPROCKET_API: {
    BASE_URL: 'https://apiv2.shiprocket.in/v1/external',
    ENDPOINTS: {
      AUTH_LOGIN: '/auth/login',
      COURIER_SERVICEABILITY: '/courier/serviceability/',
      CREATE_ORDER_ADHOC: '/orders/create/adhoc',
      ASSIGN_AWB: '/courier/assign/awb',
      GENERATE_LABEL: '/courier/generate/label',
      GENERATE_PICKUP: '/courier/generate/pickup',
      GENERATE_MANIFEST: '/manifests/generate',
      TRACK_AWB: '/courier/track/awb',
      CANCEL_SHIPMENT_AWBS: '/orders/cancel/shipment/awbs',
      CREATE_RETURN_ORDER: '/orders/create/return',
    },
  },
};
