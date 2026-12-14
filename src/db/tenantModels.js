const mongoose = require('mongoose');
const { getRequestContext } = require('../utils/context');
const { applyMetaPluginIfNeeded } = require('../utils/metaPlugin');
const { applyTenantFieldPlugin } = require('./tenantPlugin');

/**
 * Models that MUST always stay pinned to the Master DB (`mongoose.connection`),
 * regardless of whether a tenant context is active.
 */
const MASTER_ONLY_MODELS = new Set(['Tenant', 'Frontend']);

const registeredSchemas = new Map();
const tenantModelProxies = new Map();

function ensureModelOnConnection(conn, name) {
  if (!conn) return null;
  if (conn.models?.[name]) {
    return conn.models[name];
  }
  const entry = registeredSchemas.get(name);
  if (!entry) {
    throw new Error(`Model "${name}" is not registered in tenant schema registry`);
  }
  return conn.model(entry.name, entry.schema, entry.collection);
}

/**
 * Eagerly compiles all registered tenant models onto a tenant connection
 * so cross-model `.populate()` and dynamic model lookups never hit MissingSchemaError.
 */
function ensureTenantModelsRegistered(conn) {
  if (!conn) return;
  for (const [name, entry] of registeredSchemas.entries()) {
    if (!conn.models?.[name]) {
      conn.model(entry.name, entry.schema, entry.collection);
    }
  }
}

function resolveModelInstance(name, masterModel) {
  if (MASTER_ONLY_MODELS.has(name)) {
    return masterModel;
  }
  const tenantDb = getRequestContext('tenantDb');
  if (tenantDb) {
    return ensureModelOnConnection(tenantDb, name);
  }
  return masterModel;
}

function createTenantAwareProxy(name, masterModel) {
  return new Proxy(masterModel, {
    get(target, prop) {
      // Proxy invariant: non-configurable/non-writable `prototype` on target must match target.prototype
      if (prop === 'prototype') {
        return target.prototype;
      }
      const activeModel = resolveModelInstance(name, masterModel);
      const value = activeModel[prop];
      if (typeof value === 'function') {
        return value.bind(activeModel);
      }
      return value;
    },
    set(target, prop, value) {
      const activeModel = resolveModelInstance(name, masterModel);
      activeModel[prop] = value;
      return true;
    },
    construct(_target, args) {
      const activeModel = resolveModelInstance(name, masterModel);
      return Reflect.construct(activeModel, args);
    },
    has(_target, prop) {
      const activeModel = resolveModelInstance(name, masterModel);
      return prop in activeModel;
    },
    ownKeys() {
      const activeModel = resolveModelInstance(name, masterModel);
      return Reflect.ownKeys(activeModel);
    },
    getOwnPropertyDescriptor(_target, prop) {
      const activeModel = resolveModelInstance(name, masterModel);
      return Reflect.getOwnPropertyDescriptor(activeModel, prop);
    },
  });
}

/**
 * Installs a unified `mongoose.model()` hook that:
 * 1. Applies `metaPlugin` to top-level schemas when appropriate.
 * 2. Registers tenant schemas and returns an AsyncLocalStorage-aware Proxy for tenant models.
 * 3. Keeps Master-only models (`Owner`, `Frontend`) pinned to the Master DB.
 */
function installMongooseTenantHook() {
  if (mongoose._tenantModelHookInstalled) {
    return;
  }
  mongoose._tenantModelHookInstalled = true;

  const originalModel = mongoose.model.bind(mongoose);

  mongoose.model = function (name, schema, collection, options) {
    // Lookup-only call: mongoose.model('Product')
    if (!schema) {
      if (tenantModelProxies.has(name)) {
        return tenantModelProxies.get(name);
      }
      return originalModel(name);
    }

    applyMetaPluginIfNeeded(name, schema, collection);
    if (!MASTER_ONLY_MODELS.has(name)) {
      applyTenantFieldPlugin(schema);
    }
    const masterModel = originalModel(name, schema, collection, options);

    if (MASTER_ONLY_MODELS.has(name)) {
      return masterModel;
    }

    if (!registeredSchemas.has(name)) {
      registeredSchemas.set(name, { name, schema, collection });
    }

    if (!tenantModelProxies.has(name)) {
      tenantModelProxies.set(name, createTenantAwareProxy(name, masterModel));
    }

    return tenantModelProxies.get(name);
  };
}

function getTenantModel(tenantDb, modelName) {
  if (MASTER_ONLY_MODELS.has(modelName)) {
    return mongoose.model(modelName);
  }
  if (!tenantDb) {
    throw new Error(`No tenant connection available for model "${modelName}"`);
  }
  return ensureModelOnConnection(tenantDb, modelName);
}

function getRegisteredTenantModelNames() {
  return Array.from(registeredSchemas.keys());
}

module.exports = {
  MASTER_ONLY_MODELS,
  installMongooseTenantHook,
  ensureTenantModelsRegistered,
  ensureModelOnConnection,
  getTenantModel,
  getRegisteredTenantModelNames,
};
