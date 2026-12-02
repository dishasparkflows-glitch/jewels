const express = require('express');
const router = express.Router();
const newsletterController = require('./newsletter.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

const adminOnly = [authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN)];

// Public storefront endpoints
router.post('/subscribe', newsletterController.subscribe);
router.post('/unsubscribe', newsletterController.unsubscribe);

// Protected admin endpoints
router.get('/stats', ...adminOnly, newsletterController.getStats);
router.get('/export', ...adminOnly, newsletterController.exportCsv);
router.get('/', ...adminOnly, newsletterController.getAll);
router.get('/:id', ...adminOnly, newsletterController.getOne);
router.put('/:id', ...adminOnly, newsletterController.update);
router.post('/bulk-delete', ...adminOnly, newsletterController.bulkDelete);
router.delete('/:id', ...adminOnly, newsletterController.delete);

module.exports = router;
