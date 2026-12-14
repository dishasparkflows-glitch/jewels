const settingService = require('./setting.service');
const commonService = require('../common/common.service');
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
    await commonService.bumpRevision();
    ApiResponse.success(res, settings, 'System settings updated successfully');
  });

  // ------------------------------- unlock encrypted credentials ----------------------------
  unlockCredentials = catchAsync(async (req, res) => {
    const result = await settingService.unlockCredentialsVault(req.body?.adminSecret);
    ApiResponse.success(res, result, 'Encrypted credentials vault unlocked');
  });

  // ------------------------------- update encrypted credentials ----------------------------
  updateCredentials = catchAsync(async (req, res) => {
    const result = await settingService.updateEncryptedCredentials({
      adminSecret: req.body?.adminSecret,
      vault: req.body?.vault,
    });
    await redisClient.deleteByPattern('settings:*');
    await commonService.bumpRevision();
    ApiResponse.success(res, result, 'Credentials encrypted and saved successfully');
  });
}

module.exports = new SettingController();
