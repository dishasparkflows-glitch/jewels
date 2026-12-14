const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../config/env');
const { decryptDatabaseUrl } = require('../utils/encryption');
const { ensureTenantModelsRegistered } = require('./tenantModels');

const MAX_TENANT_CONNECTIONS = Math.max(5, Number(env.TENANT_DB_MAX_CONNECTIONS) || 50);
const MAX_POOL_SIZE = Math.max(2, Number(env.TENANT_DB_MAX_POOL_SIZE) || 10);
const MIN_POOL_SIZE = Math.max(0, Number(env.TENANT_DB_MIN_POOL_SIZE) || 1);
const CONNECT_TIMEOUT_MS = Math.max(2000, Number(env.TENANT_DB_CONNECT_TIMEOUT_MS) || 8000);
const SERVER_SELECTION_TIMEOUT_MS = Math.max(
  2000,
  Number(env.TENANT_DB_SERVER_SELECTION_TIMEOUT_MS) || 8000
);

function hashDatabaseUrl(url) {
  return crypto.createHash('sha256').update(String(url)).digest('hex');
}

function redactMongoUri(uri = '') {
  return String(uri).replace(/(mongodb(?:\+srv)?:\/\/)([^@/]+)@/i, '$1***:***@');
}

function isValidMongoUri(uri = '') {
  return /^mongodb(?:\+srv)?:\/\/.+/i.test(String(uri || '').trim());
}

class TenantDbManager {
  constructor() {
    /** @type {Map<string, { tenantId: string, tenantName: string, connection: import('mongoose').Connection, urlHash: string, createdAt: number, lastUsedAt: number }>} */
    this.connections = new Map();
    /** @type {Map<string, Promise<import('mongoose').Connection>>} */
    this.pendingConnections = new Map();
  }

  /**
   * Returns a healthy cached Mongoose Connection for the given tenant, or creates one.
   * Deduplicates simultaneous connection attempts for the same tenantId.
   */
  async getTenantConnection(tenant) {
    const tenantId = tenant?._id ? String(tenant._id) : '';
    if (!tenantId) {
      const err = new Error('Tenant ID is required to establish tenant database connection');
      err.statusCode = 400;
      throw err;
    }

    const decryptedUrl = decryptDatabaseUrl(tenant.databaseUrl);
    if (!decryptedUrl || !isValidMongoUri(decryptedUrl)) {
      const err = new Error('Tenant database configuration is invalid or missing');
      err.statusCode = 500;
      throw err;
    }

    const urlHash = hashDatabaseUrl(decryptedUrl);
    const cached = this.connections.get(tenantId);

    if (cached) {
      const state = cached.connection?.readyState;
      if (cached.urlHash === urlHash && state === 1) {
        cached.lastUsedAt = Date.now();
        ensureTenantModelsRegistered(cached.connection);
        return cached.connection;
      }

      if (cached.urlHash === urlHash && state === 2 && this.pendingConnections.has(tenantId)) {
        return this.pendingConnections.get(tenantId);
      }

      // Stale, disconnected, or rotated databaseUrl -> close old connection before reconnecting
      await this.closeTenantConnection(tenantId);
    }

    if (this.pendingConnections.has(tenantId)) {
      return this.pendingConnections.get(tenantId);
    }

    const connectPromise = this._createAndCacheConnection({
      tenantId,
      tenantName: tenant.name || tenantId,
      databaseUrl: decryptedUrl,
      urlHash,
    }).finally(() => {
      if (this.pendingConnections.get(tenantId) === connectPromise) {
        this.pendingConnections.delete(tenantId);
      }
    });

    this.pendingConnections.set(tenantId, connectPromise);
    return connectPromise;
  }

  async _createAndCacheConnection({ tenantId, tenantName, databaseUrl, urlHash }) {
    if (this.connections.size >= MAX_TENANT_CONNECTIONS) {
      await this._evictLeastRecentlyUsed();
    }

    const conn = mongoose.createConnection(databaseUrl, {
      maxPoolSize: MAX_POOL_SIZE,
      minPoolSize: MIN_POOL_SIZE,
      maxIdleTimeMS: 60_000,
      serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
      connectTimeoutMS: CONNECT_TIMEOUT_MS,
      socketTimeoutMS: 45_000,
    });

    conn.on('error', (err) => {
      console.error(
        `❌ [TenantDB:${tenantName}] Connection error (${redactMongoUri(databaseUrl)}):`,
        err?.message || err
      );
    });

    conn.on('disconnected', () => {
      console.warn(`⚠️ [TenantDB:${tenantName}] Disconnected`);
      const entry = this.connections.get(tenantId);
      if (entry && entry.connection === conn) {
        this.connections.delete(tenantId);
      }
    });

    try {
      await conn.asPromise();
      ensureTenantModelsRegistered(conn);

      const now = Date.now();
      this.connections.set(tenantId, {
        tenantId,
        tenantName,
        connection: conn,
        urlHash,
        createdAt: now,
        lastUsedAt: now,
      });

      console.log(`✅ [TenantDB:${tenantName}] Connected (${conn.name || 'tenant_db'})`);
      return conn;
    } catch (error) {
      try {
        await conn.close();
      } catch {
        // Ignore cleanup failure after unsuccessful connect
      }

      const isTimeout =
        /timed out|timeout|ETIMEDOUT|ECONNREFUSED|ENOTFOUND/i.test(error?.message || '') ||
        error?.name === 'MongooseServerSelectionError';
      const wrapped = new Error(
        isTimeout
          ? `Tenant database connection timed out or is unreachable for ${tenantName}`
          : `Failed to connect to tenant database for ${tenantName}`
      );
      wrapped.statusCode = 503;
      wrapped.cause = error;
      throw wrapped;
    }
  }

  /**
   * Resolves a tenant from Master DB by tenantId and acquires a healthy tenant connection
   * (used by background workers running outside HTTP requests).
   */
  async getTenantConnectionByTenantId(tenantId) {
    const id = tenantId ? String(tenantId) : '';
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return null;
    }

    const Tenant = require('../modules/tenant/tenant.model');
    const tenant = await Tenant.findOne({ _id: id, 'meta.deletedAt': null }).lean();
    if (!tenant || tenant.status !== 'active') {
      return null;
    }
    return this.getTenantConnection(tenant);
  }

  async _evictLeastRecentlyUsed() {
    let oldestKey = null;
    let oldestTime = Infinity;

    for (const [key, entry] of this.connections.entries()) {
      if (entry.lastUsedAt < oldestTime) {
        oldestTime = entry.lastUsedAt;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      console.log(`🧹 [TenantDB] Evicting LRU tenant connection (${oldestKey})`);
      await this.closeTenantConnection(oldestKey);
    }
  }

  async closeTenantConnection(tenantId) {
    const key = String(tenantId || '');
    const entry = this.connections.get(key);
    this.connections.delete(key);

    if (entry?.connection) {
      try {
        await entry.connection.close();
      } catch (err) {
        console.warn(`⚠️ [TenantDB] Error closing connection for ${key}:`, err.message);
      }
    }
  }

  async closeAllTenantConnections() {
    const entries = Array.from(this.connections.keys());
    await Promise.allSettled(entries.map((id) => this.closeTenantConnection(id)));
  }

  getStats() {
    const tenants = [];
    for (const entry of this.connections.values()) {
      tenants.push({
        tenantId: entry.tenantId,
        tenantName: entry.tenantName,
        dbName: entry.connection?.name || null,
        readyState: entry.connection?.readyState ?? 0,
        lastUsedAt: new Date(entry.lastUsedAt).toISOString(),
      });
    }
    return {
      activeCount: tenants.length,
      pendingCount: this.pendingConnections.size,
      maxConnections: MAX_TENANT_CONNECTIONS,
      tenants,
    };
  }
}

module.exports = new TenantDbManager();
module.exports.TenantDbManager = TenantDbManager;
