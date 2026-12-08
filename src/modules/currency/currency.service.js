const https = require('https');
const Currency = require('./currency.model');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const { extractClientIp, fetchCountryCodeFromIp } = require('../../utils/ipinfo');

const FALLBACK_INR_CURRENCY = Object.freeze({
  code: 'INR',
  name: 'Indian Rupee',
  symbol: '₹',
  countryCode: 'IN',
  exchangeRate: 1,
});

function formatDefaultCurrency(doc) {
  if (!doc) return { ...FALLBACK_INR_CURRENCY };
  const code = String(doc.currencyInfo?.code || '').trim().toUpperCase();
  if (!code) return { ...FALLBACK_INR_CURRENCY };
  const isBase = Boolean(doc.settings?.isBaseCurrency) || code === 'INR';
  const rawRate = Number(doc.exchangeRate?.rate);
  const rawInrRate = Number(doc.exchangeRate?.inrRate);
  const exchangeRate = isBase
    ? 1
    : Number.isFinite(rawRate) && rawRate > 0
      ? rawRate
      : Number.isFinite(rawInrRate) && rawInrRate > 0
        ? 1 / rawInrRate
        : 1;

  return {
    code,
    name: doc.currencyInfo?.name || code,
    symbol: doc.currencyInfo?.symbol || code,
    countryCode: String(doc.currencyInfo?.countryCode || '').trim().toUpperCase(),
    exchangeRate,
  };
}

function fetchForexRates() {
  return new Promise((resolve) => {
    const url = 'https://api.exchangerate-api.com/v4/latest/USD';
    https.get(url, { timeout: 8000 }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed && parsed.rates) {
            resolve(parsed.rates);
          } else {
            resolve(null);
          }
        } catch {
          resolve(null);
        }
      });
    }).on('error', () => {
      resolve(null);
    });
  });
}

class CurrencyService {
    // ------------------------------- get all currencies ----------------------------
  async getAll(queryParams = {}) {

    const filter = {};

    if (queryParams.activeOnly === 'true' || queryParams.status === 'active') {
      filter['settings.isActive'] = true;
    }

    if (queryParams.search) {
      const q = new RegExp(queryParams.search.trim(), 'i');
      filter.$or = [
        { 'currencyInfo.code': q },
        { 'currencyInfo.name': q },
        { 'currencyInfo.symbol': q },
      ];
    }

    const sortOptions = {
      'settings.sortOrder': 1,
      'settings.isBaseCurrency': -1,
      'currencyInfo.code': 1,
    };

    if (queryParams.page && queryParams.limit) {
      const { page, limit, skip } = getPagination(queryParams);
      const [items, totalDocs] = await Promise.all([
        Currency.find(filter).sort(sortOptions).skip(skip).limit(limit).lean(),
        Currency.countDocuments(filter),
      ]);
      return {
        items,
        pagination: getPaginationMeta(totalDocs, page, limit),
      };
    }

    const items = await Currency.find(filter).sort(sortOptions).lean();
    return {
      items,
      pagination: {
        currentPage: 1,
        totalPages: 1,
        totalDocs: items.length,
        limit: items.length,
        hasNextPage: false,
        hasPrevPage: false,
      },
    };
  }

    // ------------------------------- get currency lookup ----------------------------
  async getLookup(queryParams = {}) {
    const filter = {};

    if (queryParams.status !== 'all') {
      filter['settings.isActive'] = true;
    }

    return Currency.find(filter)
      .select('_id currencyInfo exchangeRate settings')
      .sort({
        'settings.sortOrder': 1,
        'settings.isBaseCurrency': -1,
        'currencyInfo.code': 1,
      })
      .lean();
  }

    // ------------------------------- get single currency ----------------------------
  async getOne(id) {
    const currency = await Currency.findOne({ _id: id }).lean();
    if (!currency) {
      throw new ApiError(404, 'Currency not found');
    }
    return currency;
  }

    // ------------------------------- get currency by code ----------------------------
  async getByCode(code) {
    const currency = await Currency.findOne({
      'currencyInfo.code': code.toUpperCase(),
      'settings.isActive': true,
    })
      .select('-meta')
      .lean();
    if (!currency) {
      throw new ApiError(404, `Currency ${code} not found`);
    }
    return currency;
  }

    // ------------------------------- create currency ----------------------------
  async create(data) {
    const code = (data.currencyInfo?.code || '').trim().toUpperCase();
    if (!code) {
      throw new ApiError(400, 'Currency code is required');
    }

    // Check if code already exists
    const existing = await Currency.findOne({
      'currencyInfo.code': code,
    });
    if (existing) {
      throw new ApiError(409, `Currency with code "${code}" already exists`);
    }

    // If marked as base currency, unset previous base
    if (data.settings?.isBaseCurrency) {
      await Currency.updateMany({}, { $set: { 'settings.isBaseCurrency': false } });
    }

    // Calculate rates if one is provided
    let inrRate = Number(data.exchangeRate?.inrRate) || 1;
    let rate = Number(data.exchangeRate?.rate) || (inrRate > 0 ? 1 / inrRate : 1);

    if (data.settings?.isBaseCurrency) {
      inrRate = 1;
      rate = 1;
    }

    const doc = new Currency({
      currencyInfo: {
        code,
        name: data.currencyInfo?.name || code,
        symbol: data.currencyInfo?.symbol || code,
        countryCode: (data.currencyInfo?.countryCode || '').trim().toUpperCase(),
      },
      exchangeRate: {
        baseCurrency: data.exchangeRate?.baseCurrency || 'INR',
        rate: Number(rate.toFixed(6)),
        inrRate: Number(inrRate.toFixed(4)),
        lastFetchedAt: new Date(),
      },
      settings: {
        isBaseCurrency: Boolean(data.settings?.isBaseCurrency),
        useLiveRate: data.settings?.useLiveRate !== undefined ? Boolean(data.settings.useLiveRate) : true,
        isActive: data.settings?.isActive !== undefined ? Boolean(data.settings.isActive) : true,
        sortOrder: Number(data.settings?.sortOrder) || 0,
      },
    });

    return await doc.save();
  }

    // ------------------------------- update currency ----------------------------
  async update(id, data) {
    const currency = await Currency.findOne({ _id: id });
    if (!currency) {
      throw new ApiError(404, 'Currency not found');
    }

    // Check unique code if changed
    if (data.currencyInfo?.code) {
      const nextCode = data.currencyInfo.code.trim().toUpperCase();
      if (nextCode !== currency.currencyInfo.code) {
        const existing = await Currency.findOne({
          _id: { $ne: id },
          'currencyInfo.code': nextCode,
        });
        if (existing) {
          throw new ApiError(409, `Currency with code "${nextCode}" already exists`);
        }
        currency.currencyInfo.code = nextCode;
      }
    }

    if (data.currencyInfo?.name !== undefined) currency.currencyInfo.name = data.currencyInfo.name;
    if (data.currencyInfo?.symbol !== undefined) currency.currencyInfo.symbol = data.currencyInfo.symbol;
    if (data.currencyInfo?.countryCode !== undefined) currency.currencyInfo.countryCode = data.currencyInfo.countryCode.trim().toUpperCase();

    // If making base currency, unset others
    if (data.settings?.isBaseCurrency) {
      await Currency.updateMany({ _id: { $ne: id } }, { $set: { 'settings.isBaseCurrency': false } });
      currency.settings.isBaseCurrency = true;
      currency.exchangeRate.rate = 1;
      currency.exchangeRate.inrRate = 1;
      currency.settings.useLiveRate = false;
    } else if (data.settings?.isBaseCurrency === false) {
      currency.settings.isBaseCurrency = false;
    }

    if (data.settings?.useLiveRate !== undefined) currency.settings.useLiveRate = Boolean(data.settings.useLiveRate);
    if (data.settings?.isActive !== undefined) currency.settings.isActive = Boolean(data.settings.isActive);
    if (data.settings?.sortOrder !== undefined) currency.settings.sortOrder = Number(data.settings.sortOrder);

    // If rate changed manually
    if (!currency.settings.isBaseCurrency) {
      if (data.exchangeRate?.inrRate !== undefined) {
        const newInr = Number(data.exchangeRate.inrRate);
        currency.exchangeRate.inrRate = Number(newInr.toFixed(4));
        currency.exchangeRate.rate = newInr > 0 ? Number((1 / newInr).toFixed(6)) : 1;
        currency.exchangeRate.lastFetchedAt = new Date();
      } else if (data.exchangeRate?.rate !== undefined) {
        const newRate = Number(data.exchangeRate.rate);
        currency.exchangeRate.rate = Number(newRate.toFixed(6));
        currency.exchangeRate.inrRate = newRate > 0 ? Number((1 / newRate).toFixed(4)) : 1;
        currency.exchangeRate.lastFetchedAt = new Date();
      }
    }

    return await currency.save();
  }

    // ------------------------------- delete currency ----------------------------
  async delete(id) {
    const currency = await Currency.findOne({ _id: id });
    if (!currency) {
      throw new ApiError(404, 'Currency not found');
    }
    if (currency.settings?.isBaseCurrency) {
      throw new ApiError(400, 'Cannot delete the base currency');
    }

    await Currency.deleteOne({ _id: id });
    return { id, message: `${currency.currencyInfo.code} deleted successfully` };
  }

  // ------------------------------- bulk delete currencies ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of currency IDs to delete');
    }

    const result = await Currency.deleteMany({
      _id: { $in: ids },
      'settings.isBaseCurrency': { $ne: true },
    });

    return {
      message: `${result.deletedCount || 0} currency(ies) deleted successfully`,
      deletedCount: result.deletedCount || 0,
      ids,
    };
  }

  // ------------------------------- sync live rates ----------------------------
  async syncLiveRates() {
    const liveRates = await fetchForexRates();
    if (!liveRates) {
      throw new ApiError(503, 'Forex rates provider temporarily unreachable');
    }

    // Determine the base currency and its rate against USD
    const baseCurDoc = await Currency.findOne({
      'settings.isBaseCurrency': true,
    }).lean();
    const baseCode = (baseCurDoc?.currencyInfo?.code || 'INR').toUpperCase();
    const basePerUsd = liveRates[baseCode] || liveRates['INR'] || 1;

    const currencies = await Currency.find({
      'settings.isBaseCurrency': false,
      'settings.useLiveRate': true,
    });

    let updatedCount = 0;
    const now = new Date();

    for (const cur of currencies) {
      const code = cur.currencyInfo.code.toUpperCase();
      if (code === baseCode) {
        cur.exchangeRate.rate = 1;
        cur.exchangeRate.inrRate = 1;
        cur.exchangeRate.lastFetchedAt = now;
        await cur.save();
        updatedCount++;
        continue;
      }

      const ratePerUsd = liveRates[code];
      if (ratePerUsd && ratePerUsd > 0) {
        const inrPerUnit = basePerUsd / ratePerUsd;
        const ratePerInr = ratePerUsd / basePerUsd;

        cur.exchangeRate.rate = Number(ratePerInr.toFixed(6));
        cur.exchangeRate.inrRate = Number(inrPerUnit.toFixed(4));
        cur.exchangeRate.lastFetchedAt = now;
        await cur.save();
        updatedCount++;
      }
    }

    return {
      updatedCount,
      timestamp: now,
      message: `Successfully synchronized live rates for ${updatedCount} currencies`,
    };
  }

  // ------------------------------- sync one rate ----------------------------
  async syncOneRate(id) {
    const currency = await Currency.findOne({ _id: id });
    if (!currency) {
      throw new ApiError(404, 'Currency not found');
    }
    if (currency.settings?.isBaseCurrency) {
      return currency;
    }

    const liveRates = await fetchForexRates();
    if (!liveRates) {
      throw new ApiError(503, 'Forex rates provider temporarily unreachable');
    }

    const baseCurDoc = await Currency.findOne({
      'settings.isBaseCurrency': true,
    }).lean();
    const baseCode = (baseCurDoc?.currencyInfo?.code || 'INR').toUpperCase();
    const basePerUsd = liveRates[baseCode] || liveRates['INR'] || 1;

    const code = currency.currencyInfo.code.toUpperCase();
    if (code === baseCode) {
      currency.exchangeRate.rate = 1;
      currency.exchangeRate.inrRate = 1;
      currency.exchangeRate.lastFetchedAt = new Date();
      await currency.save();
      return currency;
    }

    const ratePerUsd = liveRates[code];
    if (ratePerUsd && ratePerUsd > 0) {
      const inrPerUnit = basePerUsd / ratePerUsd;
      const ratePerInr = ratePerUsd / basePerUsd;
      currency.exchangeRate.rate = Number(ratePerInr.toFixed(6));
      currency.exchangeRate.inrRate = Number(inrPerUnit.toFixed(4));
      currency.exchangeRate.lastFetchedAt = new Date();
      await currency.save();
    }

    return currency;
  }

  // ------------------------------- resolve default currency by IP ----------------------------
  async resolveDefaultCurrency(req, options = {}) {
    try {
      const detectedCountry = options.countryCode
        ? String(options.countryCode).trim().toUpperCase()
        : await fetchCountryCodeFromIp(extractClientIp(req), options);

      const activeCurrencies = Array.isArray(options.activeCurrencies)
        ? options.activeCurrencies
        : await Currency.find({
            'settings.isActive': true,
            'meta.deletedAt': null,
          })
            .select('currencyInfo exchangeRate settings')
            .sort({
              'settings.sortOrder': 1,
              'settings.isBaseCurrency': -1,
              'currencyInfo.code': 1,
            })
            .lean();

      if (detectedCountry && /^[A-Z]{2}$/.test(detectedCountry)) {
        const matched = activeCurrencies.find(
          (doc) => String(doc.currencyInfo?.countryCode || '').trim().toUpperCase() === detectedCountry
        );
        if (matched) {
          return formatDefaultCurrency(matched);
        }
      }

      const baseCurrency =
        activeCurrencies.find((doc) => doc.settings?.isBaseCurrency) ||
        activeCurrencies.find((doc) => String(doc.currencyInfo?.code || '').trim().toUpperCase() === 'INR');

      return formatDefaultCurrency(baseCurrency);
    } catch {
      return { ...FALLBACK_INR_CURRENCY };
    }
  }
}

const currencyService = new CurrencyService();
currencyService.FALLBACK_INR_CURRENCY = FALLBACK_INR_CURRENCY;
currencyService.formatDefaultCurrency = formatDefaultCurrency;

module.exports = currencyService;
