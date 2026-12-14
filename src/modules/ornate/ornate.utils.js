const axios = require('axios');
const mongoose = require('mongoose');
const { getRequestContext } = require('../../utils/context');
const { getTenantOrnateConfig } = require('../../utils/tenantCredentials');

// ------------------------------- session & token cache (tenant-scoped) ----------------------------
let lastSessionId = '0';
const ornateTokenCache = new Map();

function getTenantScopeKey() {
  return String(getRequestContext('tenantId') || 'master');
}

// ------------------------------- get last session id ----------------------------
function getLastSessionId() {
  return lastSessionId;
}

// ------------------------------- set last session id ----------------------------
function setLastSessionId(id) {
  if (id) lastSessionId = String(id);
}

// ------------------------------- clear cached ornate token ----------------------------
function clearCachedOrnateToken() {
  ornateTokenCache.delete(getTenantScopeKey());
}

// ------------------------------- get ornate token ----------------------------
async function getOrnateToken(forceRefresh = false) {
  const now = Date.now();
  const scopeKey = getTenantScopeKey();
  const cached = ornateTokenCache.get(scopeKey);

  if (!forceRefresh && cached && now < cached.expiresAt) {
    return cached.token;
  }

  const { baseUrl, username, password, timeout } = await getTenantOrnateConfig();
  if (!baseUrl || !username || !password) {
    throw new Error('Ornate ERP credentials are not configured in Setting for this tenant.');
  }

  try {
    const response = await axios.post(
      `${baseUrl}/GenerateToken_API`,
      {
        Token: [
          {
            UserName: username,
            Password: password,
          },
        ],
      },
      { headers: { 'Content-Type': 'application/json' }, timeout }
    );

    const status = response.data?.Status?.[0]?.Status;
    const token = response.data?.Token?.[0]?.Token;

    if (status === 'Sucess' && token) {
      ornateTokenCache.set(scopeKey, {
        token,
        expiresAt: now + 23 * 60 * 60 * 1000, // Cache for 23 hours
      });
      return token;
    } else {
      throw new Error(`Ornate ERP rejected token generation: ${JSON.stringify(response.data?.Status || response.data)}`);
    }
  } catch (err) {
    clearCachedOrnateToken();
    console.error('[Ornate NX] GenerateToken failed:', err.message);
    throw new Error(`Ornate Token Generation Failed: ${err.message}`);
  }
}

// ------------------------------- call ornate api ----------------------------
async function callOrnateApi(endpoint, wrapperKey, data = {}, timeoutOverride) {
  let token = await getOrnateToken();
  const { baseUrl, username, password, timeout: cfgTimeout } = await getTenantOrnateConfig();
  const timeout = Number(timeoutOverride) || cfgTimeout;

  const sendRequest = (authToken) =>
    axios.post(
      `${baseUrl}/${endpoint}`,
      {
        [wrapperKey]: [
          {
            UserName: username,
            Password: password,
            Token: authToken,
            ...data,
          },
        ],
      },
      { headers: { 'Content-Type': 'application/json' }, timeout }
    );

  try {
    const response = await sendRequest(token);
    return response.data;
  } catch (err) {
    const isTokenErr =
      err.response?.status === 401 ||
      (err.message && err.message.toLowerCase().includes('token'));
    if (isTokenErr) {
      token = await getOrnateToken(true);
      const retryResponse = await sendRequest(token);
      return retryResponse.data;
    }
    throw err;
  }
}

// ------------------------------- fetch ornate label data ----------------------------
async function fetchOrnateLabelData(sessionId = '0') {
  return callOrnateApi(
    'GetLabelData_API',
    'LabelDetail',
    { LastSessionId: String(sessionId) },
    60000
  );
}

// ------------------------------- get ornate events ----------------------------
async function getOrnateEvents() {
  return callOrnateApi('GetEventData_API', 'EventList');
}

// ------------------------------- extract label identifiers ----------------------------
function extractLabelIdentifiers(label = {}) {
  const uniqueLabelID = label.UniqueLabelID ? String(label.UniqueLabelID).trim() : '';
  const barcodeNo = label.BarcodeNo ? String(label.BarcodeNo).trim() : '';
  const labelNo = label.LabelNo ? String(label.LabelNo).trim() : '';
  const tagNo = labelNo || uniqueLabelID;
  const sku = tagNo || uniqueLabelID || barcodeNo;
  const barcode = barcodeNo;

  return { uniqueLabelID, barcodeNo, labelNo, sku, tagNo, barcode };
}

// ------------------------------- calculate label price ----------------------------
function calculateLabelPrice(label = {}) {
  const salePrice =
    Number(label.TodaysSalesValue) ||
    Number(label.TotalSalesAmt) ||
    Number(label.GoldAmt) ||
    Number(label.MRP) ||
    0;

  const mrp = Number(label.MRP) || salePrice;
  return { salePrice, mrp };
}

// ------------------------------- generate product slug ----------------------------
function generateProductSlug(title = '', identifier = '') {
  const cleanTitle = String(title || '').trim();
  const cleanId = String(identifier || '').trim();
  const raw = cleanId ? `${cleanTitle}-${cleanId}` : cleanTitle;
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isSpecialType(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return (
    obj._bsontype === 'ObjectId' ||
    obj.constructor?.name === 'ObjectId' ||
    (mongoose?.Types?.ObjectId && obj instanceof mongoose.Types.ObjectId) ||
    obj instanceof Date ||
    obj instanceof RegExp ||
    Buffer.isBuffer(obj)
  );
}

// ------------------------------- clean payload ----------------------------
function cleanPayload(obj) {
  if (obj === null || obj === undefined) return undefined;
  if (isSpecialType(obj)) return obj;
  if (typeof obj !== 'object') {
    if (typeof obj === 'string') {
      const trimmed = obj.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    if (obj.length === 0) return undefined;
    const cleanedArr = obj
      .map((item) => cleanPayload(item))
      .filter((item) => {
        if (item === undefined || item === null) return false;
        if (isSpecialType(item)) return true;
        if (typeof item === 'object') return Object.keys(item).length > 0;
        return true;
      });
    return cleanedArr.length > 0 ? cleanedArr : undefined;
  }
  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    const cleaned = cleanPayload(value);
    if (cleaned !== undefined && cleaned !== null) {
      if (
        typeof cleaned === 'object' &&
        !Array.isArray(cleaned) &&
        !isSpecialType(cleaned) &&
        Object.keys(cleaned).length === 0
      ) {
        continue;
      }
      result[key] = cleaned;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

// ------------------------------- build product payload from label ----------------------------
function buildProductPayloadFromLabel(label, {
  existingProduct = null,
  categoryId = null,
  newlyUploadedImages = [],
} = {}) {
  const { sku, tagNo, barcode } = extractLabelIdentifiers(label);
  const { salePrice, mrp } = calculateLabelPrice(label);

  const title = label.ItemName?.trim() || label.GroupName?.trim() || `Ornate Jewellery ${sku}`;
  const inStockQty = (label.InStock ?? 1) > 0 ? (Number(label.Pcs) || 1) : 0;
  const isOutOfStock = label.InStock === 0 || inStockQty === 0;
  const description = label.Remark || label.ItemName || '';
  const baseMetalWeight = Number(label.NetWt) || Number(label.GrossWt) || 0;
  const baseLabourCharge = Number(label.LabourAmt) || 0;
  const goldAmt = Number(label.GoldAmt) || 0;
  const diamondAmt = Number(label.DiamondAmt) || 0;
  const itemCode = label.ItemMstId ? String(label.ItemMstId) : '';

  const barcodeValue = barcode || label.BarcodeNo || '';
  const generatedSlug = generateProductSlug(title, barcodeValue || sku);

  const availableImages = Array.isArray(newlyUploadedImages) && newlyUploadedImages.length > 0
    ? newlyUploadedImages
    : (existingProduct?.ornate?.ornateImages?.length > 0 ? existingProduct.ornate.ornateImages : undefined);

  const ornatePrice = mrp || salePrice || 0;
  // For 1st time insert (or products without custom cost), set ornatePrice as costPrice and calculatedPrice
  const hasCustomCost =
    existingProduct?.pricing?.costPrice &&
    Number(existingProduct.pricing.costPrice) !== Number(label.TotalCostAmt) &&
    Number(existingProduct.pricing.costPrice) !== 0;

  const costPrice = hasCustomCost ? Number(existingProduct.pricing.costPrice) : ornatePrice;
  const calculatedPrice = hasCustomCost ? (Number(existingProduct.pricing.calculatedPrice) || costPrice) : ornatePrice;

  const rawSetFields = {
    // Structured Product Blocks (matching product.model.js)
    basicInfo: {
      title,
      sku: tagNo || sku,
      slug: generatedSlug,
      description: description?.trim() || undefined,
      remark: label.Remark?.trim() || undefined,
    },
    pricing: {
      mrp,
      salePrice,
      costPrice,
      ornatePrice,
      calculatedPrice,
      markupPercentage: existingProduct?.pricing?.markupPercentage || 0,
      mrpMarkupPercentage: existingProduct?.pricing?.mrpMarkupPercentage || 0,
      baseLabourCharge,
      certificateCharge: Number(label.CertificateAmt) || 0,
      otherAmountPercentage: 0,
    },
    specifications: baseMetalWeight ? {
      metalWeight: baseMetalWeight,
    } : undefined,
    ornate: {
      tagNo: tagNo || undefined,
      barcode: barcode || undefined,
      itemCode: itemCode || undefined,
      customGroupName: label.ItemName?.trim() || label.GroupName?.trim() || undefined,
      companyCode: label.CompanyCode?.trim() || undefined,
      carat: label.Carat?.trim() || undefined,
      groupName: label.GroupName?.trim() || undefined,
      metalName: label.MetalName?.trim() || undefined,
      remark: label.Remark?.trim() || undefined,
      ornateImages: availableImages,
      goldAmt,
      labourAmt: baseLabourCharge,
      diamondAmt,
      stockQty: inStockQty,
    },

    // Core schema fields
    productType: 'silver',
    isOrnate: true,
    stockStatus: isOutOfStock ? 'Out of Stock' : 'In Stock',
    visibility: {
      web: existingProduct?.visibility?.web !== undefined ? Boolean(existingProduct.visibility.web) : true,
      app: existingProduct?.visibility?.app !== undefined ? Boolean(existingProduct.visibility.app) : true,
    },
  };

  if (categoryId) {
    rawSetFields.categoryIds = [categoryId];
  }

  const setFields = cleanPayload(rawSetFields) || {};

  return {
    sku,
    title,
    generatedSlug,
    setFields,
  };
}

// ------------------------------- normalize label summary ----------------------------
function normalizeLabelSummary(label = {}, defaultName = '') {
  const { uniqueLabelID, barcodeNo, labelNo, sku, tagNo, barcode } = extractLabelIdentifiers(label);
  const { salePrice, mrp } = calculateLabelPrice(label);
  const itemName = label.ItemName || defaultName || '';

  return {
    uniqueLabelID: uniqueLabelID || label.UniqueLabelId || sku,
    labelNo: labelNo || '',
    barcodeNo: barcodeNo || '',
    itemName,
    groupName: label.GroupName || '',
    grossWt: Number(label.GrossWt) || 0,
    netWt: Number(label.NetWt) || 0,
    price: salePrice,
    mrp,
    metalName: label.MetalName || '',
    carat: label.Carat || '',
    inStock: label.InStock ?? 1,
    sku,
    tagNo,
    barcode,
  };
}

// ------------------------------- build product identifier query ----------------------------
function buildProductIdentifierQuery(identifiers) {
  if (identifiers instanceof Set || Array.isArray(identifiers)) {
    const list = Array.from(identifiers).map((id) => String(id).trim()).filter(Boolean);
    return {
      $or: [
        { 'basicInfo.sku': { $in: list } },
        { 'ornate.barcode': { $in: list } },
        { 'ornate.tagNo': { $in: list } },
      ],
    };
  }

  if (typeof identifiers === 'object' && identifiers !== null) {
    const orArr = [];
    if (identifiers.sku) orArr.push({ 'basicInfo.sku': String(identifiers.sku).trim() });
    if (identifiers.tagNo) orArr.push({ 'ornate.tagNo': String(identifiers.tagNo).trim() });
    if (identifiers.barcode) orArr.push({ 'ornate.barcode': String(identifiers.barcode).trim() });
    if (orArr.length > 0) return { $or: orArr };
  }

  const singleId = String(identifiers || '').trim();
  return {
    $or: [
      { 'basicInfo.sku': singleId },
      { 'ornate.barcode': singleId },
      { 'ornate.tagNo': singleId },
    ],
  };
}

module.exports = {
  getLastSessionId,
  setLastSessionId,
  getOrnateToken,
  clearCachedOrnateToken,
  callOrnateApi,
  fetchOrnateLabelData,
  getOrnateEvents,
  extractLabelIdentifiers,
  calculateLabelPrice,
  normalizeLabelSummary,
  buildProductIdentifierQuery,
  generateProductSlug,
  buildProductPayloadFromLabel,
  cleanPayload,
};
