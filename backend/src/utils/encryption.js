/**
 * BACKWARD-COMPATIBILITY SHIM  (P038-07)
 * ---------------------------------------------------------------------------
 * This file used to be a SECOND, independent crypto implementation (its own
 * AES-256-GCM/CBC code, its own key validation). It is now a thin adapter over
 * the single canonical implementation in `utils/crypto.js`. No encryption
 * algorithm lives here; all GCM/CBC work is delegated to the canonical module.
 *
 * It exists only because callers that still use the old colon-delimited string
 * API (`encrypt`/`decrypt` with the ENCRYPTION_KEY domain) cannot be edited in
 * this change. New code should import `utils/crypto.js` directly.
 *
 * Keys come from env keys already present in config: `CONFIG.ENCRYPTION_KEY`
 * (falling back to process.env.ENCRYPTION_KEY). The legacy CBC read path is
 * gated by ALLOW_LEGACY_CBC_DECRYPT — OFF by default, see the MIGRATION note in
 * crypto.js. A failed decrypt NEVER falls back to returning plaintext.
 */
"use strict";

const core = require("./crypto");
const { CONFIG } = require("../config");
const logger = require("./logger");

let cachedLegacyKey = null;
function getLegacyKey() {
  if (!cachedLegacyKey) {
    cachedLegacyKey = core.validateHexKey(
      CONFIG.ENCRYPTION_KEY || process.env.ENCRYPTION_KEY || "",
      "ENCRYPTION_KEY"
    );
  }
  return cachedLegacyKey;
}

/** ALLOW_LEGACY_CBC_DECRYPT is an opt-in migration flag, OFF by default. */
function legacyCbcAllowed() {
  const value = CONFIG.ALLOW_LEGACY_CBC_DECRYPT ?? process.env.ALLOW_LEGACY_CBC_DECRYPT;
  return String(value ?? "").toLowerCase() === "true";
}

/** Legacy string API: `<iv-hex>:<tag-hex>:<ciphertext-hex>` (AES-256-GCM). */
exports.encrypt = (text, aad) => core.encryptLegacy(text, getLegacyKey(), aad);

/**
 * Decrypt a legacy colon-delimited value. Delegates to the canonical codec;
 * fail-closed for malformed/tampered/wrong-AAD input, and the unauthenticated
 * 2-part CBC form is rejected unless the migration flag is explicitly set.
 */
exports.decrypt = (data, aad) =>
  core.decryptLegacy(data, getLegacyKey(), aad, {
    allowLegacyCbc: legacyCbcAllowed(),
    onLegacyUse: (msg) => logger.warn(msg),
  });

/** Whether the legacy ENCRYPTION_KEY domain is usable (ops/health route). */
exports.isConfigured = () => {
  try {
    getLegacyKey();
    return true;
  } catch (e) {
    return false;
  }
};

exports.resetKeyCache = () => {
  cachedLegacyKey = null;
  core.resetKeyCache();
};

/* Re-export the canonical helpers so existing callers can migrate to a single
   import path without changing their require() target. */
exports.encryptCredential = core.encryptCredential;
exports.buildCredentialAad = core.buildCredentialAad;
exports.encryptEnvelope = core.encrypt;
exports.decryptEnvelope = core.decrypt;
