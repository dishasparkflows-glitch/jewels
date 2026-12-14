const { REDIS_URL } = require('../config/constants');

/**
 * Builds BullMQ-compatible Redis connection options from REDIS_URL.
 * BullMQ manages dedicated blocking/command connections internally when given options.
 */
function getBullConnectionOptions() {
  const rawUrl = String(REDIS_URL || '').trim();
  if (!rawUrl) {
    return null;
  }

  const parsed = new URL(rawUrl);
  const dbPath = parsed.pathname ? parsed.pathname.replace(/^\//, '') : '';
  const db = dbPath ? Number.parseInt(dbPath, 10) : 0;

  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    db: Number.isFinite(db) ? db : 0,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    ...(parsed.protocol === 'rediss:' ? { tls: { rejectUnauthorized: false } } : {}),
  };
}

module.exports = {
  getBullConnectionOptions,
};
