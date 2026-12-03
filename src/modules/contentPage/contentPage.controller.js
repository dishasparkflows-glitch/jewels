const contentPageService = require('./contentPage.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');

class ContentPageController {
  // ------------------------------- create content page ----------------------------
  create = catchAsync(async (req, res) => {
    await contentPageService.create(req.body);
    ApiResponse.created(res, null, 'Content page created successfully');
  });

  // ------------------------------- get public content pages ----------------------------
  getPublic = catchAsync(async (req, res) => {
    const pages = await contentPageService.getPublic(req.query);
    ApiResponse.success(res, pages, 'Content pages retrieved successfully');
  });

  // ------------------------------- get all content pages ----------------------------
  getAll = catchAsync(async (req, res) => {
    const pages = await contentPageService.getAll(req.query);
    ApiResponse.success(res, pages, 'Content pages retrieved successfully');
  });

  // ------------------------------- get single content page ----------------------------
  getOne = catchAsync(async (req, res) => {
    const page = await contentPageService.getOne(req.params.id);
    ApiResponse.success(res, page, 'Content page retrieved successfully');
  });

  // ------------------------------- get content page by slug ----------------------------
  getBySlug = catchAsync(async (req, res) => {
    const page = await contentPageService.getBySlug(req.params.slug);
    ApiResponse.success(res, page, 'Content page retrieved successfully');
  });

  // ------------------------------- update content page ----------------------------
  update = catchAsync(async (req, res) => {
    await contentPageService.update(req.params.id, req.body);
    ApiResponse.success(res, null, 'Content page updated successfully');
  });

  // ------------------------------- delete content page ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await contentPageService.delete(req.params.id);
    ApiResponse.success(res, null, result.message);
  });

  // ------------------------------- bulk delete content pages ----------------------------
  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await contentPageService.bulkDelete(ids);
    ApiResponse.success(res, result, result.message);
  });
}

module.exports = new ContentPageController();
