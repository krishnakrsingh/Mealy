/**
 * Account level identity.
 *
 * One login (an "account") can own and manage MANY companies (tenants):
 *
 *   accounts ──< account_tenants >── tenants
 *
 * The staff table (`users`) is untouched: staff keep signing in exactly as
 * before. The account layer is for the business owner who runs more than one
 * outlet / brand / company from a single login.
 *
 * The JWT of an account session carries the ACTIVE tenant, so switching the
 * active company is a token refresh, not a new login.
 */

const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const { CONFIG } = require("../config");
const audit = require("./audit.service");
const events = require("./events.service");

/** The roles an account can hold inside a tenant. */
const ACCOUNT_ROLES = ["owner", "admin", "member"];

/** How long a password reset / email verification token stays valid. */
const RESET_TOKEN_TTL_MINUTES = 30;
const VERIFICATION_TOKEN_TTL_MINUTES = 60 * 24;

/**
 * Per-account cooldown on account password-reset token issuance. Complements
 * the IP limiter: one account cannot be spammed with reset mails from many
 * source IPs. Bounded in memory (mirrors auth/password.js) so no schema change
 * is required. A restart clears the map, which only means one extra mail at
 * most — the reset tokens themselves remain DB-backed and time-limited.
 */
const ACCOUNT_RESET_COOLDOWN_MS = 60 * 1000;
const lastAccountResetIssuedAt = new Map();

/**
 * Hash a password with the platform salt.
 * @param {string} password
 */
async function hashPassword(password) {
  return bcrypt.hash(String(password), CONFIG.PASSWORD_SALT);
}

/**
 * Hash a one-time token (SHA-256, hex).
 * @param {string} token
 */
function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

/**
 * Create an account.
 *
 * Registration is unauthenticated and creates ONLY the account. It never
 * links the new account to a tenant: attaching to an existing tenant (and
 * granting a role / owner flag, or overwriting tenants.account_id) is a
 * privileged operation that belongs in the authenticated `attachTenant()`
 * flow. Any tenant-related arguments passed here are ignored by design.
 *
 * @param {object} params { name, email, password, phone }
 * @returns {Promise<object>} the created account
 */
async function registerAccount(params = {}) {
  const { name, email, password, phone = null } = params;

  if (!name || !email || !password) {
    throw AppError.badRequest("MISSING_DETAILS", "A name, an e-mail and a password are required");
  }
  if (String(password).length < 8) {
    throw AppError.badRequest("WEAK_PASSWORD", "The password must be at least 8 characters long");
  }

  const existing = await queryOne("SELECT id FROM accounts WHERE email = ? LIMIT 1", [email]);
  if (existing) {
    throw AppError.conflict("ACCOUNT_EXISTS", "An account with this e-mail already exists");
  }

  const passwordHash = await hashPassword(password);

  const account = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO accounts (name, email, password_hash, phone, status) VALUES (?, ?, ?, ?, 'active')`,
      [name, email, passwordHash, phone]
    );
    const accountId = result.insertId;

    const [rows] = await conn.query(
      `SELECT id, name, email, phone, status, email_verified_at, created_at FROM accounts WHERE id = ?`,
      [accountId]
    );
    return rows[0];
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "account",
      entity_id: account.id,
      summary: `Account created for ${email}`,
    },
    { tenant_id: null, username: email }
  );

  events.emit("account.created", { accountId: account.id, email });
  return account;
}

/**
 * Read an account by id.
 * @param {number} accountId
 */
async function getAccount(accountId) {
  return queryOne(
    `SELECT id, name, email, phone, status, email_verified_at, last_login_at, created_at
       FROM accounts WHERE id = ? LIMIT 1`,
    [accountId]
  );
}

/**
 * Read an account by e-mail.
 * @param {string} email
 */
async function getAccountByEmail(email) {
  return queryOne(
    `SELECT id, name, email, phone, status, email_verified_at, token_version, last_login_at, created_at
       FROM accounts WHERE email = ? LIMIT 1`,
    [email]
  );
}

/**
 * Verify the credentials of an account.
 * @param {string} email
 * @param {string} password
 * @returns {Promise<object|null>} the account, or null when the credentials are wrong
 */
async function authenticateAccount(email, password) {
  const row = await queryOne(
    `SELECT id, name, email, phone, status, password_hash, token_version FROM accounts WHERE email = ? LIMIT 1`,
    [email]
  );
  if (!row) {
    // Constant-ish work factor so a missing account is not obviously faster.
    await bcrypt.compare(String(password || ""), "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin");
    return null;
  }
  const matches = await bcrypt.compare(String(password || ""), row.password_hash);
  if (!matches) return null;
  if (row.status !== "active") {
    throw AppError.forbidden("ACCOUNT_SUSPENDED", "This account is not active");
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    status: row.status,
    token_version: row.token_version,
  };
}

/**
 * The companies (tenants) an account can access.
 * @param {number} accountId
 */
async function listAccountTenants(accountId) {
  const rows = await query(
    `SELECT at.id AS account_tenant_id, at.tenant_id, at.role, at.is_owner, at.custom_role_id, at.is_active,
            t.name, t.is_active AS tenant_is_active, t.primary_currency, t.timezone,
            t.payment_gateway_product_id, t.isTrialPlan,
            p.title AS plan_title
       FROM account_tenants at
       JOIN tenants t ON t.id = at.tenant_id
       LEFT JOIN plans p ON p.payment_gateway_product_id = t.payment_gateway_product_id AND p.is_deleted = 0
      WHERE at.account_id = ?
      ORDER BY at.is_owner DESC, t.name ASC`,
    [accountId]
  );
  return rows.map((row) => ({
    accountTenantId: Number(row.account_tenant_id),
    tenantId: Number(row.tenant_id),
    role: row.role,
    isOwner: Boolean(row.is_owner),
    customRoleId: row.custom_role_id,
    isActive: Boolean(row.is_active) && Boolean(row.tenant_is_active),
    name: row.name,
    currency: row.primary_currency,
    timezone: row.timezone,
    planTitle: row.plan_title,
    isTrial: Boolean(row.isTrialPlan),
  }));
}

/**
 * Attach a tenant to an account.
 * @param {object} params { accountId, tenantId, role, isOwner, customRoleId }
 */
async function attachTenant(params = {}) {
  const { accountId, tenantId, role = "member", isOwner = false, customRoleId = null } = params;
  if (!accountId || !tenantId) {
    throw AppError.badRequest("MISSING_DETAILS", "An account and a tenant are required");
  }
  if (!ACCOUNT_ROLES.includes(role)) {
    throw AppError.badRequest("INVALID_ROLE", `The role must be one of ${ACCOUNT_ROLES.join(", ")}`);
  }

  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, custom_role_id)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE role = VALUES(role), is_owner = VALUES(is_owner),
                             custom_role_id = VALUES(custom_role_id), is_active = 1`,
      [accountId, tenantId, role, isOwner ? 1 : 0, customRoleId]
    );
    await conn.query("UPDATE tenants SET account_id = ? WHERE id = ?", [accountId, tenantId]);
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "account_tenant",
      entity_id: tenantId,
      summary: `Tenant ${tenantId} attached to account ${accountId}`,
    },
    { tenant_id: tenantId }
  );

  return listAccountTenants(accountId);
}

/**
 * Detach a tenant from an account.
 * @param {object} params { accountId, tenantId }
 */
async function detachTenant(params = {}) {
  const { accountId, tenantId } = params;
  if (!accountId || !tenantId) {
    throw AppError.badRequest("MISSING_DETAILS", "An account and a tenant are required");
  }
  await query("DELETE FROM account_tenants WHERE account_id = ? AND tenant_id = ?", [accountId, tenantId]);
  await query("UPDATE tenants SET account_id = NULL WHERE id = ? AND account_id = ?", [tenantId, accountId]);
  return listAccountTenants(accountId);
}

/**
 * Create a session for an account.
 *
 * The refresh token is stored HASHED (SHA-256 hex), mirroring the tenant
 * flow (`addRefreshTokenDB` / `verifyRefreshTokenDB`). Previously the raw
 * JWT was stored in `account_sessions.refresh_token`, so a database leak
 * yielded ready-to-use refresh tokens.
 *
 * @param {object} params { accountId, refreshToken, deviceIp, deviceName, deviceLocation, activeTenantId, expiry }
 */
async function createSession(params = {}) {
  const {
    accountId,
    refreshToken,
    deviceIp = null,
    deviceName = null,
    deviceLocation = null,
    activeTenantId = null,
    expiry = null,
  } = params;

  const tokenToStore = refreshToken ? hashToken(refreshToken) : refreshToken;

  const result = await query(
    `INSERT INTO account_sessions
      (account_id, refresh_token, device_ip, device_name, device_location, active_tenant_id, expiry)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [accountId, tokenToStore, deviceIp, deviceName, deviceLocation, activeTenantId, expiry]
  );
  return result.insertId;
}

/**
 * Read a live session.
 *
 * Lookup order:
 *  1. hashed refresh token (new rows),
 *  2. raw refresh token (legacy rows written by createSession before the
 *     hashing fix). The raw fallback is kept for one release so existing
 *     sessions keep working; once every pre-fix session has expired the
 *     fallback can be removed.
 * @param {string} refreshToken
 */
async function getSession(refreshToken) {
  if (!refreshToken) return null;
  const hashed = hashToken(refreshToken);
  const session = await queryOne(
    `SELECT id, account_id, refresh_token, device_ip, device_name, device_location, active_tenant_id, expiry, revoked_at, created_at
       FROM account_sessions
      WHERE refresh_token = ? AND revoked_at IS NULL
      LIMIT 1`,
    [hashed]
  );
  if (session) return session;
  // Legacy fallback: sessions written before the hashing migration stored
  // the raw JWT. Keep one release of overlap so those sessions survive.
  return queryOne(
    `SELECT id, account_id, refresh_token, device_ip, device_name, device_location, active_tenant_id, expiry, revoked_at, created_at
       FROM account_sessions
      WHERE refresh_token = ? AND revoked_at IS NULL
      LIMIT 1`,
    [refreshToken]
  );
}

/**
 * Whether a session is still valid (not revoked, not expired).
 * @param {object} session
 * @param {number} [now]
 */
function isSessionActive(session, now = Date.now()) {
  if (!session) return false;
  if (session.revoked_at) return false;
  if (!session.expiry) return true;
  const expiry = new Date(session.expiry).getTime();
  if (!Number.isFinite(expiry)) return true;
  return Number(now) <= expiry;
}

/**
 * Revoke a session.
 *
 * Revokes both the hashed row (new) and the raw row (legacy) so a logout
 * works regardless of which generation created the session.
 * @param {string} refreshToken
 */
async function revokeSession(refreshToken) {
  if (!refreshToken) return;
  await query(
    `UPDATE account_sessions SET revoked_at = NOW() WHERE refresh_token IN (?, ?) AND revoked_at IS NULL`,
    [hashToken(refreshToken), refreshToken]
  );
}

/**
 * Switch the active tenant of a session.
 *
 * The account must be attached to the tenant; the JWT then carries the new
 * active tenant.
 *
 * @param {object} params { accountId, tenantId, refreshToken }
 * @returns {Promise<object>} the new session
 */
async function switchTenant(params = {}) {
  const { accountId, tenantId, refreshToken } = params;
  if (!accountId || !tenantId) {
    throw AppError.badRequest("MISSING_DETAILS", "An account and a tenant are required");
  }

  const link = await queryOne(
    `SELECT id, role, is_owner, staff_username
       FROM account_tenants
      WHERE account_id = ? AND tenant_id = ? AND is_active = 1 LIMIT 1`,
    [accountId, tenantId]
  );
  if (!link) {
    throw AppError.forbidden("TENANT_NOT_IN_ACCOUNT", "This account has no access to that company");
  }

  if (refreshToken) {
    // Hashed lookup first (new rows), legacy raw second — mirror revokeSession.
    await query(
      `UPDATE account_sessions SET active_tenant_id = ? WHERE refresh_token IN (?, ?)`,
      [tenantId, hashToken(refreshToken), refreshToken]
    );
  }

  await audit.record(
    {
      action: audit.ACTIONS.ACCESS,
      entity: "account_session",
      entity_id: accountId,
      summary: `Active tenant switched to ${tenantId}`,
      meta: { tenant_id: tenantId },
    },
    { tenant_id: tenantId }
  );

  const session = refreshToken ? await getSession(refreshToken) : null;
  return {
    tenantId: Number(tenantId),
    role: link.role,
    isOwner: Boolean(link.is_owner),
    // Set only by an explicit account -> staff link. See linkStaff().
    staffUsername: link.staff_username || null,
    session,
  };
}

/* -------------------------------------------------------------------------- */
/* Explicit account -> staff delegation                                        */
/* -------------------------------------------------------------------------- */

/**
 * Staff members of a tenant that an account may delegate to. Only tenant
 * owners / admins in the account may see this list.
 */
async function listTenantStaff(accountId, tenantId) {
  const link = await queryOne(
    `SELECT role, is_owner FROM account_tenants
      WHERE account_id = ? AND tenant_id = ? AND is_active = 1 LIMIT 1`,
    [accountId, tenantId]
  );
  if (!link || (!link.is_owner && !["owner", "admin"].includes(link.role))) {
    throw AppError.forbidden("TENANT_ADMIN_REQUIRED", "Only an account admin can delegate staff access");
  }

  const rows = await query(
    `SELECT u.username, u.name, u.role, r.slug AS role_slug
       FROM users u
       LEFT JOIN user_roles ur
         ON ur.username = u.username AND ur.tenant_id = u.tenant_id
       LEFT JOIN roles r
         ON r.id = ur.role_id AND r.tenant_id = u.tenant_id AND r.is_active = 1
      WHERE u.tenant_id = ? AND u.is_active = 1
      ORDER BY u.username`,
    [tenantId]
  );
  const seen = new Set();
  return rows
    .filter((row) => {
      const key = String(row.username).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((row) => ({
      username: row.username,
      name: row.name,
      role: row.role,
      roleSlug: row.role_slug || null,
    }));
}

/**
 * Link an account's tenant to an existing staff user. This is the ONLY way an
 * account principal may act through the staff APIs: the delegated staff
 * user's database permissions are authoritative. There is no name-matching
 * shortcut.
 */
async function linkStaff(accountId, tenantId, staffUsername, actor) {
  const username = String(staffUsername || "").trim();
  if (!username) throw AppError.badRequest("MISSING_DETAILS", "A staff username is required");

  const link = await queryOne(
    `SELECT role, is_owner FROM account_tenants
      WHERE account_id = ? AND tenant_id = ? AND is_active = 1 LIMIT 1`,
    [accountId, tenantId]
  );
  if (!link || (!link.is_owner && !["owner", "admin"].includes(link.role))) {
    throw AppError.forbidden("TENANT_ADMIN_REQUIRED", "Only an account admin can delegate staff access");
  }

  const staff = await queryOne(
    "SELECT username, name, role FROM users WHERE tenant_id = ? AND username = ? AND is_active = 1 LIMIT 1",
    [tenantId, username]
  );
  if (!staff) {
    throw AppError.notFound("STAFF_USER_NOT_FOUND", "That staff user does not exist in this company");
  }

  await query(
    `UPDATE account_tenants SET staff_username = ? WHERE account_id = ? AND tenant_id = ? AND is_active = 1`,
    [username, accountId, tenantId]
  );

  await audit.record(
    {
      action: audit.ACTIONS.ACCESS,
      entity: "account_tenant",
      entity_id: accountId,
      summary: `Delegated tenant ${tenantId} to staff user ${username}`,
    },
    { tenant_id: tenantId, username: actor || null }
  );

  return { tenantId: Number(tenantId), staffUsername: username, staff };
}

/** Remove a staff delegation, returning the account to account-scoped access. */
async function unlinkStaff(accountId, tenantId, actor) {
  await query(
    `UPDATE account_tenants SET staff_username = NULL WHERE account_id = ? AND tenant_id = ? AND is_active = 1`,
    [accountId, tenantId]
  );
  await audit.record(
    {
      action: audit.ACTIONS.ACCESS,
      entity: "account_tenant",
      entity_id: accountId,
      summary: `Removed staff delegation for tenant ${tenantId}`,
    },
    { tenant_id: tenantId, username: actor || null }
  );
  return { tenantId: Number(tenantId), staffUsername: null };
}

/**
 * Create a password reset token.
 * @param {string} email
 * @returns {Promise<{token:string, accountId:number}|null>} null when the account does not exist
 */
async function requestPasswordReset(email) {
  const account = await getAccountByEmail(email);
  if (!account) return null;

  // P012-04: enforce a per-account cooldown BEFORE issuing a fresh token/mail.
  // Return null (the same shape as an unknown account) so the controller keeps
  // its generic, non-enumerable response and no mail is sent during the window.
  const cooldownKey = String(account.id);
  const lastIssued = lastAccountResetIssuedAt.get(cooldownKey);
  if (lastIssued && Date.now() - lastIssued < ACCOUNT_RESET_COOLDOWN_MS) {
    return null;
  }

  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60 * 1000);

  await query(
    `INSERT INTO account_password_resets (account_id, token_hash, expires_at) VALUES (?, ?, ?)`,
    [account.id, hashToken(token), expiresAt]
  );

  // Record issuance only after the token is persisted, and bound the map.
  if (lastAccountResetIssuedAt.size > 1000) {
    const cutoff = Date.now() - ACCOUNT_RESET_COOLDOWN_MS;
    for (const [key, issuedAt] of lastAccountResetIssuedAt) {
      if (issuedAt < cutoff) lastAccountResetIssuedAt.delete(key);
    }
  }
  lastAccountResetIssuedAt.set(cooldownKey, Date.now());

  return { token, accountId: account.id, expiresAt };
}

/**
 * Consume a password reset token and set the new password.
 * @param {object} params { token, password }
 */
async function resetPassword(params = {}) {
  const { token, password } = params;
  if (!token || !password) {
    throw AppError.badRequest("MISSING_DETAILS", "A token and a password are required");
  }
  if (String(password).length < 8) {
    throw AppError.badRequest("WEAK_PASSWORD", "The password must be at least 8 characters long");
  }

  const row = await queryOne(
    `SELECT id, account_id FROM account_password_resets
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW()
      LIMIT 1`,
    [hashToken(token)]
  );
  if (!row) {
    throw AppError.badRequest("INVALID_TOKEN", "The reset link is invalid or has expired");
  }

  // P015-05: consume the token atomically BEFORE hashing. The SELECT above is a
  // plain read, so two concurrent requests carrying the same link could both
  // pass it and each set a new password. This conditional UPDATE is the
  // single-use guard: only one request can flip a still-live token to used;
  // the loser gets affectedRows 0 and fails closed instead of continuing.
  const consumed = await query(
    `UPDATE account_password_resets SET used_at = NOW()
      WHERE id = ? AND used_at IS NULL AND expires_at > NOW()`,
    [row.id]
  );
  if (Number(consumed?.affectedRows || 0) !== 1) {
    throw AppError.badRequest("INVALID_TOKEN", "The reset link is invalid or has expired");
  }

  const passwordHash = await hashPassword(password);
  await withTransaction(async (conn) => {
    await conn.query("UPDATE accounts SET password_hash = ?, token_version = token_version + 1 WHERE id = ?", [
      passwordHash,
      row.account_id,
    ]);
    await conn.query("UPDATE account_sessions SET revoked_at = NOW() WHERE account_id = ? AND revoked_at IS NULL", [
      row.account_id,
    ]);
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "account",
      entity_id: row.account_id,
      summary: "Password reset completed",
    },
    { username: null }
  );

  return { success: true, accountId: row.account_id };
}

/**
 * Create an e-mail verification token.
 * @param {number} accountId
 * @returns {Promise<{token:string}>}
 */
async function requestEmailVerification(accountId) {
  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_TTL_MINUTES * 60 * 1000);
  await query(
    `INSERT INTO account_email_verifications (account_id, token_hash, expires_at) VALUES (?, ?, ?)`,
    [accountId, hashToken(token), expiresAt]
  );
  return { token, expiresAt };
}

/**
 * Verify an e-mail address.
 * @param {string} token
 */
async function verifyEmail(token) {
  if (!token) throw AppError.badRequest("MISSING_TOKEN", "A verification token is required");
  const row = await queryOne(
    `SELECT id, account_id FROM account_email_verifications
      WHERE token_hash = ? AND verified_at IS NULL AND expires_at > NOW()
      LIMIT 1`,
    [hashToken(token)]
  );
  if (!row) {
    throw AppError.badRequest("INVALID_TOKEN", "The verification link is invalid or has expired");
  }
  await withTransaction(async (conn) => {
    await conn.query("UPDATE account_email_verifications SET verified_at = NOW() WHERE id = ?", [row.id]);
    await conn.query("UPDATE accounts SET email_verified_at = NOW() WHERE id = ?", [row.account_id]);
  });
  return { success: true, accountId: row.account_id };
}

/**
 * Record a successful sign-in.
 * @param {number} accountId
 */
async function touchLastLogin(accountId) {
  await query("UPDATE accounts SET last_login_at = NOW() WHERE id = ?", [accountId]).catch(() => {});
}

module.exports = {
  ACCOUNT_ROLES,
  RESET_TOKEN_TTL_MINUTES,
  VERIFICATION_TOKEN_TTL_MINUTES,
  hashPassword,
  hashToken,
  registerAccount,
  getAccount,
  getAccountByEmail,
  authenticateAccount,
  listAccountTenants,
  attachTenant,
  detachTenant,
  createSession,
  getSession,
  isSessionActive,
  revokeSession,
  switchTenant,
  listTenantStaff,
  linkStaff,
  unlinkStaff,
  requestPasswordReset,
  resetPassword,
  requestEmailVerification,
  verifyEmail,
  touchLastLogin,
};
