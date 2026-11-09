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

  const trimmed = String(raw).trim();

  /* Only 64 hex characters (32 bytes) is accepted. A 32-character
     passphrase used as raw UTF-8 was previously accepted, which
     silently halves the key space and collapses the domain-separation
     guarantee with ENCRYPTION_KEY. Reject it at runtime. */
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error(
      "CREDENTIAL_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes), e.g. `openssl rand -hex 32`."
    );
  }

  const key = Buffer.from(trimmed, "hex");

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

function aadBuffer(aad) {
  if (aad === undefined || aad === null || aad === "") return null;
  if (typeof aad === "string") return Buffer.from(aad, "utf8");
  if (aad && typeof aad === "object" && Buffer.isBuffer(aad)) return aad;
  if (aad && typeof aad === "object" && aad.aad !== undefined && aad.aad !== null) {
    return Buffer.from(String(aad.aad), "utf8");
  }
  return Buffer.from(String(aad), "utf8");
}

/**
 * Encrypt a string with AES-256-GCM.
 * @param {string} text
 * @param {string|object} [aad] optional AAD context (e.g. "gateway")
 *   binding ciphertext to its use domain. Callers that encrypt with an
 *   AAD must pass the same AAD to decrypt; omitting it is equivalent to
 *   the legacy no-AAD behaviour so old ciphertexts stay readable.
 * @returns {{iv:string, content:string, tag:string}}
 */
function encrypt(text, aad) {
  if (text === null || text === undefined) return text;
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const aadBuf = aadBuffer(aad);
  if (aadBuf) cipher.setAAD(aadBuf);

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
 * @param {string|object} [aad] the AAD the value was encrypted with, if any
 * @returns {string}
 */
function decrypt(encrypted, aad) {
  if (!encrypted || !encrypted.iv || !encrypted.content) return encrypted;
  const decipher = crypto.createDecipheriv(
    ALGO,
    getKey(),
    Buffer.from(encrypted.iv, "hex")
  );

  const aadBuf = aadBuffer(aad);
  if (aadBuf) decipher.setAAD(aadBuf);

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
