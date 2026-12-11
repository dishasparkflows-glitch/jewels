const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const returnService = require('./return.service');

class ReturnController {
  // ------------------------------- create return request ----------------------------
  createReturn = catchAsync(async (req, res) => {
    const returnDoc = await returnService.createReturn(req.body, req.user);
    return ApiResponse.created(res, returnDoc, 'Return request submitted successfully');
  });

  // ------------------------------- get all returns ----------------------------
  getAllReturns = catchAsync(async (req, res) => {
    const result = await returnService.getAllReturns(req.query);
    return ApiResponse.paginated(res, result.items, result.pagination, 'Returns retrieved successfully');
  });

  // ------------------------------- get my returns ----------------------------
  getMyReturns = catchAsync(async (req, res) => {
    const result = await returnService.getMyReturns(req.user._id, req.query);
    return ApiResponse.paginated(res, result.items, result.pagination, 'My returns retrieved successfully');
  });

  // ------------------------------- get return by id ----------------------------
  getReturnById = catchAsync(async (req, res) => {
    const returnDoc = await returnService.getReturnById(req.params.id, req.user);
    return ApiResponse.success(res, returnDoc, 'Return details retrieved');
  });

  // ------------------------------- update return status ----------------------------
  updateReturnStatus = catchAsync(async (req, res) => {
    const returnDoc = await returnService.updateReturnStatus(req.params.id, req.body);
    return ApiResponse.success(res, returnDoc, 'Return status updated');
  });

  // ------------------------------- cancel return request ----------------------------
  cancelReturn = catchAsync(async (req, res) => {
    const returnDoc = await returnService.cancelReturn(req.params.id, req.user);
    return ApiResponse.success(res, returnDoc, 'Return request cancelled');
  });

  // ------------------------------- delete return ----------------------------
  deleteReturn = catchAsync(async (req, res) => {
    const result = await returnService.deleteReturn(req.params.id, req.user?._id);
    return ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- bulk delete returns ----------------------------
  bulkDeleteReturns = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await returnService.bulkDeleteReturns(ids, req.user?._id);
    return ApiResponse.success(res, result, result.message);
  });
}

module.exports = new ReturnController();
