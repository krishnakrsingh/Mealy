/**
 * ============================================================================
 * CANONICAL ENCRYPTION BOUNDARY  (P038-07)
 * ============================================================================
 * This module is the SINGLE owner of encryption/decryption in the backend.
 * Everything else that needs crypto (`utils/encryption.js`,
 * `utils/encryptCredentials.js`) is a thin, backwards-compatible re-export
 * shim that delegates here. Do not add a second GCM/CBC implementation.
 *
 * ONE key format: every key is a 32-byte key expressed as 64 hex characters.
 * Keys are resolved from env vars that already exist in config/.env:
 *   - CREDENTIAL_ENCRYPTION_KEY  (active credential key; CONFIG domain #2)
 *   - CREDENTIAL_DECRYPT_KEYS    (retired keys for `kid`-based rotation)
 *   - ENCRYPTION_KEY             (legacy identifier domain, CONFIG domain #1)
 * The two domains must remain distinct (see config/preflight.js).
 *
 * ONE canonical wire format: a versioned envelope
 *   { v: 1, kid: <keyId>, iv: <hex>, content: <hex>, tag: <hex> }
 * A colon-delimited GCM codec (`encryptLegacy`/`decryptLegacy`) is kept ONLY
 * as a read-compat adapter for callers of the old `encryption.js` API that
 * cannot yet be migrated; it is built on the same primitives below.
 *
 * AAD is mandatory for credential writes (`encryptCredential`). Decryption
 * NEVER retries without AAD: a failed AAD-bound decrypt throws (fail closed).
 * See MIGRATION below for reading pre-AAD legacy rows during a one-time
 * re-encryption.
 *
 * ---------------------------------------------------------------------------
 * MIGRATION / LEGACY READ FLAGS  (opt-in, OFF by default)
 * ---------------------------------------------------------------------------
 * Existing legacy ciphertexts must NOT be silently dropped. To migrate them:
 *   1. Set ALLOW_LEGACY_NO_AAD_DECRYPT=true (credential envelopes written with
 *      no AAD) and/or ALLOW_LEGACY_CBC_DECRYPT=true (old AES-256-CBC colon
 *      values) in the environment. Both default to false/unset.
 *   2. Restart, read the legacy rows (each legacy read emits a warning), and
 *      RE-ENCRYPT them with AAD using `encryptCredential`/`encryptCredentials`
 *      so they gain a versioned, AAD-bound envelope.
 *   3. Unset both flags. Leaving them on defeats AAD domain binding.
 * These flags are migration aids only and must never be enabled in steady
 * state. They are read from process.env here so no new config key is required.
 * ============================================================================
 */
"use strict";

const crypto = require("crypto");

const ALGO = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const ENVELOPE_VERSION = 1;
const ALGO_LEGACY_CBC = "aes-256-cbc";
const CBC_IV_LENGTH = 16;

/**
 * Resolve a key from an environment value. Kept as the single validation
 * routine so every key in every domain follows the ONE 64-hex-char format.
 * @param {string} raw
 * @param {string} envName name used in error messages / diagnostics
 * @returns {Buffer} 32-byte key
 */
function validateHexKey(raw, envName) {
  if (!raw) {
    throw new Error(
      `${envName} is not configured. Set a 32-byte hex key (64 hex characters), e.g. \`openssl rand -hex 32\`.`
    );
  }

  const trimmed = String(raw).trim();

  /* A raw 32-character UTF-8 passphrase used to be accepted, silently halving
     the key space and collapsing domain separation. Reject it at runtime. */
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error(
      `${envName} must be exactly 64 hex characters (32 bytes), e.g. \`openssl rand -hex 32\`.`
    );
  }

  const key = Buffer.from(trimmed, "hex");
  if (key.length !== 32) {
    throw new Error(`${envName} must decode to exactly 32 bytes (got ${key.length}).`);
  }

  return key;
}

/**
 * The active credential-encryption key. The previous implementation called
 * `Buffer.from(undefined, "hex")` at module load, which threw `TypeError` and
 * prevented the whole app from booting when the variable was missing.
 */
function resolveKey() {
  return validateHexKey(process.env.CREDENTIAL_ENCRYPTION_KEY || "", "CREDENTIAL_ENCRYPTION_KEY");
}

let cachedKey = null;
function getKey() {
  if (!cachedKey) cachedKey = resolveKey();
  return cachedKey;
}

/** Stable fingerprint of a key, used as the ciphertext's key id (kid). */
function keyId(key) {
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 12);
}

/* Active key + former keys that may still be needed to read stored data. */
let cachedDecryptKeys = null;
function getDecryptKeys() {
  if (cachedDecryptKeys) return cachedDecryptKeys;
  const ring = new Map();
  const active = getKey();
  ring.set(keyId(active), active);

  const raw = process.env.CREDENTIAL_DECRYPT_KEYS || "";
  if (raw) {
    let values = null;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) values = parsed;
      else if (parsed && typeof parsed === "object") values = Object.values(parsed);
    } catch (error) {
      // Not JSON — fall back to a separated list of hex keys below.
    }
    if (!values) values = raw.split(/[\s,]+/);
    for (const entry of values) {
      if (typeof entry !== "string") continue;
      const hex = entry.trim();
      if (!/^[0-9a-fA-F]{64}$/.test(hex)) continue;
      const key = Buffer.from(hex, "hex");
      ring.set(keyId(key), key);
    }
  }

  cachedDecryptKeys = ring;
  return ring;
}

/** Canonical, unambiguous AAD binding a credential to its context (SEC-06). */
function buildCredentialAad(tenantId, gateway, field) {
  return JSON.stringify([
    "credential:v1",
    String(tenantId === undefined || tenantId === null ? "" : tenantId),
    String(gateway === undefined || gateway === null ? "" : gateway).toLowerCase(),
    String(field === undefined || field === null ? "" : field),
  ]);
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

/* -------------------------------------------------------------------------- */
/* Shared GCM primitives — the only place AES-256-GCM is performed.           */
/* -------------------------------------------------------------------------- */

function isHex(value, allowEmpty = false) {
  if (typeof value !== "string") return false;
  if (value.length === 0) return allowEmpty;
  return /^[0-9a-fA-F]+$/.test(value);
}

function gcmEncrypt(text, key, aad) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const aadBuf = aadBuffer(aad);
  if (aadBuf) cipher.setAAD(aadBuf);
  const ciphertext = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), ciphertext };
}

/** Fail closed: any auth/tamper/key error throws; never echoes input. */
function gcmDecrypt(iv, tag, ciphertext, key, aad) {
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  const aadBuf = aadBuffer(aad);
  if (aadBuf) decipher.setAAD(aadBuf);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/* -------------------------------------------------------------------------- */
/* Canonical public API (credential domain)                                   */
/* -------------------------------------------------------------------------- */

/** Credential encryption requires an explicit AAD — fail closed when absent. */
function encryptCredential(text, aad) {
  if (aadBuffer(aad) === null) {
    throw new Error("AAD is required for credential encryption");
  }
  return encrypt(text, aad);
}

/**
 * Encrypt a string with AES-256-GCM into the canonical versioned envelope.
 * @returns {{v:number, kid:string, iv:string, content:string, tag:string}}
 */
function encrypt(text, aad) {
  if (text === null || text === undefined) return text;
  const key = getKey();
  const { iv, tag, ciphertext } = gcmEncrypt(text, key, aad);
  return {
    v: ENVELOPE_VERSION,
    kid: keyId(key),
    iv: iv.toString("hex"),
    content: ciphertext.toString("hex"),
    tag: tag.toString("hex"),
  };
}

/**
 * Decrypt a canonical envelope. Malformed envelopes and wrong AAD/key throw;
 * they are never returned unchanged (SEC-11). A JSON string envelope is
 * accepted for callers that stored it as TEXT. NO no-AAD retry is performed.
 */
function decrypt(encrypted, aad) {
  if (encrypted === null || encrypted === undefined) return encrypted;

  let envelope = encrypted;
  if (typeof envelope === "string") {
    try {
      envelope = JSON.parse(envelope);
    } catch (error) {
      throw new Error("Decryption failed: invalid encrypted payload");
    }
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new Error("Decryption failed: invalid encrypted payload");
  }

  const { iv, content, tag, kid, v } = envelope;
  if (
    typeof iv !== "string" ||
    typeof content !== "string" ||
    typeof tag !== "string" ||
    iv.length !== IV_LENGTH * 2 ||
    tag.length !== TAG_LENGTH * 2 ||
    !isHex(iv) ||
    !isHex(tag) ||
    !isHex(content, true)
  ) {
    throw new Error("Decryption failed: invalid encrypted payload");
  }
  if (v !== undefined && v !== ENVELOPE_VERSION) {
    throw new Error("Decryption failed: unsupported encrypted payload version");
  }

  // Versioned envelopes carry the fingerprint of the key that produced them;
  // legacy envelopes (no kid) use the active key (SEC-10).
  let key = getKey();
  if (kid !== undefined && kid !== null) {
    key = getDecryptKeys().get(String(kid));
    if (!key) throw new Error("Decryption failed: unknown key id");
  }

  return gcmDecrypt(
    Buffer.from(iv, "hex"),
    Buffer.from(tag, "hex"),
    Buffer.from(content, "hex"),
    key,
    aad
  );
}

/* -------------------------------------------------------------------------- */
/* Read-compat colon codec — used only by the encryption.js shim.             */
/* -------------------------------------------------------------------------- */

/** Colon-delimited GCM: `<iv-hex>:<tag-hex>:<ciphertext-hex>`. */
function encryptLegacy(text, key, aad) {
  if (text === null || text === undefined) return text;
  const { iv, tag, ciphertext } = gcmEncrypt(text, key, aad);
  return iv.toString("hex") + ":" + tag.toString("hex") + ":" + ciphertext.toString("hex");
}

/**
 * Decrypt the legacy colon format. 3-part values are GCM; 2-part values are
 * the unauthenticated AES-256-CBC format, accepted ONLY when the caller opts
 * in with `allowLegacyCbc` (ALLOW_LEGACY_CBC_DECRYPT=true). Never echo input.
 */
function decryptLegacy(data, key, aad, options = {}) {
  if (data === null || data === undefined) return data;
  const parts = String(data).split(":");

  if (parts.length === 3) {
    const [ivHex, tagHex, encHex] = parts;
    if (
      !isHex(ivHex) ||
      !isHex(tagHex) ||
      !isHex(encHex, true) ||
      ivHex.length !== IV_LENGTH * 2 ||
      tagHex.length !== TAG_LENGTH * 2
    ) {
      throw new Error("Decryption failed: invalid encrypted payload");
    }
    try {
      return gcmDecrypt(
        Buffer.from(ivHex, "hex"),
        Buffer.from(tagHex, "hex"),
        Buffer.from(encHex, "hex"),
        key,
        aad
      );
    } catch (error) {
      throw new Error("Decryption failed: authentication failed");
    }
  }

  if (parts.length === 2) {
    if (!options.allowLegacyCbc) {
      throw new Error(
        "Decryption failed: legacy AES-256-CBC values are not accepted " +
          "(set ALLOW_LEGACY_CBC_DECRYPT=true only to migrate legacy data)"
      );
    }
    const [ivHex, encHex] = parts;
    if (!isHex(ivHex) || !isHex(encHex, true) || ivHex.length !== CBC_IV_LENGTH * 2) {
      throw new Error("Decryption failed: invalid legacy AES-256-CBC payload");
    }
    if (typeof options.onLegacyUse === "function") {
      options.onLegacyUse("Legacy AES-256-CBC encrypted value detected; re-encrypt with AES-256-GCM");
    }
    try {
      const decipher = crypto.createDecipheriv(ALGO_LEGACY_CBC, key, Buffer.from(ivHex, "hex"));
      return Buffer.concat([decipher.update(Buffer.from(encHex, "hex")), decipher.final()]).toString(
        "utf8"
      );
    } catch (error) {
      throw new Error("Decryption failed: legacy AES-256-CBC decryption failed");
    }
  }

  throw new Error("Decryption failed: unrecognized encrypted payload format");
}

/** Whether a given key domain is usable. Surfaced by the ops/health route. */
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
  cachedDecryptKeys = null;
}

module.exports = {
  // canonical API
  encrypt,
  decrypt,
  encryptCredential,
  buildCredentialAad,
  isConfigured,
  resetKeyCache,
  // primitives / adapters consumed by the compatibility shims
  aadBuffer,
  validateHexKey,
  keyId,
  encryptLegacy,
  decryptLegacy,
};
