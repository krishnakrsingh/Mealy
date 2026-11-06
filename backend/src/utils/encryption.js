const crypto = require('crypto');
const { CONFIG } = require("../config");

const ALGO = 'aes-256-cbc';

/**
 * Resolve the symmetric key from configuration.
 *
 * The key MUST be 32 bytes of hex (64 hex chars). The shipped `.env` had
 * `ENCRYPTION_KEY=uiflow`, which decodes to a 0-byte buffer and made
 * `createCipheriv` throw "Invalid key length" — every table/invoice id
 * encryption path was broken in production.
 *
 * @returns {Buffer} 32-byte key
 */
function resolveKey() {
  const raw = CONFIG.ENCRYPTION_KEY || process.env.ENCRYPTION_KEY || '';

  if (!raw) {
    throw new Error(
      "ENCRYPTION_KEY is not configured. Set a 32-byte hex key (64 hex characters), e.g. `openssl rand -hex 32`."
    );
  }

  const key = /^[0-9a-fA-F]{64}$/.test(raw.trim())
    ? Buffer.from(raw.trim(), 'hex')
    : Buffer.from(String(raw), 'utf8');

  if (key.length !== 32) {
    throw new Error(
      `ENCRYPTION_KEY must decode to exactly 32 bytes (got ${key.length}). ` +
        "Use 64 hex characters, e.g. `openssl rand -hex 32`."
    );
  }

  return key;
}

let cachedKey = null;
function getKey() {
  if (!cachedKey) cachedKey = resolveKey();
  return cachedKey;
}

/**
 * Encrypt a UTF-8 string. Output format: `<iv-hex>:<ciphertext-hex>`.
 * @param {string} text
 * @returns {string}
 */
exports.encrypt = (text) => {
  if (text === null || text === undefined) return text;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
};

/**
 * Decrypt a value produced by `encrypt`. Returns the input unchanged when it is
 * not in the expected format (legacy plaintext ids).
 * @param {string} data
 * @returns {string}
 */
exports.decrypt = (data) => {
  if (data === null || data === undefined) return data;
  const raw = String(data);
  const parts = raw.split(':');
  if (parts.length !== 2) return raw;
  const [ivHex, encData] = parts;
  if (!/^[0-9a-fA-F]+$/.test(ivHex) || !/^[0-9a-fA-F]*$/.test(encData)) return raw;
  try {
    const iv = Buffer.from(ivHex, 'hex');
    const encrypted = Buffer.from(encData, 'hex');
    const decipher = crypto.createDecipheriv(ALGO, getKey(), iv);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString();
  } catch (error) {
    // Wrong key or corrupt payload — treat as opaque identifier.
    return raw;
  }
};

/**
 * Whether encryption is usable in this environment. Used by the ops/health route
 * so a misconfigured key surfaces as a clear diagnostic rather than a 500.
 */
exports.isConfigured = () => {
  try {
    getKey();
    return true;
  } catch (e) {
    return false;
  }
};

exports.resetKeyCache = () => {
  cachedKey = null;
};
