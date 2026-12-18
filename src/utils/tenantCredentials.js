const Setting = require('../modules/setting/setting.model');
const { getRequestContext } = require('./context');
const { safeDecryptToken } = require('./encryption');

const CACHE_TTL_MS = 60 * 1000;
const credentialsCache = new Map();

function getCacheKey(tenantIdOverride) {
  return String(tenantIdOverride || getRequestContext('tenantId') || 'master');
}

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : '';
}

function decryptField(val) {
  if (!val) return '';
  return cleanStr(safeDecryptToken(val));
}

/**
 * Clears cached decrypted integration credentials for a tenant (or current context).
 */
function invalidateTenantCredentialsCache(tenantIdOverride) {
  const key = getCacheKey(tenantIdOverride);
  credentialsCache.delete(key);
}

/**
 * Loads and decrypts Setting.integrations for the active tenant with a short in-memory TTL cache.
 */
async function loadTenantCredentials() {
  const cacheKey = getCacheKey();
  const cached = credentialsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  let doc = null;
  try {
    doc = await Setting.findOne({ 'meta.deletedAt': null })
      .select('thirdPartyConfig integrations')
      .lean();
  } catch {
    doc = null;
  }

  const integrations = doc?.integrations || {};
  const r2 = integrations.cloudflareR2 || {};
  const rp = integrations.payment?.razorpay || {};
  const cc = integrations.payment?.ccavenue || {};
  const go = integrations.googleOAuth || {};
  const sm = integrations.smtp || {};
  const or = integrations.ornate || {};
  const g4 = integrations.ga4 || {};
  const ipi = integrations.ipinfo || {};
  const rd = integrations.redis || {};
  const wa = integrations.whatsapp || {};
  const sr = integrations.shiprocket || {};

  const tpc = doc?.thirdPartyConfig || {};

  const data = {
    thirdPartyConfig: {
      paymentProvider: cleanStr(tpc.paymentProvider) || 'razorpay',
      logisticsProvider: cleanStr(tpc.logisticsProvider) || 'shiprocket',
      smsProvider: cleanStr(tpc.smsProvider) || 'netsms',
    },
    cloudflareR2: {
      accountId: decryptField(r2.accountId),
      accessKeyId: decryptField(r2.accessKeyId),
      secretAccessKey: decryptField(r2.secretAccessKey),
      bucketName: decryptField(r2.bucketName),
      endpoint: decryptField(r2.endpoint),
      publicDomain: decryptField(r2.publicDomain),
    },
    payment: {
      razorpay: {
        keyId: decryptField(rp.keyId),
        keySecret: decryptField(rp.keySecret),
        webhookSecret: decryptField(rp.webhookSecret),
      },
      ccavenue: {
        merchantId: decryptField(cc.merchantId),
        accessCode: decryptField(cc.accessCode),
        workingKey: decryptField(cc.workingKey),
        environment: decryptField(cc.environment),
        url: decryptField(cc.url),
      },
    },
    googleOAuth: {
      clientId: decryptField(go.clientId),
      clientSecret: decryptField(go.clientSecret),
      callbackUrl: decryptField(go.callbackUrl),
    },
    smtp: {
      host: decryptField(sm.host),
      port: decryptField(sm.port),
      user: decryptField(sm.user),
      pass: decryptField(sm.pass),
      storeName: decryptField(sm.storeName),
      from: decryptField(sm.from),
    },
    ornate: {
      baseUrl: decryptField(or.baseUrl),
      username: decryptField(or.username),
      password: decryptField(or.password),
      ftpHost: decryptField(or.ftpHost),
      ftpUser: decryptField(or.ftpUser),
      ftpPassword: decryptField(or.ftpPassword),
      ftpPort: decryptField(or.ftpPort),
      timeout: decryptField(or.timeout),
      syncEnabled: decryptField(or.syncEnabled),
      syncCron: decryptField(or.syncCron),
    },
    ga4: {
      propertyId: decryptField(g4.propertyId),
      serviceAccountKey: decryptField(g4.serviceAccountKey),
    },
    ipinfo: {
      token: decryptField(ipi.token),
    },
    redis: {
      url: decryptField(rd.url),
    },
    whatsapp: {
      apiUrl: decryptField(wa.apiUrl),
      apiKey: decryptField(wa.apiKey),
      token: decryptField(wa.token),
      instanceId: decryptField(wa.instanceId),
      phoneNumber: decryptField(wa.phoneNumber),
      phoneNumberId: decryptField(wa.phoneNumberId),
      wabaId: decryptField(wa.wabaId),
    },
    shiprocket: {
      email: decryptField(sr.email),
      password: decryptField(sr.password),
      pickupLocation: decryptField(sr.pickupLocation),
      pickupPincode: decryptField(sr.pickupPincode),
      mockMode: decryptField(sr.mockMode),
      webhookToken: decryptField(sr.webhookToken),
    },
  };

  credentialsCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });

  return data;
}

/**
 * Resolves effective Cloudflare R2 credentials from the active tenant's Setting table.
 */
async function getTenantR2Config() {
  const tenant = await loadTenantCredentials();
  const tR2 = tenant.cloudflareR2;

  const accountId = tR2.accountId;
  const accessKeyId = tR2.accessKeyId;
  const secretAccessKey = tR2.secretAccessKey;
  const bucketName = tR2.bucketName;
  const endpoint =
    tR2.endpoint ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const publicDomain = tR2.publicDomain;

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint,
    publicDomain,
  };
}

/**
 * Resolves effective Payment Gateway credentials from the active tenant's Setting table.
 */
async function getTenantPaymentConfig() {
  const tenant = await loadTenantCredentials();
  const tRp = tenant.payment.razorpay;
  const tCc = tenant.payment.ccavenue;

  return {
    activeProvider: tenant.thirdPartyConfig.paymentProvider,
    razorpay: {
      keyId: tRp.keyId,
      keySecret: tRp.keySecret,
      webhookSecret: tRp.webhookSecret,
    },
    ccavenue: {
      merchantId: tCc.merchantId,
      accessCode: tCc.accessCode,
      workingKey: tCc.workingKey,
      environment: tCc.environment || 'uat',
      url:
        tCc.url ||
        'https://secure.ccavenue.com/transaction/transaction.do?command=initiateTransaction',
    },
  };
}

/**
 * Resolves effective Google OAuth credentials from the active tenant's Setting table.
 */
async function getTenantGoogleOAuthConfig() {
  const tenant = await loadTenantCredentials();
  const go = tenant.googleOAuth || {};
  return {
    clientId: go.clientId,
    clientSecret: go.clientSecret,
    callbackUrl: go.callbackUrl,
  };
}

/**
 * Resolves effective SMTP Email credentials from the active tenant's Setting table.
 */
async function getTenantSmtpConfig() {
  const tenant = await loadTenantCredentials();
  const sm = tenant.smtp || {};
  const portNum = Number(sm.port) || 587;
  return {
    host: sm.host,
    port: portNum,
    secure: portNum === 465,
    user: sm.user,
    pass: sm.pass,
    storeName: sm.storeName,
    from: sm.from || sm.user,
  };
}

/**
 * Resolves effective Ornate ERP credentials & sync settings from the active tenant's Setting table.
 */
async function getTenantOrnateConfig() {
  const tenant = await loadTenantCredentials();
  const or = tenant.ornate || {};
  return {
    baseUrl: or.baseUrl,
    username: or.username,
    password: or.password,
    ftpHost: or.ftpHost,
    ftpUser: or.ftpUser,
    ftpPassword: or.ftpPassword,
    ftpPort: Number(or.ftpPort) || 2166,
    timeout: Number(or.timeout) || 30000,
    syncEnabled: String(or.syncEnabled || '').toLowerCase() === 'true',
    syncCron: or.syncCron || '0 2 * * *',
  };
}

/**
 * Resolves effective Google Analytics 4 (GA4) credentials from the active tenant's Setting table.
 */
async function getTenantGa4Config() {
  const tenant = await loadTenantCredentials();
  const g4 = tenant.ga4 || {};
  return {
    propertyId: g4.propertyId,
    serviceAccountKey: g4.serviceAccountKey,
  };
}

/**
 * Resolves effective IPinfo Lite API token from the active tenant's Setting table.
 */
async function getTenantIpInfoConfig() {
  const tenant = await loadTenantCredentials();
  const ipi = tenant.ipinfo || {};
  return {
    token: ipi.token,
  };
}

/**
 * Resolves effective Redis URL from the active tenant's Setting table.
 */
async function getTenantRedisConfig() {
  const tenant = await loadTenantCredentials();
  const rd = tenant.redis || {};
  return {
    url: rd.url,
  };
}

/**
 * Resolves effective WhatsApp (ConnectWhats) credentials from the active tenant's Setting table.
 */
async function getTenantWhatsAppConfig() {
  const tenant = await loadTenantCredentials();
  const wa = tenant.whatsapp || {};
  return {
    apiUrl: wa.apiUrl,
    apiKey: wa.apiKey,
    token: wa.token,
    instanceId: wa.instanceId,
    phoneNumber: wa.phoneNumber,
    phoneNumberId: wa.phoneNumberId,
    wabaId: wa.wabaId,
  };
}

/**
 * Resolves effective Shiprocket Logistics credentials & settings from the active tenant's Setting table.
 */
async function getTenantShiprocketConfig() {
  const tenant = await loadTenantCredentials();
  const sr = tenant.shiprocket || {};
  return {
    email: sr.email,
    password: sr.password,
    pickupLocation: sr.pickupLocation || 'Home',
    pickupPincode: sr.pickupPincode || '395010',
    mockMode: String(sr.mockMode || '').toLowerCase() === 'true',
    webhookToken: sr.webhookToken,
  };
}

/**
 * Resolves effective Logistics Provider configuration from the active tenant's Setting table.
 */
async function getTenantLogisticsConfig() {
  const tenant = await loadTenantCredentials();
  return {
    activeProvider: tenant.thirdPartyConfig.logisticsProvider,
    shiprocket: await getTenantShiprocketConfig(),
  };
}

/**
 * Resolves effective SMS Provider configuration from the active tenant's Setting table.
 */
async function getTenantSmsConfig() {
  const tenant = await loadTenantCredentials();
  return {
    activeProvider: tenant.thirdPartyConfig.smsProvider,
  };
}

module.exports = {
  invalidateTenantCredentialsCache,
  loadTenantCredentials,
  getTenantR2Config,
  getTenantPaymentConfig,
  getTenantGoogleOAuthConfig,
  getTenantSmtpConfig,
  getTenantOrnateConfig,
  getTenantGa4Config,
  getTenantIpInfoConfig,
  getTenantRedisConfig,
  getTenantWhatsAppConfig,
  getTenantShiprocketConfig,
  getTenantLogisticsConfig,
  getTenantSmsConfig,
};
