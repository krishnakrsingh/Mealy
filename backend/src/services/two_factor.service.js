/**
 * Two factor authentication (TOTP + recovery codes).
 *
 * The verification logic lives in small, pure helpers so it can be tested with
 * a fixed timestamp and a known RFC 6238 vector (test/platform/two_factor.test.js):
 *
 *   verifyTotp(token, secret, timestampMs) -> boolean
 *
 * The library used is `otplib` (the maintained reference implementation). Its
 * `epoch` option is what makes a fixed-timestamp test possible.
 */

const { authenticator } = require("otplib");
const crypto = require("crypto");
const jsonwebtoken = require("jsonwebtoken");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const { CONFIG } = require("../config");
const { AUDIENCE } = require("../utils/jwt");
const { encrypt, decrypt, isConfigured: isEncryptionConfigured } = require("../utils/encryption");
const audit = require("./audit.service");
const events = require("./events.service");

/** How long the pre-authentication challenge of a 2FA login stays valid. */
const CHALLENGE_TTL = "5m";

/** The TOTP parameters used by the platform. */
const TOTP = {
  step: 30,
  digits: 6,
  window: 1,
  algorithm: "sha1",
  issuer: "Mealy",
};

/** How many recovery codes are issued. */
const RECOVERY_CODE_COUNT = 10;

/** How long a recovery code stays valid. */
const RECOVERY_CODE_TTL_MINUTES = 60 * 24 * 30; // 30 days

/** Failed 2FA attempts before the principal is locked (per-process). */
const MAX_VERIFY_ATTEMPTS = 5;

/** How long a 2FA lock lasts after MAX_VERIFY_ATTEMPTS failures. */
const VERIFY_LOCK_MS = 15 * 60 * 1000;

/** jtis of challenges that were already consumed (single-use). */
const revokedChallengeJtis = new Set();

/** Per-principal failure counters: key -> { count, lockedUntil }. */
const verifyAttempts = new Map();

function attemptKey(principalType, principalId, tenantId) {
  // Include the tenant so identical usernames in different tenants cannot
  // share (and lock out) each other's failed-verification counter.
  const tenant =
    tenantId === null || tenantId === undefined || tenantId === "" ? "none" : String(tenantId);
  return `${principalType}:${String(principalId)}:${tenant}`;
}

function isVerifyLocked(key, now = Date.now()) {
  const entry = verifyAttempts.get(key);
  if (!entry) return false;
  if (entry.lockedUntil && Number(now) < entry.lockedUntil) return true;
  if (entry.lockedUntil && Number(now) >= entry.lockedUntil) {
    verifyAttempts.delete(key);
  }
  return false;
}

function recordVerifyFailure(key, now = Date.now()) {
  const entry = verifyAttempts.get(key) || { count: 0, lockedUntil: null };
  entry.count += 1;
  if (entry.count >= MAX_VERIFY_ATTEMPTS) {
    entry.lockedUntil = Number(now) + VERIFY_LOCK_MS;
  }
  verifyAttempts.set(key, entry);
  return entry;
}

function clearVerifyFailures(key) {
  verifyAttempts.delete(key);
}

function isChallengeRevokedMemory(jti) {
  return Boolean(jti) && revokedChallengeJtis.has(String(jti));
}

/**
 * Permanently revoke a challenge so it can never be used again. The in-memory
 * deny-list is immediate; the database row (when the
 * `two_factor_challenges` table exists) makes it durable across restarts.
 * The database write is fire-and-forget so revocation is never blocked on it.
 */
function revokeChallenge(jti) {
  if (!jti) return;
  const id = String(jti);
  if (revokedChallengeJtis.size > 10000) {
    // Bound the memory footprint; challenges live 5 minutes so old entries
    // are only useful during that window.
    revokedChallengeJtis.clear();
  }
  revokedChallengeJtis.add(id);
  query(
    `INSERT IGNORE INTO two_factor_challenges (jti, revoked_at) VALUES (?, NOW())`,
    [id]
  ).catch(() => {});
}

/**
 * Whether a jti is revoked in the database (multi-instance durability).
 * Returns false when the table is unavailable (code before migrate).
 */
async function isChallengeRevokedDB(jti) {
  if (!jti) return false;
  if (isChallengeRevokedMemory(jti)) return true;
  try {
    const row = await queryOne(
      `SELECT jti FROM two_factor_challenges WHERE jti = ? LIMIT 1`,
      [String(jti)]
    );
    return Boolean(row);
  } catch (error) {
    if (error && (error.code === "ER_NO_SUCH_TABLE" || /two_factor_challenges/.test(String(error.message || "")))) {
      return false;
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Build a TOTP instance bound to a fixed point in time.
 * @param {number} [timestampMs] the moment the code must be valid for
 * @param {number} [digits] 6 (platform default) or 8 (the RFC 6238 vectors)
 */
function totpAt(timestampMs, digits) {
  const instance = authenticator.clone();
  instance.options = {
    epoch: Number.isFinite(Number(timestampMs)) ? Number(timestampMs) : Date.now(),
    step: TOTP.step,
    digits: Number.isFinite(Number(digits)) ? Number(digits) : TOTP.digits,
    window: TOTP.window,
    algorithm: TOTP.algorithm,
  };
  return instance;
}

/**
 * Generate the TOTP code of a secret at a given moment.
 * @param {string} secret base32 secret
 * @param {number} [timestampMs]
 * @param {number} [digits]
 * @returns {string}
 */
function generateTotp(secret, timestampMs, digits) {
  return totpAt(timestampMs, digits).generate(secret);
}

/**
 * Verify a TOTP code.
 *
 * @param {string} token the code the user typed
 * @param {string} secret the base32 secret
 * @param {object} [options] { timestamp, digits } — the moment the code must be
 *        valid for, and the number of digits
 * @returns {boolean}
 */
function verifyTotp(token, secret, options = {}) {
  if (!token || !secret) return false;
  const trimmed = String(token).trim();
  const digits = Number.isFinite(Number(options.digits)) ? Number(options.digits) : TOTP.digits;
  if (!new RegExp(`^\\d{${digits}}$`).test(trimmed)) return false;
  try {
    return Boolean(totpAt(options.timestamp, digits).check(trimmed, secret));
  } catch (error) {
    console.error("[two-factor] totp check failed:", error.message);
    return false;
  }
}

/**
 * The `otpauth://` URI an authenticator app scans.
 *
 * @param {string} secret
 * @param {string} accountLabel the e-mail or username
 * @returns {string}
 */
function buildOtpAuthUri(secret, accountLabel) {
  return authenticator.keyuri(String(accountLabel || "user"), TOTP.issuer, secret);
}

/**
 * Hash a recovery code (SHA-256). The codes are short-lived and single use, so
 * a fast hash is enough — they are never used to authenticate a password.
 * @param {string} code
 * @returns {string}
 */
function hashRecoveryCode(code) {
  return crypto.createHash("sha256").update(String(code).trim().toUpperCase()).digest("hex");
}

/**
 * Generate a set of recovery codes.
 * @param {number} [count]
 * @returns {string[]} the plain codes — they are only ever returned once
 */
function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    // 10 characters, no ambiguous glyphs.
    const raw = crypto.randomBytes(8).toString("hex").toUpperCase().slice(0, 10);
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

/**
 * Whether a principal must use 2FA to sign in.
 *
 * @param {object} params { userEnabled, tenantRequired, tenantRequiresForAdmins, role }
 * @returns {boolean}
 */
function isTwoFactorRequired(params = {}) {
  if (params.userEnabled) return true;
  if (params.tenantRequired) return true;
  if (params.tenantRequiresForAdmins && params.role === "admin") return true;
  return false;
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Compare two tenant ids, treating null/undefined/empty values as "none".
 * Tenant ids are normally integers, so compare them as strings after normalising.
 * @param {*} a
 * @param {*} b
 * @returns {boolean} true when both refer to the same tenant (or both to none)
 */
function sameTenant(a, b) {
  const normalise = (value) => {
    if (value === null || value === undefined || value === "") return null;
    return String(value);
  };
  return normalise(a) === normalise(b);
}

/**
 * The 2FA record of a principal, or null.
 *
 * When `tenantId` carries a real value the lookup is scoped to that tenant so
 * that identically-named users in different tenants cannot read each other's
 * 2FA state. When it is null/undefined the lookup stays unscoped for legacy
 * callers (e.g. account principals and tests that do not know a tenant).
 *
 * @param {string} principalType "user" | "account"
 * @param {string} principalId
 * @param {number|string|null} [tenantId]
 */
async function getRecord(principalType, principalId, tenantId) {
  const params = [principalType, principalId];
  let tenantClause = "";
  if (tenantId !== null && tenantId !== undefined) {
    tenantClause = " AND tenant_id = ?";
    params.push(tenantId);
  }
  return queryOne(
    `SELECT id, principal_type, principal_id, tenant_id, secret, status, confirmed_at, enabled_at, last_used_at
       FROM two_factor_auth
      WHERE principal_type = ? AND principal_id = ?${tenantClause}
      LIMIT 1`,
    params
  );
}

/**
 * The tenant level 2FA policy.
 * @param {number|null} tenantId
 */
async function getTenantSettings(tenantId) {
  if (!tenantId) return { is_required: 0, require_for_admins: 0 };
  const row = await queryOne(
    `SELECT is_required, require_for_admins FROM two_factor_tenant_settings WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  return row || { is_required: 0, require_for_admins: 0 };
}

/**
 * Insert hashed recovery codes, with an expiry when the `expires_at` column
 * exists (migration 2026_11_07_001_auth_hardening.sql). Falls back to the
 * legacy three-column insert when the column is absent.
 */
async function insertRecoveryCodes(conn, principalType, principalId, recoveryCodes) {
  for (const recoveryCode of recoveryCodes) {
    try {
      await conn.query(
        `INSERT INTO two_factor_recovery_codes (principal_type, principal_id, code_hash, expires_at)
         VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))`,
        [principalType, principalId, hashRecoveryCode(recoveryCode)]
      );
    } catch (error) {
      const missingColumn =
        error && (error.code === "ER_BAD_FIELD_ERROR" || /expires_at/.test(String(error.message || "")));
      if (!missingColumn) throw error;
      await conn.query(
        `INSERT INTO two_factor_recovery_codes (principal_type, principal_id, code_hash) VALUES (?, ?, ?)`,
        [principalType, principalId, hashRecoveryCode(recoveryCode)]
      );
    }
  }
}

/**
 * Start the enrolment: create (or replace) the pending secret and return the
 * secret + the `otpauth://` URI. The secret is NOT active until it is confirmed.
 *
 * @param {object} params { principalType, principalId, tenantId, accountLabel }
 */
async function enroll(params = {}) {
  const { principalType = "user", principalId, tenantId = null, accountLabel } = params;
  if (!principalId) throw AppError.badRequest("MISSING_PRINCIPAL", "A principal is required");

  if (!isEncryptionConfigured()) {
    throw AppError.internal(
      "TWO_FACTOR_ENCRYPTION_NOT_CONFIGURED",
      "Two-factor enrolment is unavailable: server encryption is not configured. " +
        "Set ENCRYPTION_KEY (64 hex characters) and retry."
    );
  }

  // A principal id may be a username, and usernames are legal in more than one
  // tenant. Fail closed: never let one tenant replace another tenant's 2FA
  // secret by re-enrolling the same principal id.
  const existing = await getRecord(principalType, principalId);
  if (existing && !sameTenant(existing.tenant_id, tenantId)) {
    throw AppError.conflict(
      "TWO_FACTOR_TENANT_MISMATCH",
      "Two-factor authentication is already enrolled for this identity in another workspace"
    );
  }

  const secret = authenticator.generateSecret(20);
  const stored = encrypt(secret);

  await withTransaction(async (conn) => {
    // Defence in depth for the check above: the schema's unique key is
    // (principal_type, principal_id) with no tenant, so a concurrent enrolment
    // from another tenant can still collide. Only rotate the secret when the
    // tenant matches (the null-safe `<=>` handles null tenant ids).
    await conn.query(
      `INSERT INTO two_factor_auth (principal_type, principal_id, tenant_id, secret, status)
       VALUES (?, ?, ?, ?, 'pending')
       ON DUPLICATE KEY UPDATE
         secret = IF(tenant_id <=> VALUES(tenant_id), VALUES(secret), secret),
         status = IF(tenant_id <=> VALUES(tenant_id), 'pending', status),
         confirmed_at = IF(tenant_id <=> VALUES(tenant_id), NULL, confirmed_at)`,
      [principalType, principalId, tenantId, stored]
    );
    await conn.query(
      `DELETE FROM two_factor_recovery_codes WHERE principal_type = ? AND principal_id = ?`,
      [principalType, principalId]
    );
  });

  return {
    secret,
    otpauthUri: buildOtpAuthUri(secret, accountLabel || principalId),
    digits: TOTP.digits,
    period: TOTP.step,
    algorithm: TOTP.algorithm.toUpperCase(),
  };
}

/**
 * Confirm the enrolment with the first TOTP code and issue recovery codes.
 *
 * @param {object} params { principalType, principalId, code, timestamp }
 * @returns {Promise<{recoveryCodes:string[]}>}
 */
async function confirm(params = {}) {
  const { principalType = "user", principalId, code, timestamp, tenantId = null } = params;
  const record = await getRecord(principalType, principalId, tenantId);
  if (!record) throw AppError.notFound("TWO_FACTOR_NOT_FOUND", "No pending 2FA enrolment");
  if (record.status !== "pending") {
    throw AppError.conflict("TWO_FACTOR_ALREADY_ACTIVE", "2FA is already active");
  }

  let secret = record.secret;
  if (isEncryptionConfigured()) {
    try { secret = decrypt(record.secret); } catch (e) {
      try {
        require("../utils/logger").warn("Legacy plaintext 2FA secret detected, re-enroll recommended");
      } catch (logErr) {
        console.warn("Legacy plaintext 2FA secret detected, re-enroll recommended", logErr?.message || "");
      }
      secret = record.secret;
    }
  }
  if (!verifyTotp(code, secret, { timestamp })) {
    throw AppError.badRequest("INVALID_TOTP", "The code is not valid");
  }

  const recoveryCodes = generateRecoveryCodes();
  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE two_factor_auth
          SET status = 'enabled', confirmed_at = NOW(), enabled_at = NOW()
        WHERE principal_type = ? AND principal_id = ?`,
      [principalType, principalId]
    );
    await conn.query(
      `DELETE FROM two_factor_recovery_codes WHERE principal_type = ? AND principal_id = ?`,
      [principalType, principalId]
    );
    await insertRecoveryCodes(conn, principalType, principalId, recoveryCodes);
  });

  events.emit("security.two_factor_enabled", { principalType, principalId });
  return { recoveryCodes };
}

/**
 * Disable 2FA for a principal.
 * @param {object} params { principalType, principalId, tenantId }
 */
async function disable(params = {}) {
  const { principalType = "user", principalId, tenantId = null } = params;

  // A principal id may be a username reused across tenants. Fail closed: only
  // proceed when the 2FA record belongs to this tenant (a null tenantId
  // targets a platform principal, whose record also has a null tenant_id).
  const record = await getRecord(principalType, principalId, tenantId);
  if (!record || !sameTenant(record.tenant_id, tenantId)) {
    // No record for this tenant. If an enrolment exists under a different
    // tenant, reject it rather than silently touching that tenant's 2FA.
    const other = await getRecord(principalType, principalId);
    if (other) {
      throw AppError.conflict(
        "TWO_FACTOR_TENANT_MISMATCH",
        "Two-factor authentication is enrolled for this identity in another workspace"
      );
    }
    return { success: true };
  }

  await withTransaction(async (conn) => {
    // Null-safe `<=>` matches platform principals whose tenant_id is NULL.
    await conn.query(
      `UPDATE two_factor_auth SET status = 'disabled'
        WHERE principal_type = ? AND principal_id = ? AND tenant_id <=> ?`,
      [principalType, principalId, tenantId]
    );
    // The recovery-code table has no tenant_id column, so scope the delete by
    // requiring a matching-tenant 2FA record via an EXISTS predicate.
    await conn.query(
      `DELETE FROM two_factor_recovery_codes
        WHERE principal_type = ? AND principal_id = ?
          AND EXISTS (
            SELECT 1 FROM two_factor_auth a
             WHERE a.principal_type = ? AND a.principal_id = ? AND a.tenant_id <=> ?
          )`,
      [principalType, principalId, principalType, principalId, tenantId]
    );
  });
  events.emit("security.two_factor_disabled", { principalType, principalId, tenantId });
  return { success: true };
}

/**
 * Regenerate the recovery codes of an enabled principal.
 * @param {object} params { principalType, principalId, tenantId }
 * @returns {Promise<{recoveryCodes:string[]}>}
 */
async function regenerateRecoveryCodes(params = {}) {
  const { principalType = "user", principalId, tenantId = null } = params;
  const record = await getRecord(principalType, principalId, tenantId);
  if (!record || record.status !== "enabled") {
    throw AppError.conflict("TWO_FACTOR_NOT_ENABLED", "2FA is not enabled");
  }
  const recoveryCodes = generateRecoveryCodes();
  await withTransaction(async (conn) => {
    await conn.query(
      `DELETE FROM two_factor_recovery_codes WHERE principal_type = ? AND principal_id = ?`,
      [principalType, principalId]
    );
    await insertRecoveryCodes(conn, principalType, principalId, recoveryCodes);
  });
  return { recoveryCodes };
}

/**
 * Consume a recovery code. A code can be used exactly once.
 *
 * @param {object} params { principalType, principalId, code }
 * @returns {Promise<boolean>} true when the code was valid and is now used
 */
async function consumeRecoveryCode(params = {}) {
  const { principalType = "user", principalId, code } = params;
  if (!code) return false;
  const hash = hashRecoveryCode(code);

  return withTransaction(async (conn) => {
    let rows;
    try {
      [rows] = await conn.query(
        `SELECT id FROM two_factor_recovery_codes
          WHERE principal_type = ? AND principal_id = ? AND code_hash = ? AND used_at IS NULL
            AND (expires_at IS NULL OR expires_at > NOW())
          LIMIT 1
          FOR UPDATE`,
        [principalType, principalId, hash]
      );
    } catch (error) {
      const missingColumn =
        error && (error.code === "ER_BAD_FIELD_ERROR" || /expires_at/.test(String(error.message || "")));
      if (!missingColumn) throw error;
      [rows] = await conn.query(
        `SELECT id FROM two_factor_recovery_codes
          WHERE principal_type = ? AND principal_id = ? AND code_hash = ? AND used_at IS NULL
          LIMIT 1
          FOR UPDATE`,
        [principalType, principalId, hash]
      );
    }
    if (!rows.length) return false;
    const [result] = await conn.query(
      `UPDATE two_factor_recovery_codes SET used_at = NOW() WHERE id = ? AND used_at IS NULL`,
      [rows[0].id]
    );
    // A concurrent request may have consumed the same code first.
    return Number(result.affectedRows || 0) === 1;
  });
}

/**
 * Verify the second factor of a sign-in.
 *
 * Accepts a TOTP code or a recovery code. A successful TOTP verification is
 * recorded on the 2FA row.
 *
 * @param {object} params { principalType, principalId, code, timestamp, tenantId, role }
 * @returns {Promise<{method:"totp"|"recovery_code"}>}
 */
async function verifySecondFactor(params = {}) {
  const { principalType = "user", principalId, code, timestamp, tenantId = null, role = null } = params;
  if (!code) throw AppError.badRequest("MISSING_CODE", "A 2FA code is required");

  const key = attemptKey(principalType, principalId, tenantId);
  if (isVerifyLocked(key)) {
    throw AppError.tooManyRequests("TWO_FACTOR_LOCKED", "Too many failed two factor attempts, please try again later");
  }

  const record = await getRecord(principalType, principalId, tenantId);
  if (!record || record.status !== "enabled") {
    throw AppError.badRequest("TWO_FACTOR_NOT_ENABLED", "2FA is not enabled for this account");
  }

  let secret = record.secret;
  if (isEncryptionConfigured()) {
    try { secret = decrypt(record.secret); } catch (e) {
      try {
        require("../utils/logger").warn("Legacy plaintext 2FA secret detected, re-enroll recommended");
      } catch (logErr) {
        console.warn("Legacy plaintext 2FA secret detected, re-enroll recommended", logErr?.message || "");
      }
      secret = record.secret;
    }
  }

  if (verifyTotp(code, secret, { timestamp })) {
    clearVerifyFailures(key);
    await query(
      `UPDATE two_factor_auth SET last_used_at = NOW() WHERE principal_type = ? AND principal_id = ?`,
      [principalType, principalId]
    );
    events.emit("security.two_factor_verified", { principalType, principalId, method: "totp" });
    return { method: "totp" };
  }

  const used = await consumeRecoveryCode({ principalType, principalId, code });
  if (used) {
    clearVerifyFailures(key);
    await query(
      `UPDATE two_factor_auth SET last_used_at = NOW() WHERE principal_type = ? AND principal_id = ?`,
      [principalType, principalId]
    );
    events.emit("security.two_factor_verified", {
      principalType,
      principalId,
      method: "recovery_code",
    });
    return { method: "recovery_code" };
  }

  recordVerifyFailure(key);
  events.emit("security.two_factor_failed", { principalType, principalId, tenantId, role });
  throw AppError.unauthorized("INVALID_TWO_FACTOR", "The two factor code is not valid");
}

/**
 * The status of the 2FA of a principal (never leaks the secret).
 * @param {object} params { principalType, principalId, tenantId, role }
 */
async function getStatus(params = {}) {
  const { principalType = "user", principalId, tenantId = null, role = null } = params;
  const record = await getRecord(principalType, principalId, tenantId);
  const settings = await getTenantSettings(tenantId);
  const userEnabled = Boolean(record && record.status === "enabled");

  return {
    enabled: userEnabled,
    pending: Boolean(record && record.status === "pending"),
    enrolledAt: record ? record.enabled_at || record.confirmed_at : null,
    lastUsedAt: record ? record.last_used_at : null,
    tenantRequired: Boolean(settings.is_required),
    tenantRequiresForAdmins: Boolean(settings.require_for_admins),
    required: isTwoFactorRequired({
      userEnabled,
      tenantRequired: Boolean(settings.is_required),
      tenantRequiresForAdmins: Boolean(settings.require_for_admins),
      role,
    }),
  };
}

/**
 * Set the tenant level 2FA policy.
 * @param {object} params { tenantId, isRequired, requireForAdmins, updatedBy }
 */
async function setTenantSettings(params = {}) {
  const { tenantId, isRequired = false, requireForAdmins = true, updatedBy = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  await query(
    `INSERT INTO two_factor_tenant_settings (tenant_id, is_required, require_for_admins, updated_by)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE is_required = VALUES(is_required),
                             require_for_admins = VALUES(require_for_admins),
                             updated_by = VALUES(updated_by)`,
    [tenantId, isRequired ? 1 : 0, requireForAdmins ? 1 : 0, updatedBy]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "two_factor_policy",
      entity_id: tenantId,
      summary: `2FA policy updated (required=${Boolean(isRequired)}, admins=${Boolean(requireForAdmins)})`,
    },
    { tenant_id: tenantId, username: updatedBy }
  );

  return getTenantSettings(tenantId);
}

/* -------------------------------------------------------------------------- */
/* The pre-authentication challenge                                             */
/* -------------------------------------------------------------------------- */

/**
 * Mint the short-lived token that carries a half-authenticated user through
 * the 2FA step. It grants nothing: it only proves that the password was
 * correct.
 *
 * @param {object} payload { username, tenant_id, role, name }
 * @returns {string}
 */
function generateChallengeToken(payload) {
  const jti =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : crypto.randomBytes(16).toString("hex");
  return jsonwebtoken.sign(
    { ...payload, typ: "twoFactor", pending_two_factor: true, jti },
    CONFIG.JWT_SECRET,
    {
      expiresIn: CHALLENGE_TTL,
      issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
      // Its own audience, so it can never be accepted by isAuthenticated even
      // if the payload looked like a session.
      audience: AUDIENCE.twoFactor,
    }
  );
}

/**
 * Verify a challenge token. A challenge that was already consumed (single-use)
 * is rejected here via the in-memory deny-list; the controller additionally
 * checks the durable database list before minting a session.
 * @param {string} token
 * @returns {object} the decoded payload
 */
function verifyChallengeToken(token) {
  try {
    const decoded = jsonwebtoken.verify(token, CONFIG.JWT_SECRET, {
      issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
      audience: AUDIENCE.twoFactor,
    });
    if (!decoded || decoded.pending_two_factor !== true || decoded.typ !== "twoFactor") {
      throw new Error("Not a 2FA challenge");
    }
    const jti = decoded.jti || decoded.jwtId || null;
    if (isChallengeRevokedMemory(jti)) {
      throw new Error("Challenge already used");
    }
    return decoded;
  } catch (error) {
    throw AppError.unauthorized("INVALID_CHALLENGE", "The sign-in challenge is invalid or has expired");
  }
}

module.exports = {
  TOTP,
  RECOVERY_CODE_COUNT,
  CHALLENGE_TTL,
  RECOVERY_CODE_TTL_MINUTES,
  MAX_VERIFY_ATTEMPTS,
  VERIFY_LOCK_MS,
  totpAt,
  generateTotp,
  verifyTotp,
  buildOtpAuthUri,
  hashRecoveryCode,
  generateRecoveryCodes,
  isTwoFactorRequired,
  generateChallengeToken,
  verifyChallengeToken,
  getRecord,
  getTenantSettings,
  enroll,
  confirm,
  disable,
  regenerateRecoveryCodes,
  consumeRecoveryCode,
  verifySecondFactor,
  getStatus,
  setTenantSettings,
  revokeChallenge,
  isChallengeRevokedDB,
  isChallengeRevokedMemory,
  isVerifyLocked,
  recordVerifyFailure,
  clearVerifyFailures,
};
