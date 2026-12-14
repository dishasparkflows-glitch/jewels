const mongoose = require('mongoose');
const axios = require('axios');
const ftp = require('basic-ftp');
const { getTenantOrnateConfig } = require('../../utils/tenantCredentials');
const { Writable } = require('stream');
const path = require('path');
const Product = require('../product/product.model');
const Category = require('../category/category.model');
const ProductGroup = require('../productGroup/productGroup.model');
const cloudflareR2 = require('../../utils/cloudflareR2');
const ornateUtils = require('./ornate.utils');
const productGroupService = require('../productGroup/productGroup.service');
const { getRequestContext } = require('../../utils/context');

let cachedAdminId = null;
async function resolveAdminUserId(providedUserId = null) {
  if (providedUserId && mongoose.isValidObjectId(providedUserId)) {
    return new mongoose.Types.ObjectId(providedUserId);
  }
  const contextUserId = getRequestContext('userId');
  if (contextUserId && mongoose.isValidObjectId(contextUserId)) {
    return new mongoose.Types.ObjectId(contextUserId);
  }
  if (cachedAdminId) return cachedAdminId;
  try {
    const User = mongoose.model('User');
    const adminUser = await User.findOne({
      role: { $in: ['super_admin', 'admin', 'SUPER_ADMIN', 'ADMIN'] },
    }).select('_id').lean();
    if (adminUser?._id) {
      cachedAdminId = adminUser._id;
      return cachedAdminId;
    }
  } catch (err) {
    console.error('[Ornate] Failed to resolve admin user ID:', err.message);
  }
  return null;
}

const {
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
} = ornateUtils;

// ------------------------------- get ornate erp categories ----------------------------
async function getOrnateErpCategories() {
  const data = await fetchOrnateLabelData('0');

  const status = data?.Status?.[0]?.Status;
  if (status !== 'Sucess') {
    clearCachedOrnateToken();
    throw new Error(`Ornate ERP failed to return label data: ${JSON.stringify(data?.Status || data)}`);
  }

  const labelDetails = data?.LabelDetail || [];
  const groupMap = new Map();

  for (const label of labelDetails) {
    const groupName = (label.GroupName || 'Uncategorized').trim();
    if (!groupMap.has(groupName)) {
      groupMap.set(groupName, {
        name: groupName,
        count: 0,
        itemTypes: new Set(),
        metals: new Set(),
        products: [],
      });
    }

    const group = groupMap.get(groupName);
    group.count += 1;
    if (label.ItemName) {
      group.itemTypes.add(label.ItemName.trim());
    }
    if (label.MetalName) {
      group.metals.add(label.MetalName.trim());
    }

    group.products.push(normalizeLabelSummary(label));
  }

  const categories = Array.from(groupMap.values()).map(g => ({
    name: g.name,
    count: g.count,
    itemTypes: Array.from(g.itemTypes).slice(0, 5),
    metals: Array.from(g.metals),
    products: g.products,
  })).sort((a, b) => b.count - a.count);

  return {
    totalProducts: labelDetails.length,
    categories,
  };
}

// ------------------------------- background image sync queue & 4-worker pool ----------------------------
const imageSyncQueue = [];
let isImageWorkerRunning = false;
const imageSyncStats = {
  totalQueued: 0,
  completed: 0,
  failed: 0,
  inProgress: false,
  lastCompletedAt: null,
};

function getImageSyncStatus() {
  return {
    ...imageSyncStats,
    queueRemaining: imageSyncQueue.length,
  };
}

function enqueueOrnateImageSync(jobs = []) {
  if (!Array.isArray(jobs) || jobs.length === 0) return;
  imageSyncQueue.push(...jobs);
  imageSyncStats.totalQueued += jobs.length;
  if (!isImageWorkerRunning) {
    processImageSyncQueue().catch((err) => {
      console.error('[Ornate Image Worker Pool] Unexpected worker error:', err);
    });
  }
}

async function processImageSyncQueue() {
  if (isImageWorkerRunning || imageSyncQueue.length === 0) return;
  isImageWorkerRunning = true;
  imageSyncStats.inProgress = true;

  const CONCURRENCY = 4;
  const clients = Array.from({ length: CONCURRENCY }, () => new ftp.Client());
  clients.forEach((c) => {
    c.ftp.timeout = 10000;
    c.ftp.verbose = false;
  });

  const cfg = await getTenantOrnateConfig();
  if (!cfg.ftpHost || !cfg.ftpUser || !cfg.ftpPassword) {
    console.error('[Ornate Image Worker Pool] Ornate FTP credentials are not configured in Setting for this tenant.');
    isImageWorkerRunning = false;
    imageSyncStats.inProgress = false;
    return;
  }

  const ftpConfig = {
    host: cfg.ftpHost,
    user: cfg.ftpUser,
    password: cfg.ftpPassword,
    port: Number(cfg.ftpPort) || 2166,
    secure: false,
  };

  try {
    // Connect all worker FTP clients concurrently
    await Promise.allSettled(clients.map((c) => c.access(ftpConfig)));

    const activeClients = clients.filter((c) => !c.closed);
    if (activeClients.length === 0) {
      console.error('[Ornate Image Worker Pool] Failed to connect any FTP workers.');
      isImageWorkerRunning = false;
      imageSyncStats.inProgress = false;
      return;
    }

    console.log(
      `[Ornate Image Worker Pool] Started with ${activeClients.length} concurrent FTP workers. Jobs in queue: ${imageSyncQueue.length}`
    );

    async function runWorker(workerClient, workerId) {
      while (imageSyncQueue.length > 0) {
        const job = imageSyncQueue.shift();
        if (!job) break;

        const { productId, rawPaths, sku } = job;
        const newlyUploadedImages = [];

        for (const rawPath of rawPaths) {
          try {
            const cleanPath = '/' + rawPath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
            const chunks = [];
            const writable = new Writable({
              write(chunk, encoding, callback) {
                chunks.push(chunk);
                callback();
              },
            });

            // Ensure client is still connected
            if (workerClient.closed) {
              await workerClient.access(ftpConfig);
            }

            await workerClient.downloadTo(writable, cleanPath);
            const buffer = Buffer.concat(chunks);

            if (buffer && buffer.length > 0) {
              const filename = path.basename(cleanPath);
              const r2Data = await cloudflareR2.uploadBuffer(buffer, filename, 'OrnateProducts', 'image/jpeg');

              newlyUploadedImages.push({
                url: r2Data.url,
                key: r2Data.key,
                mediaType: 'image',
              });
            }
          } catch (err) {
            // Reconnect if socket was dropped
            if (
              err.message &&
              (err.message.includes('closed') ||
                err.message.includes('timeout') ||
                err.message.includes('ECONNRESET'))
            ) {
              try {
                await workerClient.access(ftpConfig);
              } catch {}
            }
          }
        }

        if (newlyUploadedImages.length > 0) {
          try {
            await Product.updateOne(
              {
                _id: productId,
                $or: [
                  { 'ornate.ornateImages': { $exists: false } },
                  { 'ornate.ornateImages': { $size: 0 } },
                ],
              },
              { $set: { 'ornate.ornateImages': newlyUploadedImages } }
            );
            imageSyncStats.completed++;
          } catch (updateErr) {
            console.error(
              `[Ornate Image Worker Pool] Failed to update product ${productId} (${sku}) with images:`,
              updateErr.message
            );
            imageSyncStats.failed++;
          }
        } else {
          imageSyncStats.completed++;
        }
      }
    }

    await Promise.all(activeClients.map((client, idx) => runWorker(client, idx)));
  } catch (poolErr) {
    console.error('[Ornate Image Worker Pool] Worker pool execution error:', poolErr.message);
  } finally {
    clients.forEach((c) => {
      try {
        c.close();
      } catch {}
    });
    isImageWorkerRunning = false;
    imageSyncStats.inProgress = false;
    imageSyncStats.lastCompletedAt = new Date();
    console.log(
      `[Ornate Image Worker Pool] Finished. Total completed: ${imageSyncStats.completed}, Failed: ${imageSyncStats.failed}`
    );

    // If new jobs were enqueued while closing, resume immediately
    if (imageSyncQueue.length > 0) {
      processImageSyncQueue().catch(() => {});
    }
  }
}

// ------------------------------- sync ornate labels ----------------------------
async function syncOrnateLabels(sessionIdOverride, options = null, userId = null) {
  const actorId = await resolveAdminUserId(userId);
  const sessionIdToPass = sessionIdOverride !== undefined ? sessionIdOverride : getLastSessionId();
  const data = await fetchOrnateLabelData(sessionIdToPass);

  const status = data?.Status?.[0]?.Status;
  if (status !== 'Sucess') {
    clearCachedOrnateToken();
    console.error('[Ornate NX] GetLabelData_API returned failure:', data);
    return { success: false, count: 0, message: 'Ornate API returned failure' };
  }

  const labelDetails = data?.LabelDetail || [];
  const newSessionId = data?.Session?.[0]?.SessionId;

  if (labelDetails.length === 0) {
    if (newSessionId && !options) setLastSessionId(newSessionId);
    return { success: true, count: 0, lastSessionId: getLastSessionId() };
  }

  // Filter by productIds or categories if provided
  let labelsToProcess = labelDetails;
  let targetProductIds = null;
  let targetCategories = null;

  if (options) {
    if (Array.isArray(options)) {
      targetCategories = options;
    } else if (typeof options === 'object') {
      targetProductIds = options.productIds;
      targetCategories = options.categories;
    }
  }

  if (Array.isArray(targetProductIds) && targetProductIds.length > 0) {
    const idSet = new Set(targetProductIds.map(id => String(id).trim().toLowerCase()));
    labelsToProcess = labelDetails.filter(l => {
      const uId = String(l.UniqueLabelID || '').trim().toLowerCase();
      const bNo = String(l.BarcodeNo || '').trim().toLowerCase();
      const lNo = String(l.LabelNo || '').trim().toLowerCase();
      return (uId && idSet.has(uId)) || (bNo && idSet.has(bNo)) || (lNo && idSet.has(lNo));
    });
  } else if (Array.isArray(targetCategories) && targetCategories.length > 0) {
    const selectedNormalized = new Set(targetCategories.map(c => String(c).trim().toLowerCase()));
    labelsToProcess = labelDetails.filter(l => l.GroupName && selectedNormalized.has(String(l.GroupName).trim().toLowerCase()));
  }

  if (labelsToProcess.length === 0) {
    return { success: true, count: 0, message: 'No labels matching the selected criteria', lastSessionId: getLastSessionId() };
  }

  let upsertedCount = 0;
  let errorCount = 0;
  const errors = [];
  const pendingImageJobs = [];

  // Resolve "Silver Collection" category for all ornate products
  const silverCategory = await Category.findOne({
    $or: [
      { slug: 'silver-collection' },
      { name: { $regex: /silver collection/i } },
    ],
  }).select('_id');
  const silverCategoryId = silverCategory?._id || null;

  // Batch-fetch all existing products in 1 DB query to eliminate N serial findOne round-trips
  const allIdentifiers = new Set();
  for (const label of labelsToProcess) {
    const { sku, tagNo, barcode } = extractLabelIdentifiers(label);
    if (sku) allIdentifiers.add(sku);
    if (tagNo) allIdentifiers.add(tagNo);
    if (barcode) allIdentifiers.add(barcode);
  }

  const existingProducts = allIdentifiers.size > 0
    ? await Product.find(buildProductIdentifierQuery(allIdentifiers))
        .select('colorImages basicInfo.sku basicInfo.slug ornate pricing categoryIds visibility meta')
        .lean()
    : [];

  const existingMap = new Map();
  for (const prod of existingProducts) {
    if (prod.basicInfo?.sku) existingMap.set(String(prod.basicInfo.sku).trim().toLowerCase(), prod);
    if (prod.ornate?.tagNo) existingMap.set(String(prod.ornate.tagNo).trim().toLowerCase(), prod);
    if (prod.ornate?.barcode) existingMap.set(String(prod.ornate.barcode).trim().toLowerCase(), prod);
  }

  for (const label of labelsToProcess) {
    try {
      const { sku, tagNo, barcode } = extractLabelIdentifiers(label);
      if (!sku) throw new Error('Label has no identifier');

      // Fast in-memory lookup of existing product
      const existingProduct =
        existingMap.get(String(sku).toLowerCase()) ||
        (tagNo && existingMap.get(String(tagNo).toLowerCase())) ||
        (barcode && existingMap.get(String(barcode).toLowerCase())) ||
        null;

      const hasImages =
        existingProduct &&
        (existingProduct.ornate?.ornateImages?.length > 0 ||
          existingProduct.colorImages?.some((color) => color.images?.length > 0));

      // Build product payload strictly matching product.model.js
      const { setFields } = buildProductPayloadFromLabel(label, {
        existingProduct,
        categoryId: silverCategoryId,
        newlyUploadedImages: [], // Handled asynchronously by 4-worker pool
      });

      // Maintain meta fields: ensure createdAt and createdBy are never lost or omitted
      const existingMeta = existingProduct?.meta;
      const createdAtVal = existingMeta?.createdAt || existingMeta?.updatedAt || new Date();
      const createdByVal = existingMeta?.createdBy || existingMeta?.updatedBy || actorId;

      if (existingProduct) {
        if (!existingMeta?.createdAt) {
          setFields['meta.createdAt'] = createdAtVal;
        }
        if (!existingMeta?.createdBy && createdByVal) {
          setFields['meta.createdBy'] = createdByVal;
        }
      }

      setFields['meta.updatedAt'] = new Date();
      if (actorId) {
        setFields['meta.updatedBy'] = actorId;
      }

      const setOnInsertFields = {
        status: 'draft',
        'meta.createdAt': new Date(),
      };
      if (actorId) {
        setOnInsertFields['meta.createdBy'] = actorId;
      }

      // Upsert into Product collection with 1 flag: isOrnate: true
      const upsertedProduct = await Product.findOneAndUpdate(
        buildProductIdentifierQuery({ sku, tagNo, barcode }),
        {
          $set: setFields,
          $setOnInsert: setOnInsertFields,
        },
        { upsert: true, returnDocument: 'after', new: true, runValidators: false, setDefaultsOnInsert: false }
      );

      // Auto-assign to matching product_group or create a new entry
      if (upsertedProduct) {
        try {
          await productGroupService.assignOrnateProductToGroup(upsertedProduct, label);
        } catch (groupErr) {
          console.error(`[Ornate Sync] Auto-grouping failed for product ${upsertedProduct._id}:`, groupErr.message);
        }

        // Queue image download & R2 upload if product has NO images yet
        if (!hasImages) {
          const rawPaths = [
            label.ImagePath1,
            label.ImagePath2,
            label.ImagePath3,
            label.ImagePath4,
            label.ImagePath5,
          ].filter(p => typeof p === 'string' && p.trim().length > 0);

          if (rawPaths.length > 0) {
            pendingImageJobs.push({
              productId: upsertedProduct._id,
              sku: upsertedProduct.basicInfo?.sku || sku,
              rawPaths,
            });
          }
        }
      }

      upsertedCount++;
    } catch (err) {
      errorCount++;
      errors.push(`${label.UniqueLabelID || label.BarcodeNo || 'unknown'}: ${err.message}`);
    }
  }

  // Dispatch background image sync for all newly upserted products with 4 parallel workers
  if (pendingImageJobs.length > 0) {
    enqueueOrnateImageSync(pendingImageJobs);
  }

  // Advance the global cursor only after a complete, successful batch.
  if (errorCount === 0 && !options && newSessionId) setLastSessionId(newSessionId);

  return {
    success: errorCount === 0,
    count: upsertedCount,
    errorCount,
    errors: errors.slice(0, 20),
    queuedImagesCount: pendingImageJobs.length,
    lastSessionId: getLastSessionId(),
  };
}

// ------------------------------- sync ornate sold labels ----------------------------
async function syncOrnateSoldLabels(sessionIdOverride, userId = null) {
  const actorId = await resolveAdminUserId(userId);
  const data = await callOrnateApi('GetSoldLabelData_API', 'SoldLabel', {
    RecordType: 'All',
    ReqBranchIssue: 'N',
  });

  const rawSoldList = data?.SoldLabel || [];
  const soldList = rawSoldList.filter(
    (item) => item && !item.IsBlankTable && (item.UniqueLabelId || item.UniqueLabelID || item.BarcodeNo || item.LabelNo)
  );

  const rawLabelDetail = data?.LabelDetail || [];
  const labelDetails = rawLabelDetail.filter(
    (l) => l && !l.IsBlankTable && (l.UniqueLabelID || l.BarcodeNo || l.LabelNo)
  );

  let upsertedCount = 0;
  const affectedProductIds = new Set();
  for (const label of labelDetails) {
    const uniqueLabelID = label.UniqueLabelID || label.BarcodeNo || label.LabelNo;
    if (!uniqueLabelID) continue;

    const tagNo = String(label.LabelNo || uniqueLabelID).trim();
    const sku = tagNo || String(uniqueLabelID).trim();
    const { salePrice } = calculateLabelPrice(label);

    const soldProduct = await Product.findOneAndUpdate(
      buildProductIdentifierQuery({
        sku,
        tagNo,
        barcode: label.BarcodeNo || uniqueLabelID,
      }),
      {
        $set: cleanPayload({
          stockStatus: 'Out of Stock',
          isOrnate: true,
          productType: 'silver',
          'pricing.salePrice': salePrice,
          'ornate.stockQty': 0,
          'meta.updatedAt': new Date(),
          ...(actorId ? { 'meta.updatedBy': actorId } : {}),
        }) || {},
        $setOnInsert: cleanPayload({
          'basicInfo.title': label.ItemName || `Ornate Item ${sku}`,
          'basicInfo.sku': tagNo || sku,
          'basicInfo.slug': generateProductSlug(
            label.ItemName || `Ornate Item ${sku}`,
            (label.BarcodeNo ? String(label.BarcodeNo).trim() : '') || sku
          ),
          status: 'draft',
          visibility: {
            web: true,
            app: true,
          },
          'ornate.tagNo': tagNo,
          'ornate.barcode': String(label.BarcodeNo || uniqueLabelID),
          'meta.createdAt': new Date(),
          ...(actorId ? { 'meta.createdBy': actorId } : {}),
        }) || {},
      },
      { upsert: true, returnDocument: 'after', new: true, runValidators: false, setDefaultsOnInsert: false }
    );

    if (soldProduct) {
      affectedProductIds.add(String(soldProduct._id));
      try {
        await productGroupService.assignOrnateProductToGroup(soldProduct, label);
      } catch (groupErr) {
        console.error(`[Ornate Sync] Auto-grouping failed for sold product ${soldProduct._id}:`, groupErr.message);
      }
    }

    upsertedCount++;
  }

  const soldIds = soldList
    .map((item) => item.UniqueLabelId || item.UniqueLabelID || item.BarcodeNo || item.LabelNo)
    .filter(Boolean).map((id) => String(id).trim());

  let modifiedCount = 0;
  if (soldIds.length > 0) {
    const soldIdentifierFilter = {
      isOrnate: true,
      ...buildProductIdentifierQuery(soldIds),
    };
    const matchedProducts = await Product.find({
      ...soldIdentifierFilter,
      'meta.deletedAt': null,
    })
      .select('_id')
      .lean();
    matchedProducts.forEach((p) => affectedProductIds.add(String(p._id)));

    const result = await Product.updateMany(
      soldIdentifierFilter,
      {
        $set: {
          stockStatus: 'Out of Stock',
          'ornate.stockQty': 0,
          'meta.updatedAt': new Date(),
          ...(actorId ? { 'meta.updatedBy': actorId } : {}),
        },
      }
    );
    modifiedCount = result.modifiedCount;
  }

  if (affectedProductIds.size > 0) {
    await productGroupService.refreshAffectedGroups(Array.from(affectedProductIds));
  }

  const totalProcessed = Math.max(upsertedCount, modifiedCount);
  return {
    success: true,
    count: totalProcessed,
    modifiedCount,
    upsertedCount,
    message: totalProcessed === 0
      ? 'Ornate ERP sold feed currently has 0 items.'
      : `Successfully synced ${totalProcessed} sold/non-stock product(s) from ERP.`,
  };
}

// ------------------------------- get ornate erp sold labels ----------------------------
async function getOrnateErpSoldLabels() {
  const data = await callOrnateApi('GetSoldLabelData_API', 'SoldLabel', {
    RecordType: 'All',
    ReqBranchIssue: 'N',
  });

  const allSoldIds = new Set();
  const combinedItems = [];

  const addUniqueLabels = (list, defaultName = '') => {
    for (const item of list || []) {
      if (!item || item.IsBlankTable) continue;
      const id = item.UniqueLabelID || item.UniqueLabelId || item.BarcodeNo || item.LabelNo;
      if (!id) continue;
      const key = String(id).trim().toLowerCase();
      if (allSoldIds.has(key)) continue;
      allSoldIds.add(key);
      combinedItems.push(normalizeLabelSummary(item, defaultName));
    }
  };

  addUniqueLabels(data?.LabelDetail);
  addUniqueLabels(data?.SoldLabel, 'Sold Tag');

  if (combinedItems.length === 0) {
    return { total: 0, items: [] };
  }

  // Cross-reference with Product collection
  const dbMatch = await Product.find({
    isOrnate: true,
    ...buildProductIdentifierQuery(allSoldIds),
  }).select('basicInfo.sku stockStatus status pricing.salePrice ornate').lean();

  const dbMap = new Map();
  dbMatch.forEach((p) => {
    if (p.basicInfo?.sku) dbMap.set(p.basicInfo.sku.toLowerCase(), p);
    if (p.ornate?.tagNo) dbMap.set(p.ornate.tagNo.toLowerCase(), p);
    if (p.ornate?.barcode) dbMap.set(p.ornate.barcode.toLowerCase(), p);
  });

  const enrichedItems = combinedItems.map((item) => {
    const dbProduct =
      dbMap.get((item.sku || '').toLowerCase()) ||
      dbMap.get((item.uniqueLabelID || '').toLowerCase()) ||
      dbMap.get((item.barcodeNo || '').toLowerCase()) ||
      dbMap.get((item.labelNo || '').toLowerCase());

    return {
      ...item,
      inDb: Boolean(dbProduct),
      dbStatus: dbProduct ? dbProduct.status : 'not_synced',
      currentInStock: dbProduct ? (dbProduct.ornate?.stockQty ?? 0) : 0,
      alreadySoldInDb: dbProduct
        ? Boolean(
            dbProduct.ornate?.stockQty === 0 ||
            dbProduct.stockStatus === 'Out of Stock' ||
            dbProduct.stockStatus === 'Sold'
          )
        : false,
    };
  });

  return {
    total: enrichedItems.length,
    items: enrichedItems,
  };
}

// ------------------------------- sync specific sold labels ----------------------------
async function syncSpecificSoldLabels(productIds, userId = null) {
  if (!Array.isArray(productIds) || productIds.length === 0) {
    throw new Error('Please select at least one product to mark as sold.');
  }

  const actorId = await resolveAdminUserId(userId);
  const cleanIds = productIds.map(id => String(id).trim()).filter(Boolean);

  const result = await Product.updateMany(
    {
      isOrnate: true,
      ...buildProductIdentifierQuery(cleanIds),
    },
    {
      $set: {
        stockStatus: 'Out of Stock',
        'ornate.stockQty': 0,
        'meta.updatedAt': new Date(),
        ...(actorId ? { 'meta.updatedBy': actorId } : {}),
      },
    }
  );

  return {
    success: true,
    modifiedCount: result.modifiedCount,
    message: `Marked ${result.modifiedCount} selected product(s) as Out of Stock (Sold).`,
  };
}

// ------------------------------- sync ornate metal rate changes ----------------------------
async function syncOrnateMetalRateChanges(userId = null) {
  const actorId = await resolveAdminUserId(userId);
  const data = await callOrnateApi('GetLabelDataMetalRateChanges_API', 'MetalRateChanges');
  const labelDetails = data?.LabelDetail || [];

  if (labelDetails.length === 0) {
    return { success: true, count: 0, message: 'No metal rate changes found' };
  }

  let updatedCount = 0;
  let errorCount = 0;
  const errors = [];

  for (const label of labelDetails) {
    try {
      const uniqueLabelID = label.UniqueLabelID || label.BarcodeNo;
      if (!uniqueLabelID) continue;

      const todaysSalesValue = Number(label.TodaysSalesValue) || 0;
      const totalSalesAmt = Number(label.TotalSalesAmt) || 0;
      const goldAmt = Number(label.GoldAmt) || 0;
      const labourAmt = Number(label.LabourAmt) || 0;
      const mrp = Number(label.MRP) || 0;

      const newSalePrice = todaysSalesValue || totalSalesAmt || goldAmt || mrp || 0;

      if (newSalePrice > 0) {
        await Product.updateOne(
          {
            isOrnate: true,
            ...buildProductIdentifierQuery({
              sku: uniqueLabelID,
              barcode: label.BarcodeNo || uniqueLabelID,
              tagNo: label.LabelNo || uniqueLabelID,
            }),
          },
          {
            $set: {
              'pricing.mrp': mrp || newSalePrice,
              'pricing.salePrice': newSalePrice,
              'ornate.goldAmt': goldAmt,
              'ornate.labourAmt': labourAmt,
              'meta.updatedAt': new Date(),
              ...(actorId ? { 'meta.updatedBy': actorId } : {}),
            },
          }
        );
        updatedCount++;
      }
    } catch (err) {
      errorCount++;
      errors.push(`${label.UniqueLabelID || 'unknown'}: ${err.message}`);
      console.error(`[Ornate NX] Error updating metal rate for ${label.UniqueLabelID}:`, err.message);
    }
  }

  return { success: errorCount === 0, count: updatedCount, errorCount, errors: errors.slice(0, 20) };
}

// ------------------------------- resolve ornate target product filter ----------------------------
async function resolveOrnateTargetFilter({ productIds = [], groupIds = [] } = {}) {
  const targetIdSet = new Set(
    (Array.isArray(productIds) ? productIds : [])
      .map((id) => String(id || '').trim())
      .filter((id) => mongoose.isValidObjectId(id))
  );

  const validGroupIds = (Array.isArray(groupIds) ? groupIds : [])
    .map((id) => String(id || '').trim())
    .filter((id) => mongoose.isValidObjectId(id));

  if (validGroupIds.length > 0) {
    const selectedGroups = await ProductGroup.find({
      _id: { $in: validGroupIds },
      'meta.deletedAt': null,
    })
      .select('productIds')
      .lean();

    for (const grp of selectedGroups) {
      for (const pid of grp.productIds || []) {
        if (pid) targetIdSet.add(String(pid));
      }
    }
  }

  const hasExplicitSelection =
    (Array.isArray(productIds) && productIds.length > 0) || validGroupIds.length > 0;

  if (hasExplicitSelection && targetIdSet.size === 0) {
    return { empty: true, dbFilter: null };
  }

  return {
    empty: false,
    dbFilter: {
      isOrnate: true,
      'meta.deletedAt': null,
      ...(hasExplicitSelection
        ? { _id: { $in: Array.from(targetIdSet).map((id) => new mongoose.Types.ObjectId(id)) } }
        : {}),
    },
  };
}

// ------------------------------- apply markup to Ornate products using LabelNo & TodaysSalesValue ----------------------------
async function applyOrnateMarkupPrices(
  {
    markupPercentage = 0,
    mrpMarkupPercentage,
    overwriteExistingMrpMarkup = false,
    productIds = [],
    groupIds = [],
    previewOnly = false,
  } = {},
  userId = null
) {
  const actorId = await resolveAdminUserId(userId);
  const pct = Number(markupPercentage);
  const hasExplicitMrpPct =
    mrpMarkupPercentage !== undefined &&
    mrpMarkupPercentage !== null &&
    mrpMarkupPercentage !== '' &&
    Number.isFinite(Number(mrpMarkupPercentage));

  // 1. Fetch live Ornate ERP label data
  const data = await fetchOrnateLabelData('0');
  const status = data?.Status?.[0]?.Status;
  if (status !== 'Sucess') {
    clearCachedOrnateToken();
    throw new Error(`Ornate ERP returned failure: ${JSON.stringify(data?.Status || data)}`);
  }

  const labelDetails = Array.isArray(data?.LabelDetail) ? data.LabelDetail : [];

  // Map Ornate records strictly by LabelNo (and retain TodaysSalesValue)
  const erpByLabelNo = new Map();
  for (const label of labelDetails) {
    if (!label || label.IsBlankTable) continue;
    const rawLabelNo = String(label.LabelNo || '').trim();
    if (!rawLabelNo) continue;

    const key = rawLabelNo.toLowerCase();
    const todaysSalesValue = Number(label.TodaysSalesValue) || 0;
    const existingEntry = erpByLabelNo.get(key);
    if (!existingEntry || (existingEntry.todaysSalesValue <= 0 && todaysSalesValue > 0)) {
      erpByLabelNo.set(key, {
        labelNo: rawLabelNo,
        todaysSalesValue,
        erpMrp: Number(label.MRP) || 0,
      });
    }
  }

  // 2. Scope strictly to requested productIds / groupIds when provided,
  //    otherwise only existing isOrnate products in DB (never upsert new rows)
  const { empty, dbFilter } = await resolveOrnateTargetFilter({ productIds, groupIds });

  if (empty || !dbFilter) {
    return {
      success: true,
      previewOnly: Boolean(previewOnly),
      markupPercentage: pct,
      totalChecked: 0,
      erpTotalLabels: erpByLabelNo.size,
      matchedCount: 0,
      updatedCount: 0,
      unmatchedCount: 0,
      skippedZeroSalesCount: 0,
      items: [],
    };
  }

  const dbProducts = await Product.find(dbFilter)
    .select('_id basicInfo.title basicInfo.sku ornate.tagNo pricing')
    .lean();

  let matchedCount = 0;
  let updatedCount = 0;
  let unmatchedCount = 0;
  let skippedZeroSalesCount = 0;
  const bulkOps = [];
  const updatedProductIds = [];
  const previewItems = [];

  for (const prod of dbProducts) {
    const tagNo = String(prod.ornate?.tagNo || '').trim();
    const sku = String(prod.basicInfo?.sku || '').trim();

    const matchedErp =
      (tagNo && erpByLabelNo.get(tagNo.toLowerCase())) ||
      (sku && erpByLabelNo.get(sku.toLowerCase())) ||
      null;

    if (!matchedErp) {
      unmatchedCount += 1;
      continue;
    }

    const todaysSalesValue = matchedErp.todaysSalesValue;
    if (!(todaysSalesValue > 0)) {
      skippedZeroSalesCount += 1;
      continue;
    }

    matchedCount += 1;
    const markupAmount = Math.round((todaysSalesValue * pct) / 100);
    const newSalePrice = todaysSalesValue + markupAmount;
    const existingMrpPct = Number(prod.pricing?.mrpMarkupPercentage) || 0;
    let mrpMarkupPct = existingMrpPct;
    if (hasExplicitMrpPct) {
      if (overwriteExistingMrpMarkup || existingMrpPct <= 0) {
        mrpMarkupPct = Number(mrpMarkupPercentage);
      }
    }
    const newMrp =
      mrpMarkupPct > 0
        ? Math.round(newSalePrice * (1 + mrpMarkupPct / 100))
        : newSalePrice;

    if (previewItems.length < 200) {
      previewItems.push({
        productId: prod._id,
        title: prod.basicInfo?.title || 'Ornate Product',
        labelNo: matchedErp.labelNo,
        sku: sku || tagNo || matchedErp.labelNo,
        previousSalePrice: Number(prod.pricing?.salePrice) || 0,
        todaysSalesValue,
        markupPercentage: pct,
        mrpMarkupPercentage: mrpMarkupPct,
        newSalePrice,
        newMrp,
      });
    }

    if (!previewOnly) {
      bulkOps.push({
        updateOne: {
          filter: { _id: prod._id, isOrnate: true, 'meta.deletedAt': null },
          update: {
            $set: {
              'pricing.ornatePrice': todaysSalesValue,
              'pricing.costPrice': todaysSalesValue,
              'pricing.markupPercentage': pct,
              'pricing.mrpMarkupPercentage': mrpMarkupPct,
              'pricing.calculatedPrice': newSalePrice,
              'pricing.salePrice': newSalePrice,
              'pricing.mrp': newMrp,
              'meta.updatedAt': new Date(),
              ...(actorId ? { 'meta.updatedBy': actorId } : {}),
            },
          },
        },
      });
      updatedProductIds.push(prod._id);
    }
  }

  if (!previewOnly && bulkOps.length > 0) {
    const bulkResult = await Product.bulkWrite(bulkOps, { ordered: false });
    updatedCount = bulkResult?.modifiedCount ?? bulkResult?.nModified ?? bulkOps.length;

    // Recalculate group min/max/representative price once per affected group
    const affectedGroups = await ProductGroup.find({
      productIds: { $in: updatedProductIds },
      status: 'active',
      'meta.deletedAt': null,
    })
      .select('_id')
      .lean();

    for (const grp of affectedGroups) {
      await productGroupService.recalculateGroupRepresentative(grp._id);
    }
  }

  return {
    success: true,
    previewOnly: Boolean(previewOnly),
    markupPercentage: pct,
    totalChecked: dbProducts.length,
    erpTotalLabels: erpByLabelNo.size,
    matchedCount,
    updatedCount,
    unmatchedCount,
    skippedZeroSalesCount,
    items: previewItems,
  };
}

// ------------------------------- run ornate full sync ----------------------------
async function runOrnateFullSync(userId = null) {
  const results = {};

  try {
    const eventRes = await getOrnateEvents();
    const eventList = eventRes?.EventList || [];
    results.events = eventList;

    // Baseline: label sync (new/modified products)
    results.labelSync = await syncOrnateLabels(undefined, null, userId);

    // Check & sync sold labels
    results.soldSync = await syncOrnateSoldLabels(undefined, userId);

    // Check for metal rate changes
    const hasRateEvent = eventList.some((evt) => evt.EventId === 4 || evt.EventID === 4);
    if (hasRateEvent) {
      results.metalRateSync = await syncOrnateMetalRateChanges(userId);
    }

    const success = [results.labelSync, results.soldSync, results.metalRateSync].filter(Boolean).every((result) => result.success);
    return { success, results };
  } catch (err) {
    console.error('[Ornate NX] Full Sync Error:', err.message);
    throw err;
  }
}

// ------------------------------- test ornate connection ----------------------------
async function testOrnateConnection() {
  const start = Date.now();
  const { baseUrl } = await getTenantOrnateConfig();
  try {
    const token = await getOrnateToken(true);
    const latencyMs = Date.now() - start;
    return {
      success: true,
      latencyMs,
      token,
      baseUrl,
      message: `Successfully connected to Ornate ERP in ${latencyMs}ms`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return {
      success: false,
      latencyMs,
      baseUrl,
      error: err.message,
      suggestion: 'Verify Ornate ERP credentials in Settings and confirm the Ornate API host/port is reachable.',
    };
  }
}

// ------------------------------- push order to ornate ----------------------------
async function pushOrderToOrnate(orderId) {
  try {
    let OrderModel;
    try {
      OrderModel = mongoose.model('Order');
    } catch {
      return null;
    }

    const token = await getOrnateToken();
    const order = await OrderModel.findById(orderId)
      .populate('user')
      .populate('orderItems.product');

    if (!order) {
      throw new Error(`Order ${orderId} not found`);
    }

    const address = order.shippingAddress || {};
    const user = order.user || {};

    const orderVouNo = `ORD-${order._id.toString().slice(-6).toUpperCase()}`;
    const createdAt = new Date(order.createdAt || Date.now());
    const orderVouDate = `${String(createdAt.getMonth() + 1).padStart(2, '0')}/${String(createdAt.getDate()).padStart(2, '0')}/${createdAt.getFullYear()}`;

    const rawMethod = (order.paymentInfo?.paymentMethod || '').toUpperCase();
    const paymentMode = rawMethod === 'COD' ? 'COD' : (rawMethod || 'Net Banking');
    const paymentBankName = rawMethod === 'COD' ? 'COD' : 'Net Banking';
    const refNo = order._id.toString().slice(-12).toUpperCase();

    const orderMst = [
      {
        OrderVouNo: orderVouNo,
        OrderVouDate: orderVouDate,
        OrderAmt: String(order.totalPrice || order.totalAmount || 0),
        PaymentMode: paymentMode,
        PaymentAmt: String(order.totalPrice || order.totalAmount || 0),
        PaymentBankName: paymentBankName,
        Remarks: paymentMode,
        Refno: refNo,
        CustomerName:
          user.name ||
          `${address.firstName || ''} ${address.lastName || ''}`.trim() ||
          'Customer',
        BlockNo: address.apartment || '',
        BuildingName: address.street || '',
        Street: address.street || '',
        Area: address.city || '',
        City: address.city || '',
        State: address.state || '',
        Pincode: address.zipCode || address.pincode || '',
        Country: address.country || 'India',
        EmailId: user.email || 'customer@jewels.in',
        MobileNo: address.phone || user.phone || '9999999999',
      },
    ];

    const orderTran = (order.orderItems || []).map((item, idx) => {
      const prod = item.product || {};
      const delDate = new Date();
      delDate.setDate(delDate.getDate() + 7);
      const deliveryDateStr = `${String(delDate.getMonth() + 1).padStart(2, '0')}/${String(delDate.getDate()).padStart(2, '0')}/${delDate.getFullYear()}`;

      return {
        OrderVouNo: orderVouNo,
        UniqueLabelID: prod.uniqueLabelID || prod.sku || `ITEM-${idx + 1}`,
        CompanyCode: prod.companyCode || 'MFG',
        ItemName: prod.title || prod.itemName || 'Jewellery',
        GrossWt: String(prod.grossWt || 0),
        NetWt: String(prod.netWt || 0),
        Pcs: String(prod.pcs || 1),
        Qty: String(item.quantity || 1),
        DeliveryDate: deliveryDateStr,
      };
    });

    const { baseUrl, username, password, timeout } = await getTenantOrnateConfig();
    const response = await axios.post(
      `${baseUrl}/PlaceOrderData_API`,
      {
        Token: [
          {
            UserName: username,
            Password: password,
            Token: token,
          },
        ],
        OrderMst: orderMst,
        OrderTran: orderTran,
      },
      { headers: { 'Content-Type': 'application/json' }, timeout }
    );

    return response.data;
  } catch (err) {
    console.error(
      `[Ornate NX] Failed to push order ${orderId} to Ornate ERP:`,
      err?.response?.data || err.message
    );
    return null;
  }
}

module.exports = {
  ...ornateUtils,
  getOrnateErpCategories,
  syncOrnateLabels,
  getImageSyncStatus,
  syncOrnateSoldLabels,
  getOrnateErpSoldLabels,
  syncSpecificSoldLabels,
  syncOrnateMetalRateChanges,
  applyOrnateMarkupPrices,
  runOrnateFullSync,
  testOrnateConnection,
  pushOrderToOrnate,
};
