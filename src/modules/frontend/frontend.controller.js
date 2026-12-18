const frontendService = require('./frontend.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class FrontendController {
  getAll = catchAsync(async (req, res) => {
    const items = await frontendService.getAll(req.query);
    ApiResponse.success(res, items, 'Frontends retrieved successfully');
  });

  getLookup = catchAsync(async (req, res) => {
    const items = await frontendService.getAll({ status: 'active' });
    ApiResponse.success(res, items, 'Frontends lookup retrieved successfully');
  });

  getOne = catchAsync(async (req, res) => {
    const item = await frontendService.getById(req.params.id);
    ApiResponse.success(res, item, 'Frontend retrieved successfully');
  });

  create = catchAsync(async (req, res) => {
    const item = await frontendService.create(req.body);
    ApiResponse.created(res, item, 'Frontend design created successfully');
  });

  update = catchAsync(async (req, res) => {
    const item = await frontendService.update(req.params.id, req.body);
    ApiResponse.success(res, item, 'Frontend design updated successfully');
  });

  remove = catchAsync(async (req, res) => {
    const result = await frontendService.delete(req.params.id);
    ApiResponse.success(res, result, 'Frontend design deleted successfully');
  });
}

module.exports = new FrontendController();
