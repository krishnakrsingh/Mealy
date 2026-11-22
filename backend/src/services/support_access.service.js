/**
 * Support-access grants.
 *
 * A tenant owner can grant a NAMED support user temporary administrator access
 * to their tenant. Every grant:
 *   - has an expiry (the access ends by itself),
 *   - is recorded in the audit trail when it is created, revoked and used,
 *   - is stamped on every action taken under it (the grant id is written to
 *     `support_access_log` and to the audit trail).
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The scopes a grant can carry. */
const GRANT_SCOPES = ["viewer", "admin"];

/** How long a grant may last, in hours. */
const MAX_GRANT_HOURS = 24 * 30;

/**
 * Whether a grant is still usable.
 *
 * @param {object} grant { status, expires_at }
 * @param {number} [now]
 * @returns {boolean}
 */
function isGrantActive(grant, now = Date.now()) {
  if (!grant) return false;
  if (grant.status && grant.status !== "active") return false;
  if (grant.revoked_at) return false;
  const expiresAt = grant.expires_at ? new Date(grant.expires_at).getTime() : NaN;
  if (!Number.isFinite(expiresAt)) return false;
  return Number(now) <= expiresAt;
}

/**
 * The expiry a grant gets when the caller does not pick one.
 * @param {number} [hours]
 */
function defaultExpiry(hours = 24) {
  const clamped = Math.min(Math.max(Number(hours) || 24, 1), MAX_GRANT_HOURS);
  return new Date(Date.now() + clamped * 60 * 60 * 1000);
}

/**
 * Create a grant.
 *
 * @param {object} params { tenantId, supportUsername, grantedBy, expiresAt, hours, reason, scope }
 * @returns {Promise<object>} the grant row
 */
async function grantAccess(params = {}) {
  const {
    tenantId,
    supportUsername,
    grantedBy = null,
    expiresAt = null,
    hours = 24,
    reason = null,
    scope = "admin",
  } = params;

  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");
  if (!supportUsername) {
    throw AppError.badRequest("MISSING_SUPPORT_USER", "A support user is required");
  }
  if (!GRANT_SCOPES.includes(scope)) {
    throw AppError.badRequest("INVALID_SCOPE", `The scope must be one of ${GRANT_SCOPES.join(", ")}`);
  }

  const expiry = expiresAt ? new Date(expiresAt) : defaultExpiry(hours);
  if (Number.isNaN(expiry.getTime())) {
    throw AppError.badRequest("INVALID_EXPIRY", "The expiry is not a valid date");
  }
  if (expiry.getTime() <= Date.now()) {
    throw AppError.badRequest("INVALID_EXPIRY", "The expiry must be in the future");
  }

  const result = await withTransaction(async (conn) => {
    // A principal may only hold one active grant per tenant.
    await conn.query(
      `UPDATE support_access_grants
          SET status = 'revoked', revoked_at = NOW(), revoked_by = ?
        WHERE tenant_id = ? AND support_username = ? AND status = 'active'`,
      [grantedBy, tenantId, supportUsername]
    );

    const [insert] = await conn.query(
      `INSERT INTO support_access_grants
        (tenant_id, support_username, granted_by, scope, reason, status, expires_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      [tenantId, supportUsername, grantedBy, scope, reason, expiry]
    );

    const [rows] = await conn.query(
      `SELECT id, tenant_id, support_username, granted_by, scope, reason, status, expires_at, created_at
         FROM support_access_grants WHERE id = ?`,
      [insert.insertId]
    );
    return rows[0];
  });

  await audit.record(
    {
      action: audit.ACTIONS.ACCESS,
      entity: "support_access_grant",
      entity_id: result.id,
      summary: `Support access granted to ${supportUsername} until ${expiry.toISOString()}`,
      after: { support_username: supportUsername, scope, expires_at: expiry },
      meta: { grant_id: result.id, tenant_id: tenantId },
    },
    { tenant_id: tenantId, username: grantedBy }
  );

  events.emit("security.support_access_granted", {
    tenantId,
    supportUsername,
    grantId: result.id,
  });

  return result;
}

/**
 * Revoke a grant.
 * @param {object} params { grantId, revokedBy, tenantId }
 */
async function revokeAccess(params = {}) {
  const { grantId, revokedBy = null, tenantId = null } = params;
  if (!grantId) throw AppError.badRequest("MISSING_GRANT", "A grant id is required");
  // Fail closed: the caller must be scoped to a tenant. Otherwise an unscoped
  // service call could revoke any tenant's grant by id alone.
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  // Scope the lookup to the caller's tenant so a grant belonging to another
  // tenant is indistinguishable from a missing grant.
  const grant = await queryOne(
    `SELECT id, tenant_id, support_username, status, expires_at
       FROM support_access_grants
      WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [grantId, tenantId]
  );
  if (!grant) throw AppError.notFound("GRANT_NOT_FOUND", "The support access grant was not found");
  if (tenantId && Number(grant.tenant_id) !== Number(tenantId)) {
    throw AppError.forbidden("GRANT_WRONG_TENANT", "The grant belongs to another tenant");
  }
  if (grant.status !== "active") {
    throw AppError.conflict("GRANT_NOT_ACTIVE", "The grant is not active");
  }

  await query(
    `UPDATE support_access_grants SET status = 'revoked', revoked_at = NOW(), revoked_by = ? WHERE id = ? AND tenant_id = ?`,
    [revokedBy, grantId, grant.tenant_id]
  );

  await audit.record(
    {
      action: audit.ACTIONS.ACCESS,
      entity: "support_access_grant",
      entity_id: grantId,
      summary: `Support access for ${grant.support_username} revoked`,
      meta: { grant_id: grantId, tenant_id: grant.tenant_id },
    },
    { tenant_id: grant.tenant_id, username: revokedBy }
  );

  events.emit("security.support_access_revoked", {
    tenantId: grant.tenant_id,
    grantId,
  });

  return { id: grantId, status: "revoked" };
}

/**
 * The active grant of a support user in a tenant (or null).
 * @param {number} tenantId
 * @param {string} supportUsername
 * @param {number} [now]
 */
async function getActiveGrant(tenantId, supportUsername, now = Date.now()) {
  if (!tenantId || !supportUsername) return null;
  const grants = await query(
    `SELECT id, tenant_id, support_username, granted_by, scope, reason, status, expires_at, created_at
       FROM support_access_grants
      WHERE tenant_id = ? AND support_username = ? AND status = 'active'
      ORDER BY id DESC`,
    [tenantId, supportUsername]
  );
  const grant = grants.find((candidate) => isGrantActive(candidate, now));
  return grant || null;
}

/**
 * List the grants of a tenant.
 * @param {number} tenantId
 * @param {object} [filters]
 */
async function listGrants(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  const limit = Math.min(Number(filters.limit) || 50, 200);
  return query(
    `SELECT id, tenant_id, support_username, granted_by, scope, reason, status, expires_at,
            revoked_at, revoked_by, created_at
       FROM support_access_grants
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${limit}`,
    params
  );
}

/**
 * Record an action taken under a grant. The grant id is written to the support
 * access log AND to the audit trail, so every privileged action is traceable
 * back to the grant that allowed it.
 *
 * @param {object} params { grant, username, action, entity, entityId, summary, tenantId }
 */
async function recordAction(params = {}) {
  const {
    grant,
    username = null,
    action,
    entity = null,
    entityId = null,
    summary = null,
    tenantId = null,
  } = params;

  if (!grant || !grant.id) return null;

  const tenant = tenantId || grant.tenant_id;

  await query(
    `INSERT INTO support_access_log
      (grant_id, tenant_id, username, action, entity, entity_id, summary)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [grant.id, tenant, username, action, entity, entityId === null ? null : String(entityId), summary]
  );

  await audit.record(
    {
      action: audit.ACTIONS.ACCESS,
      entity: entity || "support_access",
      entity_id: entityId,
      summary: summary || `Support access action: ${action}`,
      meta: { grant_id: grant.id, support_grant: true },
    },
    { tenant_id: tenant, username }
  );

  return { grant_id: grant.id, action, at: new Date().toISOString() };
}

/**
 * The actions taken under a grant.
 * @param {number} grantId
 * @param {object} [filters]
 */
async function listActions(grantId, filters = {}) {
  const limit = Math.min(Number(filters.limit) || 100, 500);
  const where = ["grant_id = ?"];
  const params = [grantId];
  // Allow callers to scope the log to their tenant. The controller already
  // authorises the grant via listGrants(); passing tenantId here adds
  // defence-in-depth for direct service callers without breaking existing
  // calls that omit it.
  if (filters.tenantId) {
    where.push("tenant_id = ?");
    params.push(filters.tenantId);
  }
  return query(
    `SELECT id, grant_id, tenant_id, username, action, entity, entity_id, summary, created_at
       FROM support_access_log
       WHERE ${where.join(" AND ")}
       ORDER BY id DESC
       LIMIT ${limit}`,
    params
  );
}

/**
 * Expire the grants whose expiry has passed. Run by the scheduler.
 * @returns {Promise<number>} the number of grants expired
 */
async function expireGrants(now = new Date()) {
  const result = await query(
    `UPDATE support_access_grants
        SET status = 'expired'
      WHERE status = 'active' AND expires_at <= ?`,
    [now]
  );
  return Number(result?.affectedRows || 0);
}

module.exports = {
  GRANT_SCOPES,
  MAX_GRANT_HOURS,
  isGrantActive,
  defaultExpiry,
  grantAccess,
  revokeAccess,
  getActiveGrant,
  listGrants,
  recordAction,
  listActions,
  expireGrants,
};
