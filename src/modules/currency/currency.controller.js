const currencyService = require('./currency.service');
const catchAsync = require('../../utils/catchAsync');
const ApiResponse = require('../../utils/ApiResponse');
const redisClient = require('../../utils/redisClient');

class CurrencyController {
    // ------------------------------- get currency lookup ----------------------------
  getLookup = catchAsync(async (req, res) => {
    const [items, defaultCurrency] = await Promise.all([
      currencyService.getLookup(req.query),
      currencyService.resolveDefaultCurrency(req),
    ]);
    return res.status(200).json({
      success: true,
      message: 'Currency lookup list retrieved',
      defaultCurrency,
      data: items,
    });
  });

    // ------------------------------- get all currencies ----------------------------
  getAll = catchAsync(async (req, res) => {
    const [{ items, pagination }, defaultCurrency] = await Promise.all([
      currencyService.getAll(req.query),
      currencyService.resolveDefaultCurrency(req),
    ]);
    if (req.query.page && req.query.limit) {
      return res.status(200).json({
        success: true,
        message: 'Currencies retrieved successfully',
        defaultCurrency,
        data: items,
        pagination,
      });
    }
    return res.status(200).json({
      success: true,
      message: 'Currencies retrieved successfully',
      defaultCurrency,
      data: { items, pagination },
    });
  });

    // ------------------------------- get single currency ----------------------------
  getOne = catchAsync(async (req, res) => {
    const currency = await currencyService.getOne(req.params.id);
    ApiResponse.success(res, currency, 'Currency retrieved successfully');
  });

    // ------------------------------- get currency by code ----------------------------
  getByCode = catchAsync(async (req, res) => {
    const currency = await currencyService.getByCode(req.params.code);
    ApiResponse.success(res, currency, 'Currency retrieved successfully');
  });

    // ------------------------------- create currency ----------------------------
  create = catchAsync(async (req, res) => {
    const currency = await currencyService.create(req.body);
    await redisClient.deleteByPattern('currencies:*');
    ApiResponse.created(res, null, 'Currency created successfully');
  });

    // ------------------------------- update currency ----------------------------
  update = catchAsync(async (req, res) => {
    const currency = await currencyService.update(req.params.id, req.body);
    await redisClient.deleteByPattern('currencies:*');
    ApiResponse.success(res, null, 'Currency updated successfully');
  });

    // ------------------------------- delete currency ----------------------------
  delete = catchAsync(async (req, res) => {
    const result = await currencyService.delete(req.params.id);
    await redisClient.deleteByPattern('currencies:*');
    ApiResponse.success(res, null, result.message);
  });

  // ------------------------------- bulk delete currencies ----------------------------
  bulkDelete = catchAsync(async (req, res) => {
    const ids = req.body?.ids || [];
    const result = await currencyService.bulkDelete(ids);
    await redisClient.deleteByPattern('currencies:*');
    ApiResponse.success(res, result, result.message);
  });

  // ------------------------------- sync live rates ----------------------------
  syncLiveRates = catchAsync(async (req, res) => {
    const result = await currencyService.syncLiveRates();
    await redisClient.deleteByPattern('currencies:*');
    ApiResponse.success(res, null, result.message);
  });

  // ------------------------------- sync one rate ----------------------------
  syncOneRate = catchAsync(async (req, res) => {
    const currency = await currencyService.syncOneRate(req.params.id);
    await redisClient.deleteByPattern('currencies:*');
    ApiResponse.success(res, currency, `Live rate synced for ${currency.currencyInfo?.code}`);
  });
}

module.exports = new CurrencyController();
