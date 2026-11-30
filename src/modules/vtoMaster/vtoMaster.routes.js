const express = require('express');
const router = express.Router();
const vtoMasterController = require('./vtoMaster.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public or storefront lookup
router.get('/lookup', vtoMasterController.getLookup);
router.get('/', vtoMasterController.getAll);

// Protected Admin endpoints
router.post(
  '/',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  vtoMasterController.create
);

router.put(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  vtoMasterController.update
);

module.exports = router;
