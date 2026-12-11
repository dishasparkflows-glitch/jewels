const express = require('express');
const router = express.Router();
const sideDiamondPriceController = require('./sideDiamondPrice.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public or lookup
router.get('/lookup', sideDiamondPriceController.getLookup);
router.get('/', sideDiamondPriceController.getAll);
router.get('/:id', sideDiamondPriceController.getOne);

const rawWorkbookParser = express.raw({
  type: [
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
  ],
  limit: '10mb',
});

// Authenticated workbook import
router.post(
  '/import',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  rawWorkbookParser,
  sideDiamondPriceController.importExcel
);

// Bulk save endpoint (Admin only)
router.post('/bulk', authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), sideDiamondPriceController.bulkSave);

// Protected Admin endpoints
router.post(
  '/',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  sideDiamondPriceController.create
);

router.put(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  sideDiamondPriceController.update
);

router.delete(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  sideDiamondPriceController.delete
);

module.exports = router;
