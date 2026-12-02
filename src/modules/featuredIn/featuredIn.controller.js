const featuredInService = require('./featuredIn.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const redisClient = require('../../utils/redisClient');
const { CACHE_TTL } = require('../../config/constants');

class FeaturedInController {
  // ------------------------------- create featured in ----------------------------
  create = catchAsync(async (req, res) => {
    const item = await featuredInService.create(req.body);
    await redisClient.deleteByPattern('featured-in:*');
    ApiResponse.created(res, item, 'Featured In logo created successfully');
  });

  // ------------------------------- get all featured in ----------------------------
  getAll = catchAsync(async (req, res) => {
    const { items, pagination, stats } = await featuredInService.getAll(req.query);
    res.status(200).json({
      success: true,
      message: 'Featured In entries retrieved successfully',
      data: items,
      pagination,
      stats,
    });
  });

  // ------------------------------- get featured in lookup ----------------------------
  getLookup = catchAsync(async (req, res) => {
    const cacheKey = `featured-in:lookup:${Object.keys(req.query || {}).length ? JSON.stringify(req.query) : 'active'}`;
    const items = await redisClient.getOrSet(cacheKey, CACHE_TTL, () =>
      featuredInService.getLookup(req.query)
    );
    ApiResponse.success(res, items, 'Featured In lookup retrieved');
  });

  // ------------------------------- get single featured in ----------------------------
  getOne = catchAsync(async (req, res) => {
    const item = await featuredInService.getOne(req.params.id);
    ApiResponse.success(res, item, 'Featured In entry retrieved successfully');
  });

  // ------------------------------- update featured in ----------------------------
  update = catchAsync(async (req, res) => {
    const item = await featuredInService.update(req.params.id, req.body);
    await redisClient.deleteByPattern('featured-in:*');
    ApiResponse.success(res, item, 'Featured In entry updated successfully');
  });

  // ------------------------------- toggle featured in status ----------------------------
  toggleStatus = catchAsync(async (req, res) => {
    const item = await featuredInService.toggleStatus(req.params.id);
    await redisClient.deleteByPattern('featured-in:*');
    ApiResponse.success(
      res,
      item,
      `Featured In entry ${item.status === 'active' ? 'activated' : 'deactivated'} successfully`
    );
  });

  // ------------------------------- delete featured in ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await featuredInService.delete(req.params.id);
    await redisClient.deleteByPattern('featured-in:*');
    ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- bulk delete featured in ----------------------------
  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await featuredInService.bulkDelete(ids);
    await redisClient.deleteByPattern('featured-in:*');
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new FeaturedInController();
