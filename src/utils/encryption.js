const crypto = require('crypto');
const {
  PAYLOAD_ENCRYPTION_KEY,
  JWT,
} = require('../config/constants');

const ALGORITHM = 'aes-256-gcm';

// ------------------------------- get encryption key ----------------------------
const getEncryptionKey = () => {
  const keyHex = PAYLOAD_ENCRYPTION_KEY;

  if (keyHex && keyHex.length === 64) {
    return Buffer.from(keyHex, 'hex');
  }

  // Fallback: derive 32-byte key from JWT.SECRET or default secret
  const secret = JWT?.SECRET || 'jewels_default_encryption_secret_key';
  return crypto.createHash('sha256').update(secret).digest();
};

// ------------------------------- encrypt token ----------------------------
const encryptToken = (text) => {
  if (!text) return null;
  try {
    const key = getEncryptionKey();
    const iv = crypto.randomBytes(12); // 96-bit IV is standard for GCM
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const authTag = cipher.getAuthTag().toString('hex');
    return `${iv.toString('hex')}:${encrypted}:${authTag}`;
  } catch (error) {
    console.error('[Encryption] Failed to encrypt token:', error.message);
    throw new Error('Failed to encrypt token');
  }
};

// ------------------------------- decrypt token ----------------------------
const decryptToken = (encryptedPayload) => {
  if (!encryptedPayload) return null;
  try {
    const key = getEncryptionKey();
    const parts = encryptedPayload.split(':');

    if (parts.length !== 3) {
      throw new Error('Invalid encrypted payload format');
    }

    const iv = Buffer.from(parts[0], 'hex');
    const encryptedText = parts[1];
    const authTag = Buffer.from(parts[2], 'hex');

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  } catch (error) {
    console.error('[Encryption] Failed to decrypt token:', error.message);
    throw new Error('Failed to decrypt token');
  }
};

const isEncryptedPayload = (value) => {
  if (typeof value !== 'string') return false;
  return /^[0-9a-f]{24}:[0-9a-f]+:[0-9a-f]{32}$/i.test(value.trim());
};

const encryptDatabaseUrl = (url) => {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (isEncryptedPayload(trimmed)) return trimmed;
  return encryptToken(trimmed);
};

const decryptDatabaseUrl = (value) => {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  if (/^mongodb(\+srv)?:\/\//i.test(trimmed) || !isEncryptedPayload(trimmed)) {
    return trimmed;
  }
  try {
    return decryptToken(trimmed) || '';
  } catch {
    return trimmed;
  }
};

const safeDecryptToken = (value) => {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  if (!isEncryptedPayload(trimmed)) return trimmed;
  try {
    return decryptToken(trimmed) || '';
  } catch {
    return '';
  }
};

const VAULT_PBKDF2_ITERATIONS = 100000;

const verifyAdminCredentialsSecret = (candidate, configuredSecret) => {
  const a = String(candidate || '').trim();
  const b = String(configuredSecret || '').trim();
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
};

/**
 * Encrypts a JSON object using PBKDF2 + AES-256-GCM compatible with Browser Web Crypto API.
 */
const encryptVaultForClient = (payload, adminSecret) => {
  const secret = String(adminSecret || '').trim();
  if (!secret) throw new Error('Admin secret key is required');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(secret, salt, VAULT_PBKDF2_ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const plaintext = JSON.stringify(payload || {});
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    v: 1,
    iterations: VAULT_PBKDF2_ITERATIONS,
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    ciphertext: Buffer.concat([encrypted, authTag]).toString('hex'),
  };
};

/**
 * Decrypts a Web-Crypto-compatible PBKDF2 + AES-256-GCM vault object sent from Admin UI.
 */
const decryptVaultFromClient = (vault, adminSecret) => {
  const secret = String(adminSecret || '').trim();
  if (!secret || !vault || !vault.salt || !vault.iv || !vault.ciphertext) {
    throw new Error('Invalid encrypted vault payload');
  }
  const iterations = Number(vault.iterations) || VAULT_PBKDF2_ITERATIONS;
  const salt = Buffer.from(String(vault.salt), 'hex');
  const iv = Buffer.from(String(vault.iv), 'hex');
  const combined = Buffer.from(String(vault.ciphertext), 'hex');
  if (combined.length < 17) {
    throw new Error('Malformed vault ciphertext');
  }
  const encrypted = combined.subarray(0, combined.length - 16);
  const authTag = combined.subarray(combined.length - 16);
  const key = crypto.pbkdf2Sync(secret, salt, iterations, 32, 'sha256');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted);
};

module.exports = {
  encryptToken,
  decryptToken,
  isEncryptedPayload,
  encryptDatabaseUrl,
  decryptDatabaseUrl,
  safeDecryptToken,
  verifyAdminCredentialsSecret,
  encryptVaultForClient,
  decryptVaultFromClient,
};
