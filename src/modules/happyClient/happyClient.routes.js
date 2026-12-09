const express = require('express');
const router = express.Router();
const happyClientController = require('./happyClient.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public storefront lookup
router.get('/lookup', happyClientController.getLookup);
router.get('/', happyClientController.getAll);
router.get('/:id', happyClientController.getOne);

// Protected Admin endpoints
router.post(
  '/',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.create
);

router.post(
  '/bulk',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.bulkCreate
);

router.put(
  '/reorder',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.reorder
);

router.put(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.update
);

router.patch(
  '/:id/toggle-status',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.toggleStatus
);

router.post(
  '/bulk-delete',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.bulkDelete
);

router.delete(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  happyClientController.delete
);

module.exports = router;
