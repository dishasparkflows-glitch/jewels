const express = require('express');
const router = express.Router();
const frontendController = require('./frontend.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { ROLES } = require('../../config/constants');

const adminOnly = [authenticate, authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN)];

router.get('/', frontendController.getAll);
router.get('/lookup', ...adminOnly, frontendController.getLookup);
router.get('/:id', ...adminOnly, frontendController.getOne);
router.post('/', ...adminOnly, frontendController.create);
router.put('/:id', ...adminOnly, frontendController.update);
router.patch('/:id', ...adminOnly, frontendController.update);
router.delete('/:id', ...adminOnly, frontendController.remove);

module.exports = router;
