const seasonalEffectService = require('./seasonalEffect.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const redisClient = require('../../utils/redisClient');
const { CACHE_TTL } = require('../../config/constants');

class SeasonalEffectController {
  // ------------------------------- create seasonal effect ----------------------------
  create = catchAsync(async (req, res) => {
    const item = await seasonalEffectService.create(req.body);
    await redisClient.deleteByPattern('seasonal-effects:*');
    ApiResponse.created(res, item, 'Seasonal effect created successfully');
  });

  // ------------------------------- get all seasonal effects ----------------------------
  getAll = catchAsync(async (req, res) => {
    const { items, pagination, stats } = await seasonalEffectService.getAll(req.query);
    res.status(200).json({
      success: true,
      message: 'Seasonal effects retrieved successfully',
      data: items,
      pagination,
      stats,
    });
  });

  // ------------------------------- get seasonal effect lookup ----------------------------
  getLookup = catchAsync(async (req, res) => {
    const cacheKey = `seasonal-effects:lookup:${Object.keys(req.query || {}).length ? JSON.stringify(req.query) : 'active'}`;
    const items = await redisClient.getOrSet(cacheKey, CACHE_TTL, () =>
      seasonalEffectService.getLookup(req.query)
    );
    ApiResponse.success(res, items, 'Seasonal effect lookup retrieved');
  });

  // ------------------------------- get single seasonal effect ----------------------------
  getOne = catchAsync(async (req, res) => {
    const item = await seasonalEffectService.getOne(req.params.id);
    ApiResponse.success(res, item, 'Seasonal effect retrieved successfully');
  });

  // ------------------------------- update seasonal effect ----------------------------
  update = catchAsync(async (req, res) => {
    const item = await seasonalEffectService.update(req.params.id, req.body);
    await redisClient.deleteByPattern('seasonal-effects:*');
    ApiResponse.success(res, item, 'Seasonal effect updated successfully');
  });

  // ------------------------------- toggle seasonal effect status ----------------------------
  toggleStatus = catchAsync(async (req, res) => {
    const item = await seasonalEffectService.toggleStatus(req.params.id);
    await redisClient.deleteByPattern('seasonal-effects:*');
    ApiResponse.success(
      res,
      item,
      `Seasonal effect ${item.status === 'active' ? 'activated' : 'deactivated'} successfully`
    );
  });

  // ------------------------------- delete seasonal effect ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await seasonalEffectService.delete(req.params.id);
    await redisClient.deleteByPattern('seasonal-effects:*');
    ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- bulk delete seasonal effects ----------------------------
  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await seasonalEffectService.bulkDelete(ids);
    await redisClient.deleteByPattern('seasonal-effects:*');
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new SeasonalEffectController();
