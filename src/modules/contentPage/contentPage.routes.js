const express = require('express');
const router = express.Router();
const contentPageController = require('./contentPage.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public storefront endpoints
router.get('/slug/:slug', contentPageController.getBySlug);
router.get('/by-slug/:slug', contentPageController.getBySlug);
router.get('/public', contentPageController.getPublic);

// Read endpoints
router.get('/', contentPageController.getAll);
router.get('/:id', contentPageController.getOne);

// Protected admin endpoints
router.post(
  '/',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  contentPageController.create
);

router.post(
  '/bulk-delete',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  contentPageController.bulkDelete
);

router.put(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  contentPageController.update
);

router.delete(
  '/:id',
  authenticate,
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN),
  contentPageController.delete
);

module.exports = router;
