const settingService = require('./setting.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const redisClient = require('../../utils/redisClient');

class SettingController {
  // ------------------------------- get settings ----------------------------
  getSettings = catchAsync(async (req, res) => {
    const settings = await settingService.getSettings();
    ApiResponse.success(res, settings, 'System settings retrieved successfully');
  });

  // ------------------------------- get setting lookup ----------------------------
  getLookup = catchAsync(async (_req, res) => {
    const settings = await settingService.getLookup();
    ApiResponse.success(res, settings, 'Storefront setting lookup retrieved successfully');
  });

  // ------------------------------- update settings ----------------------------
  updateSettings = catchAsync(async (req, res) => {
    const settings = await settingService.updateSettings(req.body);
    await redisClient.deleteByPattern('settings:*');
    ApiResponse.success(res, settings, 'System settings updated successfully');
  });
}

module.exports = new SettingController();
