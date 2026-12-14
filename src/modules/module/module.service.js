const mongoose = require('mongoose');
const Module = require('./module.model');
const Frontend = require('../frontend/frontend.model');
const { SYSTEM_MODULES } = require('../owner/owner.modules');
const ApiError = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/string');
const { decryptDatabaseUrl } = require('../../utils/encryption');

class ModuleService {
  /**
   * Drops legacy conflicting unique indexes (e.g., `moduleId_1`) and migrates/cleans
   * any documents missing a valid `slug` before writing module records.
   */
  async prepareModulesCollection(col) {
    if (!col) return;

    const indexes = await col.indexes().catch(() => []);
    for (const idx of indexes) {
      if (idx?.name && idx.name !== '_id_' && idx.name !== 'slug_1' && idx.unique) {
        await col.dropIndex(idx.name).catch(() => {});
      }
    }

    const legacyDocs = await col
      .find({ $or: [{ slug: null }, { slug: { $exists: false } }, { slug: '' }] })
      .toArray()
      .catch(() => []);

    for (const doc of legacyDocs) {
      const legacySlug = String(doc.moduleId || doc.id || '').trim();
      if (legacySlug) {
        const exists = await col.findOne({ slug: legacySlug, _id: { $ne: doc._id } });
        if (!exists) {
          await col.updateOne({ _id: doc._id }, { $set: { slug: legacySlug } }).catch(() => {});
          continue;
        }
      }
      await col.deleteOne({ _id: doc._id }).catch(() => {});
    }
  }

  /**
   * Ensures the currently connected database has a `modules` collection
   * seeded with every module from SYSTEM_MODULES (defaulting new entries to active).
   */
  async ensureLocalModulesSeeded() {
    if (mongoose.connection.readyState !== 1) return [];

    await this.prepareModulesCollection(Module.collection);

    const now = new Date();
    const localModules = [
      ...SYSTEM_MODULES,
      ...(SYSTEM_MODULES.some((m) => m.id === 'owners')
        ? []
        : [{ id: 'owners', title: 'Website Owners', group: 'Analytics & Administration', path: '/owners' }]),
    ];
    const ops = localModules.map((mod) => ({
      updateOne: {
        filter: { slug: mod.id },
        update: {
          $set: {
            slug: mod.id,
            name: mod.title,
            group: mod.group || 'General',
            path: mod.path || '',
            'meta.updatedAt': now,
            'meta.deletedAt': null,
          },
          $setOnInsert: {
            status: 'active',
            'meta.createdAt': now,
            'meta.createdBy': null,
            'meta.updatedBy': null,
            'meta.deletedBy': null,
          },
        },
        upsert: true,
      },
    }));

    if (ops.length > 0) {
      await Module.bulkWrite(ops, { ordered: false });
    }

    return await this.getAll();
  }

  /**
   * Syncs the `modules` collection inside an owner's target database (`owner.databaseUrl`)
   * with each module's name and status (`active` if owner is active & module is in allowedModules, else `inactive`).
   */
  async syncOwnerDatabaseModules(owner) {
    const databaseUrl = decryptDatabaseUrl(owner?.databaseUrl);
    if (!databaseUrl) return { synced: false, error: 'Missing databaseUrl' };
    if (!/^mongodb(\+srv)?:\/\//i.test(databaseUrl)) {
      return {
        synced: false,
        error: 'Database URL must start with mongodb:// or mongodb+srv://',
      };
    }

    const allowedSet = new Set(Array.isArray(owner.allowedModules) ? owner.allowedModules : []);
    const ownerActive = owner.status === 'active';
    const ownerObjId =
      owner?._id && mongoose.Types.ObjectId.isValid(String(owner._id))
        ? new mongoose.Types.ObjectId(String(owner._id))
        : null;
    const now = new Date();

    let ownerConn = null;
    try {
      ownerConn = await mongoose.createConnection(databaseUrl, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
      }).asPromise();

      // Avoid overwriting the central admin database's own modules catalog if an owner points to the same DB
      if (
        mongoose.connection.readyState === 1 &&
        ownerConn.host === mongoose.connection.host &&
        ownerConn.name === mongoose.connection.name
      ) {
        return { synced: false, reason: 'Target database matches central database' };
      }

      const col = ownerConn.db.collection('modules');
      await this.prepareModulesCollection(col);

      const ops = SYSTEM_MODULES.map((mod) => {
        const status = ownerActive && allowedSet.has(mod.id) ? 'active' : 'inactive';
        return {
          updateOne: {
            filter: { slug: mod.id },
            update: {
              $set: {
                slug: mod.id,
                name: mod.title,
                group: mod.group || 'General',
                path: mod.path || '',
                status,
                ...(ownerObjId ? { ownerId: ownerObjId } : {}),
                'meta.updatedAt': now,
                'meta.deletedAt': null,
              },
              $setOnInsert: {
                'meta.createdAt': now,
                'meta.createdBy': null,
                'meta.updatedBy': null,
                'meta.deletedBy': null,
              },
            },
            upsert: true,
          },
        };
      });

      if (ops.length > 0) {
        await col.bulkWrite(ops, { ordered: false });
      }

      // Ensure any extra/stale modules in the target DB are aligned with the owner's status & permissions
      const systemSlugs = SYSTEM_MODULES.map((m) => m.id);
      if (!ownerActive) {
        await col.updateMany(
          { slug: { $nin: systemSlugs }, 'meta.deletedAt': null },
          { $set: { status: 'inactive', 'meta.updatedAt': now } }
        );
      } else {
        const extraAllowed = Array.from(allowedSet).filter((id) => !systemSlugs.includes(id));
        if (extraAllowed.length > 0) {
          await col.updateMany(
            { slug: { $in: extraAllowed }, 'meta.deletedAt': null },
            { $set: { status: 'active', 'meta.updatedAt': now } }
          );
        }
        await col.updateMany(
          { slug: { $nin: [...systemSlugs, ...extraAllowed] }, 'meta.deletedAt': null },
          { $set: { status: 'inactive', 'meta.updatedAt': now } }
        );
      }

      // Ensure helpful indexes exist without failing sync if legacy documents conflict
      await col.createIndex({ slug: 1 }, { unique: true }).catch(() => {});
      await col.createIndex({ status: 1 }).catch(() => {});

      // Sync owner's selectedFrontend into their database's settings collection
      if (owner.selectedFrontend || owner.selectedFrontendKey) {
        let frontendKey = owner.selectedFrontendKey || owner.selectedFrontend?.key || '';
        if (!frontendKey && owner.selectedFrontend) {
          if (mongoose.Types.ObjectId.isValid(String(owner.selectedFrontend))) {
            const frontendDoc = await Frontend.findById(owner.selectedFrontend).select('key').lean();
            frontendKey = frontendDoc?.key || 'frontend-a';
          } else {
            frontendKey = String(owner.selectedFrontend).trim();
          }
        }
        frontendKey = frontendKey || 'frontend-a';

        const settingsCol = ownerConn.db.collection('settings');
        const existingSetting = await settingsCol.findOne({ 'meta.deletedAt': null });
        if (existingSetting) {
          await settingsCol.updateOne(
            { _id: existingSetting._id },
            { $set: { selectedFrontend: frontendKey, ...(ownerObjId ? { ownerId: ownerObjId } : {}) } }
          );
        } else {
          await settingsCol.insertOne({
            selectedFrontend: frontendKey,
            ...(ownerObjId ? { ownerId: ownerObjId } : {}),
          });
        }
        await ownerConn.db
          .collection('website_theme_settings')
          .updateOne(
            { key: 'storefront' },
            {
              $inc: { revision: 1 },
              $set: { updatedAt: now, ...(ownerObjId ? { ownerId: ownerObjId } : {}) },
            },
            { upsert: true }
          )
          .catch(() => {});
      }

      const activeCount = ops.filter((op) => op.updateOne.update.$set.status === 'active').length;
      return {
        synced: true,
        database: ownerConn.name,
        totalModules: ops.length,
        activeCount,
        inactiveCount: ops.length - activeCount,
      };
    } catch (err) {
      console.warn(`⚠️ Failed to sync modules table for owner "${owner?.name || 'unknown'}":`, err.message);
      return { synced: false, error: err.message };
    } finally {
      if (ownerConn) {
        await ownerConn.close().catch(() => {});
      }
    }
  }

  /**
   * Returns all modules stored in the current database's `modules` collection.
   */
  async getAll(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status === 'active' || queryParams.status === 'inactive') {
      filter.status = queryParams.status;
    }

    if (queryParams.search) {
      const rx = new RegExp(escapeRegex(String(queryParams.search).trim()), 'i');
      filter.$or = [{ name: rx }, { slug: rx }, { group: rx }];
    }

    return await Module.find(filter)
      .sort({ group: 1, name: 1 })
      .lean();
  }

  /**
   * Lightweight module lookup returning only essential fields (`_id`, `slug`, `name`, `group`, `path`, `status`).
   */
  async getLookup(queryParams = {}) {
    const filter = { 'meta.deletedAt': null };

    if (queryParams.status) {
      if (queryParams.status !== 'all') {
        filter.status = queryParams.status;
      }
    } else {
      filter.status = 'active';
    }

    if (queryParams.group) {
      filter.group = String(queryParams.group).trim();
    }

    if (queryParams.search) {
      const rx = new RegExp(escapeRegex(String(queryParams.search).trim()), 'i');
      filter.$or = [{ name: rx }, { slug: rx }, { group: rx }];
    }

    return await Module.find(filter)
      .select('_id slug name group path status')
      .sort({ group: 1, name: 1 })
      .lean();
  }

  /**
   * Returns module slugs that are inactive in the local `modules` collection (empty if all are active).
   */
  async getInactiveModuleIds() {
    if (mongoose.connection.readyState !== 1) return [];
    const rows = await Module.find({ status: 'inactive', 'meta.deletedAt': null })
      .select('slug')
      .lean();
    return rows.map((r) => r.slug).filter(Boolean);
  }

  /**
   * Returns active module slugs when local `modules` restricts any module; otherwise null (unrestricted).
   */
  async getLocalRestrictedModuleIds() {
    if (mongoose.connection.readyState !== 1) return null;
    const rows = await Module.find({ 'meta.deletedAt': null })
      .select('slug status')
      .lean();
    if (!rows.length) return null;

    const hasInactive = rows.some((r) => r.status === 'inactive');
    if (!hasInactive) return null;

    return rows.filter((r) => r.status === 'active').map((r) => r.slug);
  }

  /**
   * Updates the active/inactive status of a module in the current database.
   */
  async updateStatus(identifier, status) {
    if (status !== 'active' && status !== 'inactive') {
      throw new ApiError(400, 'Status must be "active" or "inactive"');
    }

    const query = mongoose.Types.ObjectId.isValid(identifier)
      ? { $or: [{ _id: identifier }, { slug: identifier }], 'meta.deletedAt': null }
      : { slug: String(identifier).trim(), 'meta.deletedAt': null };

    const updated = await Module.findOneAndUpdate(
      query,
      { $set: { status } },
      { returnDocument: 'after', runValidators: true }
    ).lean();

    if (!updated) {
      throw new ApiError(404, 'Module not found');
    }

    return updated;
  }
}

module.exports = new ModuleService();
