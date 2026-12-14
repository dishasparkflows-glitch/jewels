const ornateService = require('./ornate.service');
const ornateCron = require('./ornate.cron');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const { invalidateCaches } = require('../../utils/storefrontCache');

class OrnateController {
  // ------------------------------- test ornate connection ----------------------------
  testConnection = catchAsync(async (req, res) => {
    const result = await ornateService.testOrnateConnection();
    if (result.success) {
      ApiResponse.success(res, result, result.message);
    } else {
      ApiResponse.error(res, result.error, 502, result);
    }
  });

  // ------------------------------- get ornate sync status ----------------------------
  getStatus = catchAsync(async (req, res) => {
    const status = await ornateCron.getOrnateSyncStatus();
    const imageSync = ornateService.getImageSyncStatus();
    ApiResponse.success(res, { ...status, imageSync }, 'Ornate sync status retrieved');
  });

  // ------------------------------- trigger ornate full sync ----------------------------
  triggerFullSync = catchAsync(async (req, res) => {
    const result = await ornateCron.triggerOrnateSync('manual_admin_request', req.user?._id);
    if (result.skipped) {
      return ApiResponse.success(res, result, 'Sync already in progress');
    }
    if (result.success) {
      invalidateCaches('bootstrap', 'filters');
      ApiResponse.success(res, result.result, 'Ornate Full Sync completed successfully');
    } else {
      res.status(500).json({ success: false, message: result.error, data: result.result });
    }
  });

  // ------------------------------- sync ornate labels ----------------------------
  syncLabels = catchAsync(async (req, res) => {
    const { sessionId, categories, productIds } = req.body || {};
    const options = (categories || productIds) ? { categories, productIds } : null;
    const result = await ornateService.syncOrnateLabels(sessionId, options, req.user?._id);
    if (!result.success) return res.status(500).json({ success: false, message: 'Ornate label sync failed for one or more records', data: result });
    invalidateCaches('bootstrap', 'filters');
    const msg = result.queuedImagesCount > 0
      ? `Successfully synced ${result.count || 0} products from Ornate ERP (${result.queuedImagesCount} images syncing in background)`
      : `Successfully synced ${result.count || 0} products from Ornate ERP`;
    ApiResponse.success(res, result, msg);
  });

  // ------------------------------- sync ornate sold labels ----------------------------
  syncSold = catchAsync(async (req, res) => {
    const result = await ornateService.syncOrnateSoldLabels(undefined, req.user?._id);
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, result, result.message || 'Sold labels sync complete');
  });

  // ------------------------------- sync specific sold labels ----------------------------
  syncSelectedSold = catchAsync(async (req, res) => {
    const { productIds } = req.body || {};
    const result = await ornateService.syncSpecificSoldLabels(productIds, req.user?._id);
    invalidateCaches('bootstrap', 'filters');
    ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- sync ornate metal rates ----------------------------
  syncMetalRates = catchAsync(async (req, res) => {
    const result = await ornateService.syncOrnateMetalRateChanges(req.user?._id);
    if (!result.success) return res.status(500).json({ success: false, message: 'Ornate metal rate sync failed for one or more records', data: result });
    ApiResponse.success(res, result, `Updated metal rates for ${result.count || 0} products`);
  });

  // ------------------------------- apply markup from Ornate TodaysSalesValue ----------------------------
  applyMarkupPrices = catchAsync(async (req, res) => {
    const {
      markupPercentage,
      mrpMarkupPercentage,
      overwriteExistingMrpMarkup = false,
      productIds = [],
      groupIds = [],
      previewOnly = false,
    } = req.body || {};

    const parsedMarkup = Number(markupPercentage);
    if (
      markupPercentage === undefined ||
      markupPercentage === null ||
      markupPercentage === '' ||
      !Number.isFinite(parsedMarkup) ||
      parsedMarkup < 0 ||
      parsedMarkup > 1000
    ) {
      return ApiResponse.error(
        res,
        'Please provide a valid markup percentage between 0 and 1000',
        400
      );
    }

    const hasExplicitMrpMarkup =
      mrpMarkupPercentage !== undefined &&
      mrpMarkupPercentage !== null &&
      mrpMarkupPercentage !== '';
    const parsedMrpMarkup = hasExplicitMrpMarkup ? Number(mrpMarkupPercentage) : undefined;
    if (
      hasExplicitMrpMarkup &&
      (!Number.isFinite(parsedMrpMarkup) || parsedMrpMarkup < 0 || parsedMrpMarkup > 1000)
    ) {
      return ApiResponse.error(
        res,
        'Please provide a valid MRP markup percentage between 0 and 1000',
        400
      );
    }

    const result = await ornateService.applyOrnateMarkupPrices(
      {
        markupPercentage: parsedMarkup,
        mrpMarkupPercentage: parsedMrpMarkup,
        overwriteExistingMrpMarkup: Boolean(overwriteExistingMrpMarkup),
        productIds: Array.isArray(productIds) ? productIds : [],
        groupIds: Array.isArray(groupIds) ? groupIds : [],
        previewOnly: Boolean(previewOnly),
      },
      req.user?._id
    );

    const msg = previewOnly
      ? `Preview ready: ${result.matchedCount} matched Ornate product(s)`
      : `Updated prices with ${parsedMarkup}% markup${
          hasExplicitMrpMarkup ? ` & ${parsedMrpMarkup}% MRP markup` : ''
        } for ${result.updatedCount} Ornate product(s)`;

    ApiResponse.success(res, result, msg);
  });

  // ------------------------------- get ornate erp categories ----------------------------
  getCategories = catchAsync(async (req, res) => {
    const result = await ornateService.getOrnateErpCategories();
    ApiResponse.success(res, result, 'Ornate ERP categories retrieved');
  });

  // ------------------------------- get ornate erp sold labels ----------------------------
  getSoldLabels = catchAsync(async (req, res) => {
    const result = await ornateService.getOrnateErpSoldLabels();
    ApiResponse.success(res, result, 'Ornate ERP sold items retrieved');
  });
}

module.exports = new OrnateController();
