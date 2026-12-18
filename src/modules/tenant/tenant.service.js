const Tenant = require('./tenant.model');
const mongoose = require('mongoose');
const env = require('../../config/env');
const {
  SYSTEM_MODULES,
  VALID_MODULE_IDS,
  attachModuleConnections,
} = require('./tenant.modules');
const moduleService = require('../module/module.service');
const frontendService = require('../frontend/frontend.service');
const { syncTenantReferenceData, getTenantSeedPreview } = require('./tenant.sync');
const { escapeRegex } = require('../../utils/string');
const ApiError = require('../../utils/ApiError');
const { getPagination, getPaginationMeta } = require('../../utils/pagination');
const { encryptDatabaseUrl, decryptDatabaseUrl } = require('../../utils/encryption');
const { invalidateTenantLookupCache } = require('../../middleware/tenant.middleware');
const tenantDbManager = require('../../db/tenantDbManager');
const redisClient = require('../../utils/redisClient');

class TenantService {
  withDecryptedDatabaseUrl(tenant) {
    if (!tenant) return tenant;
    const obj = typeof tenant.toObject === 'function' ? tenant.toObject() : { ...tenant };
    if (obj.databaseUrl !== undefined) {
      obj.databaseUrl = decryptDatabaseUrl(obj.databaseUrl);
    }
    return obj;
  }

  withEncryptedDatabaseUrl(tenant) {
    if (!tenant) return tenant;
    const obj = typeof tenant.toObject === 'function' ? tenant.toObject() : { ...tenant };
    if (obj.databaseUrl !== undefined) {
      const decrypted = decryptDatabaseUrl(obj.databaseUrl);
      const withoutQuery = String(decrypted || '').split('?')[0].replace(/\/+$/, '');
      const dbMatch = withoutQuery.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^/]+)$/i);
      const hostMatch = withoutQuery.match(/^mongodb(?:\+srv)?:\/\/(?:[^@]+@)?([^/]+)$/i);
      obj.databaseName = dbMatch?.[1] || hostMatch?.[1] || '—';
      obj.databaseUrl = /^mongodb(\+srv)?:\/\//i.test(String(obj.databaseUrl || '').trim())
        ? encryptDatabaseUrl(obj.databaseUrl)
        : obj.databaseUrl;
    }
    return obj;
  }

  normalizeModules(modulesInput) {
    if (!Array.isArray(modulesInput)) return [];
    const unique = new Set();
    for (const mod of modulesInput) {
      const id = String(mod || '').trim();
      if (id && id !== 'tenants' && VALID_MODULE_IDS.has(id)) {
        unique.add(id);
      }
    }
    return Array.from(unique);
  }

  // ------------------------------- get all available system modules ----------------------------
  async getAvailableModules() {
    const dbModules = await moduleService.getAll();
    const sysMap = new Map(SYSTEM_MODULES.map((m) => [m.id, m]));

    const sourceModules = dbModules.length > 0
      ? dbModules.map((m) => {
          const modSlug = m.slug || m.moduleId || m.id;
          const sys = sysMap.get(modSlug);
          return {
            id: modSlug,
            slug: modSlug,
            title: m.name || sys?.title || modSlug,
            group: m.group || sys?.group || 'General',
            path: m.path || sys?.path || '',
            status: m.status || 'active',
            apiPrefixes: sys?.apiPrefixes || [],
          };
        })
      : SYSTEM_MODULES.map((m) => ({ ...m, slug: m.id, status: 'active' }));

    const enrichedModules = attachModuleConnections(sourceModules);

    const groupOrder = [];
    const groupMap = {};

    for (const mod of enrichedModules) {
      if (!groupMap[mod.group]) {
        groupOrder.push(mod.group);
        groupMap[mod.group] = {
          group: mod.group,
          modules: [],
        };
      }
      groupMap[mod.group].modules.push(mod);
    }

    return {
      modules: enrichedModules,
      groups: groupOrder.map((g) => groupMap[g]),
      totalModules: enrichedModules.length,
    };
  }

  /**
   * Builds a full MongoDB connection URL on the configured cluster (TENANT_CLUSTER_URI or MONGODB_URI)
   * for a given tenant database name.
   */
  buildClusterDatabaseUrl(rawDbName) {
    const dbName = String(rawDbName || '').trim();
    if (!dbName) {
      throw new ApiError(400, 'Database name (db_name) is required');
    }
    if (!/^[a-zA-Z0-9_-]{1,63}$/.test(dbName)) {
      throw new ApiError(
        400,
        'Database name may only contain letters, numbers, underscores (_), and hyphens (-), up to 63 characters'
      );
    }

    const reservedNames = new Set(['admin', 'local', 'config']);
    if (reservedNames.has(dbName.toLowerCase())) {
      throw new ApiError(400, `Database name "${dbName}" is reserved by MongoDB`);
    }

    const masterDbName = mongoose.connection?.readyState === 1 ? mongoose.connection.name : '';
    if (masterDbName && dbName.toLowerCase() === String(masterDbName).toLowerCase()) {
      throw new ApiError(400, `Database name "${dbName}" cannot match the Master database`);
    }

    const baseClusterUri = String(env.TENANT_CLUSTER_URI || env.MONGODB_URI || '').trim();
    const match = baseClusterUri.match(
      /^(mongodb(?:\+srv)?:\/\/[^/?#]+)(?:\/([^?#]*))?(\?[^#]*)?$/i
    );
    if (!match) {
      throw new ApiError(500, 'Cluster MONGODB_URI is missing or invalid in server environment');
    }

    return `${match[1]}/${dbName}${match[3] || ''}`;
  }

  /**
   * Resolves the effective tenant database URL from either an explicit full MongoDB URL
   * or a cluster database name (`db_name` / `dbName` / `databaseName`).
   */
  resolveTenantDatabaseUrl(data = {}) {
    const rawUrlInput = decryptDatabaseUrl(data.databaseUrl);
    if (rawUrlInput && /^mongodb(?:\+srv)?:\/\//i.test(rawUrlInput)) {
      return rawUrlInput;
    }

    const dbNameInput = String(
      data.db_name || data.dbName || data.databaseName || rawUrlInput || ''
    ).trim();

    return this.buildClusterDatabaseUrl(dbNameInput);
  }

  // ------------------------------- create tenant ----------------------------
  async create(data = {}) {
    const name = String(data.name || '').trim();
    const websiteUrl = String(data.websiteUrl || '').trim();

    if (!name) throw new ApiError(400, 'Tenant / client name is required');

    const databaseUrl = this.resolveTenantDatabaseUrl(data);

    const existing = await Tenant.findOne({
      name: new RegExp(`^${escapeRegex(name)}$`, 'i'),
      'meta.deletedAt': null,
    });
    if (existing) {
      throw new ApiError(409, `Tenant "${name}" already exists`);
    }

    const existingTenants = await Tenant.find({ 'meta.deletedAt': null })
      .select('name databaseUrl')
      .lean();
    const duplicateDbTenant = existingTenants.find(
      (t) => decryptDatabaseUrl(t.databaseUrl) === databaseUrl
    );
    if (duplicateDbTenant) {
      throw new ApiError(
        409,
        `Database is already assigned to tenant "${duplicateDbTenant.name}"`
      );
    }

    const allowedModules = this.normalizeModules(data.allowedModules);
    const frontendDoc = await frontendService.resolveFrontend(data.selectedFrontend);
    const selectedFrontend = frontendDoc?._id || null;
    const themeId =
      data.themeId && mongoose.Types.ObjectId.isValid(String(data.themeId))
        ? new mongoose.Types.ObjectId(String(data.themeId))
        : null;
    const status = data.status === 'inactive' ? 'inactive' : 'active';

    const newTenantId = new mongoose.Types.ObjectId();

    const syncResult = await moduleService.syncTenantDatabaseModules({
      _id: newTenantId,
      name,
      databaseUrl,
      allowedModules,
      selectedFrontend,
      selectedFrontendKey: frontendDoc?.key || 'frontend-a',
      themeId,
      status,
    });
    if (syncResult?.error) {
      throw new ApiError(
        400,
        `Failed to connect to database URL or update modules table: ${syncResult.error}`
      );
    }

    const adminSeedResult = await syncTenantReferenceData(
      { _id: newTenantId, name, databaseUrl },
      ['users']
    );
    if (adminSeedResult?.error) {
      throw new ApiError(
        400,
        `Failed to seed default admin user into tenant database: ${adminSeedResult.error}`
      );
    }

    const created = await Tenant.create({
      _id: newTenantId,
      name,
      databaseUrl: encryptDatabaseUrl(databaseUrl),
      websiteUrl,
      allowedModules,
      selectedFrontend,
      themeId,
      status,
    });

    const populated = await Tenant.findById(created._id)
      .populate('selectedFrontend', 'key name tagline previewAccent previewBg status')
      .lean();
    invalidateTenantLookupCache();
    const result = this.withEncryptedDatabaseUrl(populated || created);
    result.moduleSync = syncResult;
    result.adminUserSeed = adminSeedResult;
    return result;
  }

  // ------------------------------- get one tenant ----------------------------
  async getOne(id) {
    const item = await Tenant.findOne({ _id: id, 'meta.deletedAt': null })
      .populate('selectedFrontend', 'key name tagline previewAccent previewBg status')
      .lean();
    if (!item) {
      throw new ApiError(404, 'Tenant not found');
    }
    return this.withEncryptedDatabaseUrl(item);
  }

  // ------------------------------- get all tenants ----------------------------
  async getAll(queryParams = {}) {
    const { page, limit, skip } = getPagination(queryParams);
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      filter.status = queryParams.status;
    }

    const search = String(queryParams.search || '').trim();
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      const allItems = await Tenant.find(filter)
        .populate('selectedFrontend', 'key name tagline previewAccent previewBg status')
        .sort({ 'meta.createdAt': -1 })
        .lean();

      const matched = allItems
        .filter((item) => {
          const decryptedUrl = decryptDatabaseUrl(item.databaseUrl);
          return (
            rx.test(item.name || '') ||
            rx.test(item.websiteUrl || '') ||
            rx.test(decryptedUrl || '')
          );
        })
        .map((item) => this.withEncryptedDatabaseUrl(item));

      return {
        items: matched.slice(skip, skip + limit),
        pagination: getPaginationMeta(matched.length, page, limit),
      };
    }

    const [items, total] = await Promise.all([
      Tenant.find(filter)
        .populate('selectedFrontend', 'key name tagline previewAccent previewBg status')
        .sort({ 'meta.createdAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Tenant.countDocuments(filter),
    ]);

    return {
      items: items.map((item) => this.withEncryptedDatabaseUrl(item)),
      pagination: getPaginationMeta(total, page, limit),
    };
  }

  // ------------------------------- get tenants lookup ----------------------------
  async getLookup() {
    return await Tenant.find({ 'meta.deletedAt': null, status: 'active' })
      .sort({ name: 1 })
      .select('_id name websiteUrl allowedModules status')
      .lean();
  }

  // ------------------------------- get access config for tenant ----------------------------
  async getAccessConfig({ tenantId, name, databaseUrl } = {}) {
    let tenant = null;

    if (tenantId) {
      tenant = await Tenant.findOne({ _id: tenantId, 'meta.deletedAt': null })
        .select('_id name websiteUrl allowedModules status')
        .lean();
    } else if (name) {
      tenant = await Tenant.findOne({
        name: new RegExp(`^${escapeRegex(String(name).trim())}$`, 'i'),
        'meta.deletedAt': null,
      })
        .select('_id name websiteUrl allowedModules status')
        .lean();
    } else if (databaseUrl) {
      const targetDbUrl = decryptDatabaseUrl(databaseUrl);
      const candidates = await Tenant.find({ 'meta.deletedAt': null })
        .select('_id name websiteUrl allowedModules status databaseUrl')
        .lean();
      tenant = candidates.find((t) => decryptDatabaseUrl(t.databaseUrl) === targetDbUrl) || null;
    } else {
      return { restricted: false, allowedModules: null, tenant: null };
    }

    if (!tenant) {
      return { restricted: false, allowedModules: null, tenant: null };
    }

    if (tenant.status !== 'active') {
      return {
        restricted: true,
        inactive: true,
        allowedModules: [],
        tenant: {
          _id: tenant._id,
          name: tenant.name,
          websiteUrl: tenant.websiteUrl,
          status: tenant.status,
        },
      };
    }

    return {
      restricted: true,
      inactive: false,
      allowedModules: Array.isArray(tenant.allowedModules) ? tenant.allowedModules : [],
      tenant: {
        _id: tenant._id,
        name: tenant.name,
        websiteUrl: tenant.websiteUrl,
        status: tenant.status,
      },
    };
  }

  // ------------------------------- update tenant ----------------------------
  async update(id, data = {}) {
    const current = await Tenant.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!current) {
      throw new ApiError(404, 'Tenant not found');
    }

    const updatePayload = {};

    if (data.name !== undefined) {
      const name = String(data.name || '').trim();
      if (!name) throw new ApiError(400, 'Tenant / client name cannot be empty');
      const existing = await Tenant.findOne({
        name: new RegExp(`^${escapeRegex(name)}$`, 'i'),
        _id: { $ne: id },
        'meta.deletedAt': null,
      });
      if (existing) {
        throw new ApiError(409, `Tenant "${name}" already exists`);
      }
      updatePayload.name = name;
    }

    const effectiveDatabaseUrl = decryptDatabaseUrl(current.databaseUrl);

    if (data.websiteUrl !== undefined) {
      updatePayload.websiteUrl = String(data.websiteUrl || '').trim();
    }

    if (data.allowedModules !== undefined) {
      updatePayload.allowedModules = this.normalizeModules(data.allowedModules);
    }

    let selectedFrontendKey;
    if (data.selectedFrontend !== undefined) {
      const frontendDoc = await frontendService.resolveFrontend(data.selectedFrontend);
      updatePayload.selectedFrontend = frontendDoc?._id || null;
      selectedFrontendKey = frontendDoc?.key || 'frontend-a';
    }

    if (data.themeId !== undefined) {
      updatePayload.themeId =
        data.themeId && mongoose.Types.ObjectId.isValid(String(data.themeId))
          ? new mongoose.Types.ObjectId(String(data.themeId))
          : null;
    }

    if (data.status !== undefined) {
      updatePayload.status = data.status === 'inactive' ? 'inactive' : 'active';
    }

    const mergedTenant = {
      ...current,
      ...updatePayload,
      ...(selectedFrontendKey ? { selectedFrontendKey } : {}),
      databaseUrl: effectiveDatabaseUrl,
    };
    const syncResult = await moduleService.syncTenantDatabaseModules(mergedTenant);
    if (syncResult?.error) {
      throw new ApiError(
        400,
        `Failed to connect to database URL or update modules table: ${syncResult.error}`
      );
    }

    const item = await Tenant.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: updatePayload },
      { returnDocument: 'after', runValidators: true }
    ).populate('selectedFrontend', 'key name tagline previewAccent previewBg status');

    if (!item) {
      throw new ApiError(404, 'Tenant not found');
    }

    invalidateTenantLookupCache();
    await tenantDbManager.closeTenantConnection(id);
    await redisClient.deleteTenantCache(id, item.name);

    const result = this.withEncryptedDatabaseUrl(item);
    result.moduleSync = syncResult;
    return result;
  }

  // ------------------------------- get seed preview for tenant ----------------------------
  async getSeedPreview(id) {
    const tenant = await Tenant.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!tenant) {
      throw new ApiError(404, 'Tenant not found');
    }
    return await getTenantSeedPreview(this.withDecryptedDatabaseUrl(tenant));
  }

  // ------------------------------- seed categories & master tables for tenant ----------------------------
  async seedReferenceData(id, collections = null) {
    const tenant = await Tenant.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!tenant) {
      throw new ApiError(404, 'Tenant not found');
    }

    const referenceDataSync = await syncTenantReferenceData(this.withDecryptedDatabaseUrl(tenant), collections);
    if (referenceDataSync?.error) {
      throw new ApiError(
        400,
        `Failed to seed categories & master tables: ${referenceDataSync.error}`
      );
    }

    await redisClient.deleteTenantCache(id, tenant.name);

    return referenceDataSync;
  }

  // ------------------------------- delete tenant ----------------------------
  async delete(id) {
    const item = await Tenant.findOneAndUpdate(
      { _id: id, 'meta.deletedAt': null },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } },
      { returnDocument: 'after' }
    );

    if (!item) {
      throw new ApiError(404, 'Tenant not found');
    }

    await moduleService.syncTenantDatabaseModules(this.withDecryptedDatabaseUrl(item));
    invalidateTenantLookupCache();
    await tenantDbManager.closeTenantConnection(id);
    await redisClient.deleteTenantCache(id, item.name);

    return { message: 'Tenant deleted successfully', id };
  }

  // ------------------------------- bulk delete tenants ----------------------------
  async bulkDelete(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new ApiError(400, 'Please provide an array of tenant IDs to delete');
    }

    const targets = await Tenant.find({ _id: { $in: ids }, 'meta.deletedAt': null }).lean();

    const result = await Tenant.updateMany(
      { _id: { $in: ids }, 'meta.deletedAt': null },
      { $set: { status: 'inactive', 'meta.deletedAt': new Date() } }
    );

    await Promise.all(
      targets.map((tenant) =>
        moduleService.syncTenantDatabaseModules({
          ...this.withDecryptedDatabaseUrl(tenant),
          status: 'inactive',
        })
      )
    );
    invalidateTenantLookupCache();
    await Promise.all(
      targets.map(async (tenant) => {
        await tenantDbManager.closeTenantConnection(tenant._id);
        await redisClient.deleteTenantCache(tenant._id, tenant.name);
      })
    );

    return {
      message: `${result.modifiedCount} tenant(s) deleted successfully`,
      deletedCount: result.modifiedCount,
      ids,
    };
  }
}

module.exports = new TenantService();
