const newsletterService = require('./newsletter.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class NewsletterController {
  // ------------------------------- public subscribe ----------------------------
  subscribe = catchAsync(async (req, res) => {
    const result = await newsletterService.subscribe(req.body);
    if (result.alreadySubscribed) {
      return ApiResponse.success(res, result, result.message);
    }
    return ApiResponse.created(res, result, result.message);
  });

  // ------------------------------- public unsubscribe ----------------------------
  unsubscribe = catchAsync(async (req, res) => {
    const result = await newsletterService.unsubscribe(req.body);
    ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- admin get all ----------------------------
  getAll = catchAsync(async (req, res) => {
    const { items, pagination } = await newsletterService.getAll(req.query);
    ApiResponse.paginated(res, items, pagination, 'Newsletter subscribers retrieved successfully');
  });

  // ------------------------------- admin stats ----------------------------
  getStats = catchAsync(async (_req, res) => {
    const stats = await newsletterService.getStats();
    ApiResponse.success(res, stats, 'Newsletter stats retrieved successfully');
  });

  // ------------------------------- admin export csv ----------------------------
  exportCsv = catchAsync(async (req, res) => {
    const csv = await newsletterService.exportCsv(req.query);
    const filename = `newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csv);
  });

  // ------------------------------- admin get one ----------------------------
  getOne = catchAsync(async (req, res) => {
    const item = await newsletterService.getOne(req.params.id);
    ApiResponse.success(res, item, 'Newsletter subscriber retrieved successfully');
  });

  // ------------------------------- admin update ----------------------------
  update = catchAsync(async (req, res) => {
    const updated = await newsletterService.update(req.params.id, req.body);
    ApiResponse.success(res, updated, 'Newsletter subscriber updated successfully');
  });

  // ------------------------------- admin delete ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await newsletterService.delete(req.params.id);
    ApiResponse.success(res, null, result.message);
  });

  // ------------------------------- admin bulk delete ----------------------------
  bulkDelete = catchAsync(async (req, res) => {
    const { ids } = req.body;
    const result = await newsletterService.bulkDelete(ids);
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new NewsletterController();
