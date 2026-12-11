const diamondService = require('./diamond.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class DiamondController {
  // ------------------------------- create diamond ----------------------------
  create = catchAsync(async (req, res) => {
    const item = await diamondService.create(req.body);
    ApiResponse.created(res, item, 'Diamond created successfully');
  });

  bulkCreate = catchAsync(async (req, res) => {
    const items = req.body.items || req.body.diamonds || req.body;
    const result = await diamondService.bulkCreate(items);
    ApiResponse.created(res, result, `Successfully processed diamond variants`);
  });

  validate = catchAsync(async (req, res) => {
    const diamonds = req.body.diamonds || req.body.items || req.body;
    const result = await diamondService.validate(diamonds);
    ApiResponse.success(res, result, 'Diamond validation completed');
  });

  // ------------------------------- get all diamonds ----------------------------

  getAll = catchAsync(async (req, res) => {
    const { items, pagination } = await diamondService.getAll(req.query);
    ApiResponse.paginated(
      res,
      items,
      pagination,
      'Diamonds retrieved successfully'
    );
  });

  // ------------------------------- get diamond lookup ----------------------------

  getLookup = catchAsync(async (req, res) => {
    const items = await diamondService.getLookup(req.query);
    ApiResponse.success(res, items, 'Diamond lookup list retrieved');
  });

  // ------------------------------- get diamond masters (diamond-only combined api) ----------------------------

  getDiamondMasters = catchAsync(async (req, res) => {
    const masters = await diamondService.getDiamondMasters();
    ApiResponse.success(res, masters, 'Diamond masters retrieved successfully');
  });

  // ------------------------------- get diamond options & attributes (combined api) ----------------------------

  getDiamondOptions = catchAsync(async (req, res) => {
    const options = await diamondService.getDiamondOptions();
    ApiResponse.success(res, options, 'Diamond options and attributes retrieved successfully');
  });

  getBySku = catchAsync(async (req, res) => {
    const item = await diamondService.getBySku(req.params.sku);
    ApiResponse.success(res, item, 'Diamond retrieved successfully');
  });

  // ------------------------------- get one diamond ----------------------------

  getOne = catchAsync(async (req, res) => {
    const item = await diamondService.getOne(req.params.id);
    ApiResponse.success(res, item, 'Diamond retrieved successfully');
  });

  // ------------------------------- update diamond ----------------------------

  update = catchAsync(async (req, res) => {
    const item = await diamondService.update(req.params.id, req.body);
    ApiResponse.success(res, item, 'Diamond updated successfully');
  });

  // ------------------------------- delete diamond ----------------------------

  delete = catchAsync(async (req, res) => {
    const result = await diamondService.delete(req.params.id);
    ApiResponse.success(res, { id: result.id }, result.message);
  });

  // ------------------------------- bulk delete diamonds ----------------------------

  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await diamondService.bulkDelete(ids);
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new DiamondController();
