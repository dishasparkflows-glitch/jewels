const express = require('express');
const router = express.Router();
const invoiceController = require('./invoice.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

router.use(authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN));

router.get('/defaults', invoiceController.getDefaults);
router.get('/', invoiceController.getAll);
router.post('/', invoiceController.create);
router.post('/bulk-delete', invoiceController.bulkDelete);
router.get('/:id/pdf', invoiceController.downloadPdf);
router.get('/:id', invoiceController.getOne);
router.put('/:id', invoiceController.update);
router.patch('/:id/status', invoiceController.updateStatus);
router.delete('/:id', invoiceController.delete);

module.exports = router;
