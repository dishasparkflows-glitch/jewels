const frontendService = require('./frontend.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class FrontendController {
  getAll = catchAsync(async (req, res) => {
    const items = await frontendService.getAll(req.query);
    ApiResponse.success(res, items, 'Frontends retrieved successfully');
  });
}

module.exports = new FrontendController();
