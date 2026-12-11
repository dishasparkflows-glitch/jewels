const express = require('express');
const router = express.Router();
const centerDiamondPriceController = require('./centerDiamondPrice.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public / lookup endpoints
router.get('/lookup', centerDiamondPriceController.getLookup);
router.get('/', centerDiamondPriceController.getAll);
router.get('/:id', centerDiamondPriceController.getOne);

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
  centerDiamondPriceController.importExcel
);

// Bulk save endpoint (Admin only)
router.post('/bulk', authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), centerDiamondPriceController.bulkSave);

// Protected Admin endpoints
router.post(
  '/',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  centerDiamondPriceController.create
);

router.put(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  centerDiamondPriceController.update
);

router.delete(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  centerDiamondPriceController.delete
);

module.exports = router;
