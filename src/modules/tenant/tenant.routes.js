const express = require('express');
const router = express.Router();
const tenantController = require('./tenant.controller');
const { authenticate, authorize, optionalAuth } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

// Public/Client module discovery & access lookup
router.get('/modules', tenantController.getModules);
router.get('/access', optionalAuth, tenantController.getAccess);

// Admin-protected endpoints
router.use(authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN));

router.get('/lookup', tenantController.getLookup);
router.get('/', tenantController.getAll);
router.get('/:id', tenantController.getOne);
router.post('/', tenantController.create);
router.put('/:id', tenantController.update);
router.get('/:id/seed-preview', tenantController.getSeedPreview);
router.post('/:id/seed-data', tenantController.seedData);
router.post('/bulk-delete', tenantController.bulkDelete);
router.delete('/:id', tenantController.delete);

module.exports = router;
