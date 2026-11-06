const crypto = require("crypto");

const ALGO = "aes-256-gcm";
const IV_LENGTH = 12;

/**
 * Resolve the credential-encryption key.
 *
 * `CREDENTIAL_ENCRYPTION_KEY` must be present and decode to exactly 32 bytes.
 * The previous implementation called `Buffer.from(undefined, "hex")` at module
 * load, which throws `TypeError` and prevented the whole app from booting when
 * the variable was missing.
 *
 * @returns {Buffer}
 */
function resolveKey() {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY || "";

  if (!raw) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY is not configured. Set a 32-byte hex key (64 hex characters), e.g. `openssl rand -hex 32`."
    );
  }

  const key = /^[0-9a-fA-F]{64}$/.test(raw.trim())
    ? Buffer.from(raw.trim(), "hex")
    : Buffer.from(String(raw), "utf8");

  if (key.length !== 32) {
    throw new Error(
      `CREDENTIAL_ENCRYPTION_KEY must decode to exactly 32 bytes (got ${key.length}).`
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
 * Encrypt a string with AES-256-GCM.
 * @param {string} text
 * @returns {{iv:string, content:string, tag:string}}
 */
function encrypt(text) {
  if (text === null || text === undefined) return text;
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);

  let encrypted = cipher.update(String(text), "utf8", "hex");
  encrypted += cipher.final("hex");

  const tag = cipher.getAuthTag();

  return {
    iv: iv.toString("hex"),
    content: encrypted,
    tag: tag.toString("hex"),
  };
}

/**
 * Decrypt a value produced by `encrypt`.
 * @param {{iv:string, content:string, tag:string}} encrypted
 * @returns {string}
 */
function decrypt(encrypted) {
  if (!encrypted || !encrypted.iv || !encrypted.content) return encrypted;
  const decipher = crypto.createDecipheriv(
    ALGO,
    getKey(),
    Buffer.from(encrypted.iv, "hex")
  );

  decipher.setAuthTag(Buffer.from(encrypted.tag, "hex"));

  let decrypted = decipher.update(encrypted.content, "hex", "utf8");
  decrypted += decipher.final("utf8");

  return decrypted;
}

/** Whether credential encryption is usable. Surfaced by the ops/health route. */
function isConfigured() {
  try {
    getKey();
    return true;
  } catch (e) {
    return false;
  }
}

function resetKeyCache() {
  cachedKey = null;
}

module.exports = {
  encrypt,
  decrypt,
  isConfigured,
  resetKeyCache,
};
