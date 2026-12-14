const productGroupService = require('./productGroup.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const { invalidateCaches } = require('../../utils/storefrontCache');

class ProductGroupController {
  getTabCounts = catchAsync(async (req, res) => {
    const counts = await productGroupService.getTabCounts();
    ApiResponse.success(res, counts, 'Tab counts retrieved successfully');
  });

    // ------------------------------- get all product groups ----------------------------
  getAll = catchAsync(async (req, res) => {
    const { items, pagination } = await productGroupService.getGroups(req.query);
    ApiResponse.paginated(res, items, pagination, 'Product groups retrieved successfully');
  });

  getSummary = catchAsync(async (req, res) => {
    const { items, pagination } = await productGroupService.getGroupsSummary(req.query);
    ApiResponse.paginated(res, items, pagination, 'Product groups summary retrieved successfully');
  });

    // ------------------------------- get single product group ----------------------------
  getOne = catchAsync(async (req, res) => {
    const group = await productGroupService.getGroupById(req.params.id);
    ApiResponse.success(res, group, 'Product group retrieved successfully');
  });

    // ------------------------------- create product group ----------------------------
  create = catchAsync(async (req, res) => {
    await productGroupService.createGroup(req.body, req.user?._id);
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.created(res, null, 'Product group created successfully');
  });

    // ------------------------------- update product group ----------------------------
  update = catchAsync(async (req, res) => {
    await productGroupService.updateGroup(req.params.id, req.body, req.user?._id);
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, 'Product group updated successfully');
  });

    // ------------------------------- delete product group ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await productGroupService.deleteGroup(req.params.id, req.user?._id);
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, { id: result.id, hardDeleted: result.hardDeleted }, result.message);
  });

  addProducts = catchAsync(async (req, res) => {
    const group = await productGroupService.addProducts(
      req.params.id,
      req.body.productIds,
      req.user?._id
    );
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, group, 'Products added to group successfully');
  });

  removeProduct = catchAsync(async (req, res) => {
    const group = await productGroupService.removeProduct(
      req.params.id,
      req.params.productId,
      req.user?._id
    );
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, group, 'Product removed from group successfully');
  });

  moveProducts = catchAsync(async (req, res) => {
    const result = await productGroupService.moveProducts({
      sourceGroupId: req.params.id,
      targetGroupId: req.body.targetGroupId,
      newGroupName: req.body.newGroupName,
      productIds: req.body.productIds,
      splitIndividual: Boolean(req.body.splitIndividual),
      userId: req.user?._id,
    });
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, result.message);
  });

  bulkSplitIndividual = catchAsync(async (req, res) => {
    const result = await productGroupService.splitProductsIntoIndividualGroups({
      sourceGroupId: req.body.sourceGroupId || null,
      productIds: req.body.productIds,
      userId: req.user?._id,
    });
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, result.message);
  });

  bulkApprove = catchAsync(async (req, res) => {
    const result = await productGroupService.bulkApproveGroups(
      req.body.groupIds,
      req.user?._id
    );
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, result.message);
  });

    approveGroup = catchAsync(async (req, res) => {
    const result = await productGroupService.approveGroup(
      req.params.id,
      req.body.productIds,
      req.user?._id
    );
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, result.message);
  });

  draftGroup = catchAsync(async (req, res) => {
    const result = await productGroupService.draftGroup(
      req.params.id,
      req.body.productIds,
      req.user?._id
    );
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, result.message);
  });


  getUngrouped = catchAsync(async (req, res) => {
    const { items, pagination } = await productGroupService.getUngroupedProducts(req.query);
    ApiResponse.paginated(res, items, pagination, 'Ungrouped products retrieved successfully');
  });

  previewSync = catchAsync(async (req, res) => {
    const preview = await productGroupService.previewSync({
      groupId: req.params.id,
      sourceProductId: req.body.sourceProductId,
      targetProductIds: req.body.targetProductIds,
      fields: req.body.fields,
    });
    ApiResponse.success(res, preview, 'Sync preview generated successfully');
  });

  executeSync = catchAsync(async (req, res) => {
    const result = await productGroupService.executeSync({
      groupId: req.params.id,
      sourceProductId: req.body.sourceProductId,
      targetProductIds: req.body.targetProductIds,
      fields: req.body.fields,
      userId: req.user?._id,
    });
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, null, result.message);
  });
}

module.exports = new ProductGroupController();
