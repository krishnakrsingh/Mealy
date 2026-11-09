const crypto = require('crypto');
const { CONFIG } = require("../config");
const logger = require("./logger");

const ALGO_GCM = 'aes-256-gcm';
const ALGO_CBC = 'aes-256-cbc';
const GCM_IV_LEN = 12;

/**
 * Resolve the symmetric key from configuration.
 *
 * The key MUST be 32 bytes of hex (64 hex chars). Non-hex or wrong-length
 * keys are rejected at runtime so a misconfigured secret fails fast instead
 * of silently before encrypt/decrypt.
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

  const trimmed = String(raw).trim();

  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error(
      "ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes), e.g. `openssl rand -hex 32`."
    );
  }

  const key = Buffer.from(trimmed, 'hex');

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

function aadBuffer(aad) {
  if (aad === undefined || aad === null || aad === '') return null;
  if (typeof aad === 'string') return Buffer.from(aad, 'utf8');
  if (aad && typeof aad === 'object' && Buffer.isBuffer(aad)) return aad;
  if (aad && typeof aad === 'object' && aad.aad !== undefined && aad.aad !== null) {
    return Buffer.from(String(aad.aad), 'utf8');
  }
  return Buffer.from(String(aad), 'utf8');
}

/**
 * Encrypt a UTF-8 string with AES-256-GCM. Output format: `<iv-hex>:<tag-hex>:<ciphertext-hex>`.
 * @param {string} text
 * @param {string|object} [aad] optional AAD context (e.g. "two_factor",
 *   "invoice_identifier") binding ciphertext to its use domain. Omitting it
 *   keeps the legacy no-AAD behaviour so existing ciphertexts remain
 *   readable; callers that bind an AAD must pass it to decrypt.
 * @returns {string}
 */
exports.encrypt = (text, aad) => {
  if (text === null || text === undefined) return text;
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const cipher = crypto.createCipheriv(ALGO_GCM, getKey(), iv);
  const aadBuf = aadBuffer(aad);
  if (aadBuf) cipher.setAAD(aadBuf);
  const encrypted = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return iv.toString('hex') + ':' + tag.toString('hex') + ':' + encrypted.toString('hex');
};

/**
 * Decrypt a value produced by `encrypt`.
 *
 * - 3 parts (`iv:tag:cipher`) -> AES-256-GCM. Any failure (tamper, wrong key,
 *   malformed payload) throws; GCM must never fall back to silent return.
 * - 2 parts (`iv:cipher`) -> legacy AES-256-CBC fallback so existing data
 *   still decrypts. Emits a logger.warn (source data predates GCM). A
 *   corrupt or non-hex 2-part value is returned as-is (conservative:
 *   2-part strings also occur as plaintext containing one colon, e.g.
 *   a time, so this shape keeps its old opaque-identifier behaviour).
 * - Anything else -> throws. Previously the value was returned unchanged
 *   as "legacy plaintext", which silently accepted forged or truncated
 *   ciphertexts. Failing closed here prevents that passthrough.
 *
 * @param {string} data
 * @param {string|object} [aad] the AAD the value was encrypted with, if any
 * @returns {string}
 */
exports.decrypt = (data, aad) => {
  if (data === null || data === undefined) return data;
  const raw = String(data);
  const parts = raw.split(':');

  if (parts.length === 3) {
    const [ivHex, tagHex, encData] = parts;
    if (
      !/^[0-9a-fA-F]+$/.test(ivHex) ||
      !/^[0-9a-fA-F]+$/.test(tagHex) ||
      !/^[0-9a-fA-F]*$/.test(encData)
    ) {
      throw new Error("Decryption failed: invalid encrypted payload");
    }
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(encData, 'hex');
    const decipher = crypto.createDecipheriv(ALGO_GCM, getKey(), iv);
    const aadBuf = aadBuffer(aad);
    if (aadBuf) decipher.setAAD(aadBuf);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString();
  }

  if (parts.length === 2) {
    const [ivHex, encData] = parts;
    if (!/^[0-9a-fA-F]+$/.test(ivHex) || !/^[0-9a-fA-F]*$/.test(encData)) return raw;
    logger.warn("Legacy AES-256-CBC encrypted value detected; consider re-encrypting");
    try {
      const iv = Buffer.from(ivHex, 'hex');
      const encrypted = Buffer.from(encData, 'hex');
      const decipher = crypto.createDecipheriv(ALGO_CBC, getKey(), iv);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString();
    } catch (error) {
      // Legacy fallback keeps the old opaque-identifier behaviour: a corrupt
      // CBC payload is returned as-is rather than throwing (see note above).
      return raw;
    }
  }

  throw new Error("Decryption failed: unrecognized encrypted payload format");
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
