const mongoose = require('mongoose');
const { getRequestContext } = require('../utils/context');

function resolveContextTenantObjectId() {
  const raw = getRequestContext('tenantId');
  if (!raw || !mongoose.Types.ObjectId.isValid(String(raw))) {
    return null;
  }
  return new mongoose.Types.ObjectId(String(raw));
}

function applyTenantIdToUpdateDoc(update, tenantObjId) {
  if (!update || !tenantObjId) return;

  if (Array.isArray(update)) {
    update.push({ $set: { tenantId: tenantObjId } });
    return;
  }

  if (typeof update === 'object') {
    const hasOperators = Object.keys(update).some((k) => k.startsWith('$'));
    if (hasOperators) {
      if (update.$setOnInsert && 'tenantId' in update.$setOnInsert) {
        delete update.$setOnInsert.tenantId;
      }
      if (!update.$set || typeof update.$set !== 'object') {
        update.$set = {};
      }
      update.$set.tenantId = tenantObjId;
    } else {
      update.tenantId = tenantObjId;
    }
  }
}

/**
 * Adds an indexed `tenantId` field to every tenant schema and automatically stamps
 * the resolved tenant's ObjectId on save, insertMany, updates, upserts, and bulkWrite.
 */
function applyTenantFieldPlugin(schema) {
  if (!schema || schema._tenantFieldPluginApplied) {
    return;
  }
  schema._tenantFieldPluginApplied = true;

  if (!schema.path('tenantId')) {
    schema.add({
      tenantId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Tenant',
        default: null,
        index: true,
      },
    });
  }

  schema.pre('save', function (next) {
    const tenantObjId = resolveContextTenantObjectId();
    if (tenantObjId) {
      this.tenantId = tenantObjId;
    }
    if (typeof next === 'function') next();
  });

  schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function (next) {
    const tenantObjId = resolveContextTenantObjectId();
    if (tenantObjId) {
      const update = this.getUpdate();
      if (Array.isArray(update)) {
        update.push({ $set: { tenantId: tenantObjId } });
      } else if (update && typeof update === 'object') {
        if (update.$setOnInsert && 'tenantId' in update.$setOnInsert) {
          delete update.$setOnInsert.tenantId;
        }
        if (update.$set && typeof update.$set === 'object') {
          update.$set.tenantId = tenantObjId;
        } else {
          this.set({ tenantId: tenantObjId });
        }
      } else {
        this.set({ tenantId: tenantObjId });
      }
    }
    if (typeof next === 'function') next();
  });

  schema.pre('insertMany', function (next, docs) {
    const tenantObjId = resolveContextTenantObjectId();
    const list = typeof next === 'function' ? docs : next;
    if (tenantObjId && Array.isArray(list)) {
      for (const doc of list) {
        if (doc && typeof doc === 'object') {
          doc.tenantId = tenantObjId;
        }
      }
    }
    if (typeof next === 'function') next();
  });

  schema.pre('bulkWrite', function (next, ops) {
    const tenantObjId = resolveContextTenantObjectId();
    const operations = typeof next === 'function' ? ops : next;
    if (tenantObjId && Array.isArray(operations)) {
      for (const op of operations) {
        if (!op || typeof op !== 'object') continue;
        if (op.insertOne?.document) {
          op.insertOne.document.tenantId = tenantObjId;
        } else if (op.updateOne?.update) {
          applyTenantIdToUpdateDoc(op.updateOne.update, tenantObjId);
        } else if (op.updateMany?.update) {
          applyTenantIdToUpdateDoc(op.updateMany.update, tenantObjId);
        } else if (op.replaceOne?.replacement) {
          op.replaceOne.replacement.tenantId = tenantObjId;
        }
      }
    }
    if (typeof next === 'function') next();
  });
}

module.exports = {
  applyTenantFieldPlugin,
  resolveContextTenantObjectId,
};
