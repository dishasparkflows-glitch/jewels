const cron = require('node-cron');
const ornateService = require('./ornate.service');
const { getTenantOrnateConfig } = require('../../utils/tenantCredentials');

let cronJob = null;
let isSyncing = false;
let lastSyncTime = null;
let lastSyncStatus = 'idle'; // 'idle', 'in_progress', 'success', 'error'
let lastSyncResult = null;
let lastSyncError = null;

async function triggerOrnateSync(source = 'cron', userId = null) {
  if (isSyncing) {
    return { skipped: true, reason: 'Sync already in progress' };
  }

  isSyncing = true;
  lastSyncStatus = 'in_progress';
  const startTime = Date.now();

  try {
    const result = await ornateService.runOrnateFullSync(userId);
    lastSyncTime = new Date();
    lastSyncStatus = result.success ? 'success' : 'error';
    lastSyncResult = {
      timestamp: lastSyncTime,
      durationMs: Date.now() - startTime,
      results: result.results,
    };
    lastSyncError = result.success ? null : 'Ornate sync completed with failed records';
    if (!result.success) return { success: false, error: lastSyncError, result: lastSyncResult };

    return { success: true, result: lastSyncResult };
  } catch (err) {
    lastSyncTime = new Date();
    lastSyncStatus = 'error';
    lastSyncError = err.message;
    console.error(`[Ornate Cron] Sync failed:`, err.message);
    return { success: false, error: err.message };
  } finally {
    isSyncing = false;
  }
}

async function startOrnateCron() {
  const cfg = await getTenantOrnateConfig();
  const isEnabled = cfg.syncEnabled;
  const cronSchedule = cfg.syncCron || '0 2 * * *';

  if (!isEnabled || cronJob) {
    return;
  }

  cronJob = cron.schedule(cronSchedule, async () => {
    await triggerOrnateSync('scheduled_cron');
  });
}

function stopOrnateCron() {
  if (cronJob) {
    cronJob.stop();
    cronJob = null;
  }
}

async function getOrnateSyncStatus() {
  const cfg = await getTenantOrnateConfig();
  return {
    isCronScheduled: Boolean(cronJob),
    cronSchedule: cfg.syncCron || '0 2 * * *',
    isEnabled: cfg.syncEnabled,
    isSyncing,
    lastSyncStatus,
    lastSyncTime,
    lastSyncResult,
    lastSyncError,
  };
}

module.exports = {
  startOrnateCron,
  stopOrnateCron,
  triggerOrnateSync,
  getOrnateSyncStatus,
};
