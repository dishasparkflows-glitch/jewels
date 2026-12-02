const express = require('express');
const router = express.Router();
const seasonalEffectController = require('./seasonalEffect.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public / Settings lookup
router.get('/lookup', seasonalEffectController.getLookup);
router.get('/', seasonalEffectController.getAll);
router.get('/:id', seasonalEffectController.getOne);

// Protected Admin endpoints
router.post(
  '/',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  seasonalEffectController.create
);

router.put(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  seasonalEffectController.update
);

router.patch(
  '/:id/toggle-status',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  seasonalEffectController.toggleStatus
);

router.post(
  '/bulk-delete',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  seasonalEffectController.bulkDelete
);

router.delete(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  seasonalEffectController.delete
);

module.exports = router;
