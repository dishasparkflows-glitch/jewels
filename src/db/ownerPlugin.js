const mongoose = require('mongoose');
const { getRequestContext } = require('../utils/context');

function resolveContextOwnerObjectId() {
  const raw = getRequestContext('ownerId');
  if (!raw || !mongoose.Types.ObjectId.isValid(String(raw))) {
    return null;
  }
  return new mongoose.Types.ObjectId(String(raw));
}

function applyOwnerIdToUpdateDoc(update, ownerObjId) {
  if (!update || !ownerObjId) return;

  if (Array.isArray(update)) {
    update.push({ $set: { ownerId: ownerObjId } });
    return;
  }

  if (typeof update === 'object') {
    const hasOperators = Object.keys(update).some((k) => k.startsWith('$'));
    if (hasOperators) {
      if (update.$setOnInsert && 'ownerId' in update.$setOnInsert) {
        delete update.$setOnInsert.ownerId;
      }
      if (!update.$set || typeof update.$set !== 'object') {
        update.$set = {};
      }
      update.$set.ownerId = ownerObjId;
    } else {
      update.ownerId = ownerObjId;
    }
  }
}

/**
 * Adds an indexed `ownerId` field to every tenant schema and automatically stamps
 * the resolved owner's ObjectId on save, insertMany, updates, upserts, and bulkWrite.
 */
function applyOwnerFieldPlugin(schema) {
  if (!schema || schema._ownerFieldPluginApplied) {
    return;
  }
  schema._ownerFieldPluginApplied = true;

  if (!schema.path('ownerId')) {
    schema.add({
      ownerId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Owner',
        default: null,
        index: true,
      },
    });
  }

  schema.pre('save', function (next) {
    const ownerObjId = resolveContextOwnerObjectId();
    if (ownerObjId) {
      this.ownerId = ownerObjId;
    }
    if (typeof next === 'function') next();
  });

  schema.pre(['findOneAndUpdate', 'updateOne', 'updateMany'], function (next) {
    const ownerObjId = resolveContextOwnerObjectId();
    if (ownerObjId) {
      const update = this.getUpdate();
      if (Array.isArray(update)) {
        update.push({ $set: { ownerId: ownerObjId } });
      } else if (update && typeof update === 'object') {
        if (update.$setOnInsert && 'ownerId' in update.$setOnInsert) {
          delete update.$setOnInsert.ownerId;
        }
        if (update.$set && typeof update.$set === 'object') {
          update.$set.ownerId = ownerObjId;
        } else {
          this.set({ ownerId: ownerObjId });
        }
      } else {
        this.set({ ownerId: ownerObjId });
      }
    }
    if (typeof next === 'function') next();
  });

  schema.pre('insertMany', function (next, docs) {
    const ownerObjId = resolveContextOwnerObjectId();
    const list = typeof next === 'function' ? docs : next;
    if (ownerObjId && Array.isArray(list)) {
      for (const doc of list) {
        if (doc && typeof doc === 'object') {
          doc.ownerId = ownerObjId;
        }
      }
    }
    if (typeof next === 'function') next();
  });

  schema.pre('bulkWrite', function (next, ops) {
    const ownerObjId = resolveContextOwnerObjectId();
    const operations = typeof next === 'function' ? ops : next;
    if (ownerObjId && Array.isArray(operations)) {
      for (const op of operations) {
        if (!op || typeof op !== 'object') continue;
        if (op.insertOne?.document) {
          op.insertOne.document.ownerId = ownerObjId;
        } else if (op.updateOne?.update) {
          applyOwnerIdToUpdateDoc(op.updateOne.update, ownerObjId);
        } else if (op.updateMany?.update) {
          applyOwnerIdToUpdateDoc(op.updateMany.update, ownerObjId);
        } else if (op.replaceOne?.replacement) {
          op.replaceOne.replacement.ownerId = ownerObjId;
        }
      }
    }
    if (typeof next === 'function') next();
  });
}

module.exports = {
  applyOwnerFieldPlugin,
  resolveContextOwnerObjectId,
};
