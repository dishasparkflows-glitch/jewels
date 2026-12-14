/**
 * ============================================================================
 * Cross-Database Clone / Seed Script
 * ============================================================================
 *
 * Copies all collections (documents + indexes) from a source MongoDB database
 * (read-only) into a target MongoDB database (defaults to MONGODB_URI in .env).
 *
 * Usage:
 *   Preview (no writes):
 *     node src/scripts/cloneDatabase.js --from="<SOURCE_URI>" --dry-run
 *
 *   Execute (upsert into MONGODB_URI):
 *     node src/scripts/cloneDatabase.js --from="<SOURCE_URI>" --execute
 *
 *   Execute (replace target collections cleanly):
 *     node src/scripts/cloneDatabase.js --from="<SOURCE_URI>" --drop --execute
 *
 *   Optional flags:
 *     --to="<TARGET_URI>"         Override target DB (defaults to process.env.MONGODB_URI)
 *     --collections=col1,col2     Clone only specific comma-separated collections
 * ============================================================================
 */

const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const BATCH_SIZE = 500;

function getArgValue(args, prefix) {
  const match = args.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length).trim() : '';
}

function isMongoUri(uri) {
  return /^mongodb(?:\+srv)?:\/\//i.test(String(uri || '').trim());
}

function redactUri(uri) {
  return String(uri || '').replace(/(mongodb(?:\+srv)?:\/\/)([^@/]+)@/i, '$1***:***@');
}

async function copyIndexes(fromColl, toColl) {
  const indexes = await fromColl.indexes().catch(() => []);
  let created = 0;

  for (const idx of indexes) {
    if (!idx?.key || idx.name === '_id_') continue;

    const options = {};
    if (idx.name) options.name = idx.name;
    if (idx.unique) options.unique = true;
    if (idx.sparse) options.sparse = true;
    if (idx.expireAfterSeconds !== undefined) options.expireAfterSeconds = idx.expireAfterSeconds;
    if (idx.partialFilterExpression) options.partialFilterExpression = idx.partialFilterExpression;
    if (idx.collation) options.collation = idx.collation;
    if (idx.weights) options.weights = idx.weights;
    if (idx.default_language) options.default_language = idx.default_language;

    try {
      await toColl.createIndex(idx.key, options);
      created++;
    } catch (err) {
      console.warn(`  ⚠️ Index "${idx.name}" skipped on ${toColl.collectionName}: ${err.message}`);
    }
  }

  return created;
}

async function flushBatch(toColl, docs, useDrop) {
  if (docs.length === 0) return;

  if (useDrop) {
    await toColl.insertMany(docs, { ordered: false });
    return;
  }

  const ops = docs.map((doc) => ({
    replaceOne: {
      filter: { _id: doc._id },
      replacement: doc,
      upsert: true,
    },
  }));
  await toColl.bulkWrite(ops, { ordered: false });
}

async function cloneCollection({ fromDb, toDb, collName, useDrop, isExecute }) {
  const fromColl = fromDb.collection(collName);
  const toColl = toDb.collection(collName);

  const sourceCount = await fromColl.countDocuments();
  let processed = 0;
  let indexesCreated = 0;

  if (isExecute) {
    if (useDrop) {
      await toColl.deleteMany({});
    }

    const cursor = fromColl.find({});
    let batch = [];

    while (await cursor.hasNext()) {
      batch.push(await cursor.next());
      processed++;

      if (batch.length >= BATCH_SIZE) {
        await flushBatch(toColl, batch, useDrop);
        batch = [];
      }
    }

    if (batch.length > 0) {
      await flushBatch(toColl, batch, useDrop);
    }

    indexesCreated = await copyIndexes(fromColl, toColl);
  } else {
    processed = sourceCount;
  }

  const targetCountAfter = isExecute ? await toColl.countDocuments() : await toColl.countDocuments().catch(() => 0);

  return {
    collection: collName,
    sourceDocs: sourceCount,
    processedDocs: processed,
    targetDocs: targetCountAfter,
    indexesCreated,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const isExecute = args.includes('--execute');
  const useDrop = args.includes('--drop');

  const fromUri = getArgValue(args, '--from=') || String(process.env.SEED_SOURCE_DB || '').trim();
  const toUri = getArgValue(args, '--to=') || String(process.env.MONGODB_URI || '').trim();
  const collectionsArg = getArgValue(args, '--collections=');
  const filterCollections = collectionsArg
    ? new Set(collectionsArg.split(',').map((c) => c.trim()).filter(Boolean))
    : null;

  if (!isMongoUri(fromUri)) {
    throw new Error('Source database URI is required via --from="<SOURCE_MONGODB_URI>"');
  }
  if (!isMongoUri(toUri)) {
    throw new Error('Target database URI is required via --to="<TARGET_MONGODB_URI>" or MONGODB_URI in .env');
  }

  console.log('\n======================================================');
  console.log('📦 MONGODB DATABASE SEED / CLONE TOOL');
  console.log(`Mode   : ${isExecute ? (useDrop ? '⚡ EXECUTE (Drop & Replace)' : '⚡ EXECUTE (Upsert)') : '🔍 DRY RUN (Preview only, no DB writes)'}`);
  console.log(`Source : ${redactUri(fromUri)}`);
  console.log(`Target : ${redactUri(toUri)}`);
  console.log('======================================================\n');

  const fromConn = await mongoose.createConnection(fromUri).asPromise();
  const toConn = await mongoose.createConnection(toUri).asPromise();

  try {
    if (fromConn.host === toConn.host && fromConn.name === toConn.name) {
      throw new Error('Source and target databases are identical. Aborting to protect source data.');
    }

    const fromDb = fromConn.db;
    const toDb = toConn.db;

    const collectionNames = (await fromDb.listCollections().toArray())
      .map((c) => c.name)
      .filter((name) => !name.startsWith('system.'))
      .filter((name) => !filterCollections || filterCollections.has(name))
      .sort();

    const summary = [];
    for (const collName of collectionNames) {
      const row = await cloneCollection({ fromDb, toDb, collName, useDrop, isExecute });
      summary.push(row);
      console.log(
        `[${row.collection.padEnd(30)}] Source: ${String(row.sourceDocs).padStart(5)} | Target${isExecute ? ' (after)' : ' (now)  '}: ${String(row.targetDocs).padStart(5)}${isExecute ? ` | Indexes synced: ${row.indexesCreated}` : ''}`
      );
    }

    console.log(`\n✅ ${isExecute ? 'Clone completed' : 'Dry run completed'}: ${summary.length} collection(s) checked.\n`);
  } finally {
    await fromConn.close();
    await toConn.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('❌ Database clone failed:', err.message);
    process.exit(1);
  });
}
