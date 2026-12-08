const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const commonService = require('./common.service');

class CommonController {
  // GET /api/common/bootstrap
  getBootstrap = catchAsync(async (req, res) => {
    const data = await commonService.getBootstrapData(req);
    ApiResponse.success(res, data, 'Storefront bootstrap data retrieved successfully');
  });

  // GET /api/common/revision (lightweight check: ~100 bytes)
  getRevision = catchAsync(async (_req, res) => {
    const data = await commonService.getRevision();
    ApiResponse.success(res, data, 'Storefront revision retrieved successfully');
  });

  // GET /api/common/next-order?table=<name>
  getNextOrder = catchAsync(async (req, res) => {
    const table = req.query?.table || req.query?.model || '';
    const data = await commonService.getNextOrder(table, req.query);
    ApiResponse.success(res, data, 'Next order retrieved successfully');
  });
}

module.exports = new CommonController();
