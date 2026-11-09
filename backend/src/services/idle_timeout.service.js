/**
 * Idle auto lock / session timeout.
 *
 * The timeout is enforced in TWO places:
 *
 *   1. SERVER SIDE (authoritative) — the refresh token carries the moment of
 *      the last activity. When a client tries to refresh an expired session
 *      the refresh is refused with 401 / SESSION_IDLE_TIMEOUT, so a locked
 *      session can never be resurrected.
 *   2. CLIENT SIDE (advisory) — the front-end idle timer locks the UI and
 *      asks for the password. The client can only ever be *stricter* than the
 *      server; it can never unlock a session the server already ended.
 *
 * The decision logic is pure so it can be unit tested with a fixed clock.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const crypto = require("crypto");
const audit = require("./audit.service");
// `hashToken` was used here without being defined (ReferenceError whenever
// getSession ran). It is the SHA-256 helper owned by auth.service.
const { hashToken } = require("./auth.service");

/** The platform default, in minutes. `0` disables the timeout. */
const DEFAULT_IDLE_MINUTES = Number(process.env.IDLE_TIMEOUT_MINUTES || 30);

/** The lock modes a tenant or a user can pick. */
const LOCK_MODES = ["lock", "logout"];

/**
 * Resolve the effective idle timeout.
 *
 * Precedence: the per-user setting wins over the per-tenant setting, which
 * wins over the platform default. `0` means "never time out" and is honoured
 * at every level.
 *
 * @param {object} params { userMinutes, tenantMinutes, globalMinutes }
 * @returns {number} minutes
 */
function resolveIdleTimeoutMinutes(params = {}) {
  const candidates = [params.userMinutes, params.tenantMinutes, params.globalMinutes];
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined || candidate === "") continue;
    const value = Number(candidate);
    if (!Number.isFinite(value) || value < 0) continue;
    return Math.floor(value);
  }
  return DEFAULT_IDLE_MINUTES;
}

/**
 * The moment a session dies because of inactivity.
 *
 * @param {object} params { lastSeenAt, timeoutMinutes }
 * @returns {number|null} epoch ms, or null when the timeout is disabled
 */
function getIdleDeadline(params = {}) {
  const timeoutMinutes = Number(params.timeoutMinutes);
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) return null;
  const lastSeenAt = params.lastSeenAt ? new Date(params.lastSeenAt).getTime() : NaN;
  if (!Number.isFinite(lastSeenAt)) return null;
  return lastSeenAt + timeoutMinutes * 60 * 1000;
}

/**
 * Whether a session is past its idle deadline.
 *
 * @param {object} params { lastSeenAt, timeoutMinutes, now }
 * @returns {boolean}
 */
function isIdleSessionExpired(params = {}) {
  const deadline = getIdleDeadline(params);
  if (deadline === null) return false;
  const now = params.now === undefined || params.now === null ? Date.now() : Number(params.now);
  return Number(now) > deadline;
}

/**
 * Throw when the session is idle-expired.
 *
 * @param {object} params { lastSeenAt, timeoutMinutes, now }
 * @throws {AppError} 401 SESSION_IDLE_TIMEOUT
 */
function assertSessionActive(params = {}) {
  if (!isIdleSessionExpired(params)) return true;
  throw AppError.unauthorized(
    "SESSION_IDLE_TIMEOUT",
    "The session expired because of inactivity. Please sign in again."
  );
}

/**
 * The effective settings of a user (per user override, tenant default).
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Promise<{timeoutMinutes:number, lockMode:string, source:string}>}
 */
async function getEffectiveSettings(tenantId, username) {
  const globalMinutes = DEFAULT_IDLE_MINUTES;

  const rows = await query(
    `SELECT username, timeout_minutes, lock_mode
       FROM idle_session_settings
      WHERE tenant_id = ? AND (username = ? OR username IS NULL)`,
    [tenantId, username]
  ).catch(() => []);

  let userMinutes = null;
  let userLockMode = null;
  let tenantMinutes = null;
  let tenantLockMode = null;

  for (const row of rows) {
    if (row.username && row.username === username) {
      userMinutes = row.timeout_minutes;
      userLockMode = row.lock_mode;
    } else if (!row.username) {
      tenantMinutes = row.timeout_minutes;
      tenantLockMode = row.lock_mode;
    }
  }

  const timeoutMinutes = resolveIdleTimeoutMinutes({
    userMinutes,
    tenantMinutes,
    globalMinutes,
  });

  return {
    timeoutMinutes,
    lockMode: userLockMode || tenantLockMode || "lock",
    source: userMinutes !== null && userMinutes !== undefined ? "user" : tenantMinutes !== null && tenantMinutes !== undefined ? "tenant" : "global",
  };
}

/**
 * Store an idle timeout setting.
 *
 * @param {object} params { tenantId, username, timeoutMinutes, lockMode, updatedBy }
 */
async function setSettings(params = {}) {
  const { tenantId, username = null, timeoutMinutes, lockMode = "lock", updatedBy = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");
  const minutes = Number(timeoutMinutes);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 24 * 60) {
    throw AppError.badRequest("INVALID_TIMEOUT", "The timeout must be between 0 and 1440 minutes");
  }
  if (!LOCK_MODES.includes(lockMode)) {
    throw AppError.badRequest("INVALID_LOCK_MODE", `The lock mode must be one of ${LOCK_MODES.join(", ")}`);
  }

  await query(
    `INSERT INTO idle_session_settings (tenant_id, username, timeout_minutes, lock_mode, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE timeout_minutes = VALUES(timeout_minutes),
                             lock_mode = VALUES(lock_mode),
                             updated_by = VALUES(updated_by)`,
    [tenantId, username, minutes, lockMode, updatedBy]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "idle_timeout",
      entity_id: username || `tenant:${tenantId}`,
      summary: `Idle timeout set to ${minutes} minutes (${lockMode})`,
    },
    { tenant_id: tenantId, username: updatedBy }
  );

  return getEffectiveSettings(tenantId, username);
}

/**
 * The raw settings of a tenant and of a user.
 * @param {number} tenantId
 * @param {string} [username]
 */
async function listSettings(tenantId, username) {
  const rows = await query(
    `SELECT id, tenant_id, username, timeout_minutes, lock_mode, updated_by, updated_at
       FROM idle_session_settings
      WHERE tenant_id = ? ${username ? "AND username = ?" : ""}
      ORDER BY username IS NULL DESC, username ASC`,
    username ? [tenantId, username] : [tenantId]
  );
  return rows;
}

/**
 * The absolute expiry of a refresh token session, given the idle policy.
 *
 * The refresh token can never live longer than the idle timeout, so an idle
 * session cannot be refreshed even when the JWT itself is still valid.
 *
 * @param {object} params { lastSeenAt, timeoutMinutes, absoluteExpiry }
 * @returns {Date}
 */
function getSessionExpiry(params = {}) {
  const idleDeadline = getIdleDeadline(params);
  const absolute = params.absoluteExpiry ? new Date(params.absoluteExpiry).getTime() : null;
  const candidates = [idleDeadline, absolute].filter((value) => Number.isFinite(value));
  if (!candidates.length) return null;
  return new Date(Math.min(...candidates));
}

/**
 * Read the refresh token row of a session.
 * @param {string} refreshToken
 */
async function getSession(refreshToken) {
  if (!refreshToken) return null;
  return queryOne(
    `SELECT device_id, username, tenant_id, refresh_token, created_at, expiry, idle_last_seen_at
       FROM refresh_tokens
      WHERE refresh_token = ?
      LIMIT 1`,
    [hashToken(refreshToken)]
  );
}

/**
 * Record that a session was just used (so the idle clock restarts).
 * @param {object} session
 */
async function touchSession(session) {
  if (!session || !session.refresh_token) return;
  await query(
    `UPDATE refresh_tokens SET idle_last_seen_at = NOW() WHERE refresh_token = ?`,
    [session.refresh_token]
  ).catch(() => {});
}

/**
 * Record the activity of a user without touching every request.
 *
 * The update is throttled to one write per minute, so an active user keeps
 * their session alive without a database write on every single request.
 *
 * @param {number|null} tenantId
 * @param {string|null} username
 */
async function touchUserActivity(tenantId, username) {
  if (!tenantId || !username) return;
  await query(
    `UPDATE refresh_tokens
        SET idle_last_seen_at = NOW()
      WHERE tenant_id = ?
        AND username = ?
        AND (idle_last_seen_at IS NULL OR idle_last_seen_at < DATE_SUB(NOW(), INTERVAL 1 MINUTE))`,
    [tenantId, username]
  ).catch(() => {});
}

/**
 * Cap the expiry of a refresh token with the idle timeout.
 *
 * The refresh token can never live longer than the idle timeout, so an idle
 * session cannot be resurrected even when the JWT itself is still valid.
 *
 * @param {Date|string|number} expiry the absolute expiry
 * @param {number} timeoutMinutes the idle timeout
 * @param {number} [now] epoch ms (injectable for the tests)
 * @returns {Date} the effective expiry
 */
function capSessionExpiry(expiry, timeoutMinutes, now = Date.now()) {
  const absolute = expiry ? new Date(expiry).getTime() : NaN;
  const minutes = Number(timeoutMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return Number.isFinite(absolute) ? new Date(absolute) : null;
  }
  const idleExpiry = Number(now) + minutes * 60 * 1000;
  if (!Number.isFinite(absolute)) return new Date(idleExpiry);
  return new Date(Math.min(absolute, idleExpiry));
}

module.exports = {
  DEFAULT_IDLE_MINUTES,
  LOCK_MODES,
  resolveIdleTimeoutMinutes,
  getIdleDeadline,
  isIdleSessionExpired,
  assertSessionActive,
  getEffectiveSettings,
  setSettings,
  listSettings,
  getSessionExpiry,
  getSession,
  touchSession,
  touchUserActivity,
  capSessionExpiry,
};
