/**
 * Deployment secret preflight (SEC-09).
 *
 * A default `docker compose up` used to start the API with
 * `JWT_SECRET=change-me-in-production` and a zero `ENCRYPTION_KEY`. That is a
 * forgeable API: anybody who has read this repository can mint an access token
 * for any tenant, and every encrypted table / invoice identifier is
 * decryptable. It also rejects committed DB password placeholders and requires
 * CREDENTIAL_ENCRYPTION_KEY in production (SEC-03 / SEC-09).
 *
 * This module is a pure check so it can be unit tested and reused by the boot
 * path and by `scripts/preflight.js`. It never prints a secret value.
 */

"use strict";

/** Values that are shipped in the repository or in tutorials. */
const KNOWN_PLACEHOLDERS = new Set([
  "change-me-in-production",
  "change-me-to-a-long-random-string",
  "change_me_to_a_long_random_string",
  "changeme",
  "change-me",
  "secret",
  "secretkey",
  "password",
  "your-secret-key",
  "your_secret_key",
  "your-encryption-key",
  "your_encryption_key",
  "development",
  "production",
]);

/** A repeated or trivially guessable string is not a secret. */
function isPlaceholder(value) {
  if (typeof value !== "string") return true;

  const raw = value.trim();
  if (!raw) return true;

  const lower = raw.toLowerCase();
  if (KNOWN_PLACEHOLDERS.has(lower)) return true;
  if (/change[-_ ]?me/i.test(raw)) return true;
  if (/^(example|placeholder|sample|dummy|fake|insecure|not[-_ ]?for[-_ ]?production)/i.test(raw)) {
    return true;
  }
  if (/^0+$/.test(raw)) return true;
  if (/^x{8,}$/i.test(raw) || /^\*{8,}$/.test(raw)) return true;

  /* "aaaaaaaa...", "1111..." and friends carry almost no entropy. */
  if (new Set(raw).size < 4) return true;

  return false;
}

const HEX_32_BYTES = /^[0-9a-f]{64}$/i;

/**
 * @param {NodeJS.ProcessEnv|object} [env]
 * @returns {{ok:boolean, errors:string[]}}
 */
function checkSecrets(env = process.env) {
  const errors = [];

  /* --- JWT signing ------------------------------------------------------ */
  const jwtSecret = env.JWT_SECRET;
  if (isPlaceholder(jwtSecret)) {
    errors.push(
      "JWT_SECRET is missing or a placeholder. Generate one with: openssl rand -hex 32"
    );
  } else if (String(jwtSecret).trim().length < 32) {
    errors.push("JWT_SECRET must be at least 32 characters. Generate one with: openssl rand -hex 32");
  }

  /* --- Identifier / invoice encryption ---------------------------------- */
  const encryptionKey = env.ENCRYPTION_KEY;
  if (!encryptionKey) {
    errors.push(
      "ENCRYPTION_KEY is missing. Generate 32 bytes of hex with: openssl rand -hex 32"
    );
  } else if (!HEX_32_BYTES.test(String(encryptionKey).trim())) {
    errors.push(
      "ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes). Generate one with: openssl rand -hex 32"
    );
  } else if (isPlaceholder(encryptionKey)) {
    errors.push("ENCRYPTION_KEY is a placeholder. Generate a real key with: openssl rand -hex 32");
  }

  /* --- Gateway credential encryption -------------------------------------- */
  /* CREDENTIAL_ENCRYPTION_KEY protects gateway credentials, receipts, wallet
     entries and other integration secrets. In production (i.e. any non-stub
     deployment) it is REQUIRED at boot: crypto.js throws on the first
     encrypt/decrypt otherwise, turning a configuration mistake into runtime
     500s. Local / stub deployments (NODE_ENV !== "production") may leave it
     empty. */
  const credentialKey = env.CREDENTIAL_ENCRYPTION_KEY;
  const hasCredentialKey =
    credentialKey !== undefined && String(credentialKey).trim() !== "";
  const isProduction = String(env.NODE_ENV || "").toLowerCase() === "production";

  if (!hasCredentialKey) {
    if (isProduction) {
      errors.push(
        "CREDENTIAL_ENCRYPTION_KEY is required in production (gateway, receipt and wallet features encrypt with it). Generate one with: openssl rand -hex 32"
      );
    }
  } else if (!HEX_32_BYTES.test(String(credentialKey).trim())) {
    errors.push(
      "CREDENTIAL_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes). Generate one with: openssl rand -hex 32"
    );
  } else if (isPlaceholder(credentialKey)) {
    errors.push(
      "CREDENTIAL_ENCRYPTION_KEY is a placeholder. Generate a real key with: openssl rand -hex 32"
    );
  }

  /* --- Domain separation -------------------------------------------------- */
  /* ENCRYPTION_KEY protects identifier/invoice values while
     CREDENTIAL_ENCRYPTION_KEY protects gateway and integration
     credentials. Reusing one key for both domains lets a compromise
     of one domain decrypt the other and defeats key rotation, so the
     two keys MUST differ. Comparison is case-insensitive: hex keys
     differ only by letter case are the same key. */
  if (encryptionKey && hasCredentialKey) {
    const enc = String(encryptionKey).trim().toLowerCase();
    const cred = String(credentialKey).trim().toLowerCase();
    if (enc === cred) {
      errors.push(
        "ENCRYPTION_KEY and CREDENTIAL_ENCRYPTION_KEY must be different keys (domain separation). Generate each with: openssl rand -hex 32"
      );
    }
  }

  /* --- Database passwords (compose / deploy-time vars) --------------------- */
  /* docker-compose.yml refuses to render without MYSQL_PASSWORD and
     MYSQL_ROOT_PASSWORD, but a copied .env.example used to ship the publicly
     known values "change-me" / "change-me-root". These variables are only set
     in the deploy environment (the API container receives DATABASE_URL), so
     validate them when present: a deploy pipeline that loads the root .env
     must not bring up a database with known credentials. */
  for (const name of ["MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD"]) {
    const value = env[name];
    if (value === undefined) continue;
    if (isPlaceholder(value)) {
      errors.push(
        `${name} is missing or a placeholder. Generate one with: openssl rand -hex 32`
      );
    } else if (String(value).trim().length < 16) {
      errors.push(
        `${name} must be at least 16 characters. Generate one with: openssl rand -hex 32`
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Throw when the environment is not safe to expose.
 *
 * @param {NodeJS.ProcessEnv|object} [env]
 * @returns {{ok:true, errors:[]}}
 */
function assertSecrets(env = process.env) {
  const result = checkSecrets(env);
  if (!result.ok) {
    const error = new Error(
      `Refusing to start with an insecure configuration:\n${result.errors
        .map((message) => `  - ${message}`)
        .join("\n")}`
    );
    error.code = "INSECURE_CONFIG";
    error.errors = result.errors;
    throw error;
  }
  return result;
}

module.exports = { checkSecrets, assertSecrets, isPlaceholder };
