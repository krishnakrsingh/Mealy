/**
 * THIN AAD HELPER over the canonical crypto module (P038-07 / P007-05).
 * ---------------------------------------------------------------------------
 * Binds each secret to its field name so ciphertexts cannot be swapped between
 * fields (SEC-06). Tenant/gateway context is added by callers that have it.
 *
 * NO-AAD FALLBACK REMOVED (P007-05 / P008-01): decryptCredentials no longer
 * retries `decrypt(value)` without AAD when the AAD-bound attempt fails. That
 * retry made AAD advisory and allowed a no-AAD envelope copied from any other
 * domain to decrypt here (cross-tenant credential theft). Decryption now fails
 * closed.
 *
 * ---------------------------------------------------------------------------
 * MIGRATION — do NOT silently drop data
 * ---------------------------------------------------------------------------
 * Legacy rows encrypted without AAD are NOT silently skipped. There are two
 * supported ways to handle them:
 *
 *   A) Re-encrypt (recommended): read legacy rows once by setting the opt-in
 *      flag ALLOW_LEGACY_NO_AAD_DECRYPT=true, then save each row again through
 *      `encryptCredentials()` so it becomes an AAD-bound canonical envelope.
 *      Every legacy read emits a WARN log. Unset the flag when done.
 *
 *   B) Fail closed (default): with the flag unset, any value that cannot be
 *      decrypted with its field AAD throws `CREDENTIAL_AAD_DECRYPT_FAILED`
 *      instead of being omitted from the result. Operators must migrate (A)
 *      before deploying with the flag off.
 *
 * The flag is read from process.env (no new config key required) and must
 * never be enabled in steady state — it re-opens the AAD downgrade hole.
 */
"use strict";

const { decrypt, encryptCredential, buildCredentialAad } = require("../utils/crypto");
const logger = require("./logger");

/** Opt-in migration flag, OFF by default. See MIGRATION note above. */
function legacyNoAadAllowed() {
  return String(process.env.ALLOW_LEGACY_NO_AAD_DECRYPT ?? "").toLowerCase() === "true";
}

/* Bind each secret to its field name so ciphertexts cannot be swapped between
   fields (SEC-06). Tenant/gateway context is added by callers that have it. */
function fieldAad(key) {
  return buildCredentialAad("", "", key);
}

function encryptCredentials(credentials = {}) {
  const encrypted = {};

  for (const key in credentials) {
    if (credentials[key]) {
      encrypted[key] = encryptCredential(credentials[key], fieldAad(key));
    }
  }

  return encrypted;
}

function decryptCredentials(credentials = {}) {
  const decrypted = {};

  for (const key in credentials) {
    const value = credentials[key];

    // Skip missing / masked / null values (not ciphertext).
    if (!value || typeof value !== "object") continue;
    if (!value.iv || !value.content || !value.tag) continue;

    try {
      decrypted[key] = decrypt(value, fieldAad(key));
      continue;
    } catch (error) {
      // AAD-bound decryption failed. NO silent retry without AAD.
      if (!legacyNoAadAllowed()) {
        const failClosed = new Error(
          `decryptCredentials: failed to decrypt "${key}" with its field AAD. ` +
            "Legacy no-AAD ciphertexts must be re-encrypted with AAD " +
            "(set ALLOW_LEGACY_NO_AAD_DECRYPT=true only for a one-time migration)."
        );
        failClosed.code = "CREDENTIAL_AAD_DECRYPT_FAILED";
        failClosed.field = key;
        throw failClosed;
      }

      // Opt-in, migration-only compatibility path. Fail closed if even the
      // no-AAD decrypt fails; never echo attacker-controlled input.
      logger.warn(
        `Legacy no-AAD credential value detected for "${key}"; re-encrypt with AAD`,
        { field: key, code: "LEGACY_NO_AAD_CREDENTIAL" }
      );
      try {
        decrypted[key] = decrypt(value);
      } catch (legacyError) {
        const legacyFail = new Error(
          `decryptCredentials: legacy no-AAD decryption also failed for "${key}"`
        );
        legacyFail.code = "CREDENTIAL_LEGACY_DECRYPT_FAILED";
        legacyFail.field = key;
        throw legacyFail;
      }
    }
  }

  return decrypted;
}

function sanitizeCredentialsForUI(credentials) {
  if (!credentials) return null;

  const safe = {};

  for (const key of Object.keys(credentials)) {
    // Do NOT expose encrypted structure
    safe[key] = "configured"; // or ""
  }

  return safe;
}

module.exports = {
  encryptCredentials,
  decryptCredentials,
  sanitizeCredentialsForUI,
};
