const happyClientService = require('./happyClient.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const redisClient = require('../../utils/redisClient');
const { CACHE_TTL } = require('../../config/constants');

class HappyClientController {
  create = catchAsync(async (req, res) => {
    const item = await happyClientService.create(req.body);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.created(res, item, 'Happy client photo created successfully');
  });

  bulkCreate = catchAsync(async (req, res) => {
    const items = req.body?.items || req.body;
    const created = await happyClientService.bulkCreate(items);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.created(
      res,
      created,
      `${created.length} happy client photo${created.length === 1 ? '' : 's'} uploaded successfully`
    );
  });

  getAll = catchAsync(async (req, res) => {
    const { items, pagination, stats } = await happyClientService.getAll(req.query);
    res.status(200).json({
      success: true,
      message: 'Happy client photos retrieved successfully',
      data: items,
      pagination,
      stats,
    });
  });

  getLookup = catchAsync(async (req, res) => {
    const cacheKey = `happy-clients:lookup:${Object.keys(req.query || {}).length ? JSON.stringify(req.query) : 'active'}`;
    const items = await redisClient.getOrSet(cacheKey, CACHE_TTL, () =>
      happyClientService.getLookup(req.query)
    );
    ApiResponse.success(res, items, 'Happy client lookup retrieved');
  });

  getOne = catchAsync(async (req, res) => {
    const item = await happyClientService.getOne(req.params.id);
    ApiResponse.success(res, item, 'Happy client photo retrieved successfully');
  });

  update = catchAsync(async (req, res) => {
    const item = await happyClientService.update(req.params.id, req.body);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.success(res, item, 'Happy client photo updated successfully');
  });

  toggleStatus = catchAsync(async (req, res) => {
    const item = await happyClientService.toggleStatus(req.params.id);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.success(
      res,
      item,
      `Happy client photo ${item.status === 'active' ? 'activated' : 'deactivated'} successfully`
    );
  });

  reorder = catchAsync(async (req, res) => {
    const result = await happyClientService.reorder(req.body?.items || []);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.success(res, result, result.message);
  });

  delete = catchAsync(async (req, res) => {
    const result = await happyClientService.delete(req.params.id);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.success(res, result, result.message);
  });

  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await happyClientService.bulkDelete(ids);
    await redisClient.deleteByPattern('happy-clients:*');
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new HappyClientController();
