/**
 * Staff invitations.
 *
 * An owner invites a staff member by email. The invite carries a single-use
 * token (nanoid), the legacy role and scopes, and optionally an RBAC role and
 * a list of granular permission codes. Accepting the invite creates the user
 * account and assigns the role / scopes in one transaction.
 */

const bcrypt = require("bcryptjs");
const { nanoid } = require("nanoid");
const { AppError } = require("../utils/errors");
const { CONFIG } = require("../config");
const audit = require("./audit.service");
const { resolvePermissionRows } = require("./permission.service");
const { legacyScopesForRole } = require("./role.service");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/** Default lifetime of an invitation: 72 hours. */
const DEFAULT_EXPIRY_HOURS = 72;

/** Legacy roles an invite may carry (`users.role` is an enum). */
const INVITE_ROLES = ["admin", "user"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise a scope list into the CSV stored on `users.scope`.
 * @param {string[]|string|null} scopes
 * @returns {string}
 */
function normalizeScopes(scopes) {
  if (!scopes) return "";
  const list = Array.isArray(scopes) ? scopes : String(scopes).split(",");
  const cleaned = list
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  return Array.from(new Set(cleaned)).join(",");
}

/**
 * Normalise a permission code list.
 * @param {string[]|string|null} codes
 * @returns {string[]}
 */
function normalizePermissionCodes(codes) {
  if (!codes) return [];
  const list = Array.isArray(codes) ? codes : String(codes).split(",");
  return Array.from(
    new Set(
      list
        .map((c) => String(c || "").trim())
        .filter(Boolean)
    )
  );
}

/**
 * Is the invite still usable?
 * @param {object} invite
 * @param {number} [nowMs]
 */
function isInviteUsable(invite, nowMs = Date.now()) {
  if (!invite) return false;
  if (invite.status !== "pending") return false;
  if (!invite.expires_at) return true;
  const expiresAt = new Date(invite.expires_at).getTime();
  if (Number.isNaN(expiresAt)) return true;
  return expiresAt > nowMs;
}

/**
 * Public shape of an invite (never exposes anything but the token).
 * @param {object} row
 */
function shapeInvite(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    email: row.email,
    name: row.name,
    role: row.role,
    role_id: row.role_id,
    scopes: row.scopes ? String(row.scopes).split(",").filter(Boolean) : [],
    permission_codes: row.permission_codes
      ? (() => {
          try {
            const parsed = JSON.parse(row.permission_codes);
            return Array.isArray(parsed) ? parsed : [];
          } catch (e) {
            return [];
          }
        })()
      : [],
    status: row.status,
    expires_at: row.expires_at,
    accepted_at: row.accepted_at,
    invited_by: row.invited_by,
    created_at: row.created_at,
    token: row.token,
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the invitations of a tenant.
 * @param {number} tenantId
 * @param {{ status?: string, page?: number, perPage?: number }} [filters]
 */
async function listInvites(tenantId, filters = {}) {
  const { query, queryOne } = db();
  const params = [tenantId];
  let where = "tenant_id = ?";

  if (filters.status) {
    where += " AND status = ?";
    params.push(filters.status);
  }

  const page = Math.max(Number(filters.page) || 1, 1);
  const perPage = Math.min(Math.max(Number(filters.perPage) || 25, 1), 100);
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT id, tenant_id, email, name, role, role_id, scopes, permission_codes, status,
            expires_at, accepted_at, invited_by, created_at, token
       FROM staff_invites
      WHERE ${where}
      ORDER BY id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const countRow = await queryOne(
    `SELECT COUNT(*) AS total FROM staff_invites WHERE ${where}`,
    params
  );

  return {
    rows: rows.map(shapeInvite),
    pagination: {
      page,
      perPage,
      total: Number(countRow?.total || 0),
      totalPages: Math.ceil(Number(countRow?.total || 0) / perPage),
    },
  };
}

/**
 * Fetch one invitation of a tenant.
 * @param {number} tenantId
 * @param {number} inviteId
 */
async function getInvite(tenantId, inviteId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, email, name, role, role_id, scopes, permission_codes, status,
            expires_at, accepted_at, invited_by, created_at, token
       FROM staff_invites
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [inviteId, tenantId]
  );
  if (!row) throw AppError.notFound("INVITE_NOT_FOUND", "Invitation not found");
  return shapeInvite(row);
}

/**
 * Look an invitation up by its token. The token IS the credential, so this
 * lookup is deliberately not tenant scoped.
 * @param {string} token
 */
async function getInviteByToken(token) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, email, name, role, role_id, scopes, permission_codes, status,
            expires_at, accepted_at, invited_by, created_at, token
       FROM staff_invites
      WHERE token = ?
      LIMIT 1`,
    [token]
  );
  return row ? shapeInvite(row) : null;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Create an invitation.
 *
 * @param {number} tenantId
 * @param {{email?: string, name?: string, role?: string, roleId?: number|null, scopes?: string[], permissionCodes?: string[], expiresInHours?: number}} payload
 * @param {{username?: string, role?: string, ip?: string, userAgent?: string}} [ctx]
 */
async function createInvite(tenantId, payload = {}, ctx = {}) {
  const { query } = db();

  const email = payload.email ? String(payload.email).trim().toLowerCase() : null;
  if (!email) throw AppError.badRequest("INVITE_EMAIL_REQUIRED", "Email is required");

  const role = INVITE_ROLES.includes(payload.role) ? payload.role : "user";
  const scopes = normalizeScopes(payload.scopes);
  const permissionCodes = normalizePermissionCodes(payload.permissionCodes);

  let roleId = null;
  if (payload.roleId) {
    const roleRow = await query(
      `SELECT id FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [payload.roleId, tenantId]
    );
    if (!roleRow[0]) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");
    roleId = roleRow[0].id;
  }

  const hours = Number(payload.expiresInHours) > 0 ? Number(payload.expiresInHours) : DEFAULT_EXPIRY_HOURS;
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  const token = nanoid(32);

  const rows = await query(
    `INSERT INTO staff_invites
       (tenant_id, token, email, name, role, role_id, scopes, permission_codes, status, expires_at, invited_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [
      tenantId,
      token,
      email,
      payload.name ? String(payload.name).trim() : null,
      role,
      roleId,
      scopes || null,
      permissionCodes.length ? JSON.stringify(permissionCodes) : null,
      expiresAt,
      ctx.username || null,
    ]
  );

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "staff_invite",
      entity_id: rows.insertId,
      summary: `Staff invitation created for ${email}`,
      after: { email, role, role_id: roleId, scopes },
    },
    {
      tenant_id: tenantId,
      username: ctx.username || null,
      role: ctx.role || null,
      ip: ctx.ip || null,
      userAgent: ctx.userAgent || null,
    }
  );

  return getInvite(tenantId, rows.insertId);
}

/**
 * Revoke a pending invitation.
 * @param {number} tenantId
 * @param {number} inviteId
 * @param {object} [ctx]
 */
async function revokeInvite(tenantId, inviteId, ctx = {}) {
  const { query, queryOne } = db();
  const row = await queryOne(
    `SELECT id, status FROM staff_invites WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [inviteId, tenantId]
  );
  if (!row) throw AppError.notFound("INVITE_NOT_FOUND", "Invitation not found");
  if (row.status === "accepted") {
    throw AppError.badRequest("INVITE_ALREADY_ACCEPTED", "This invitation was already accepted");
  }

  await query(
    `UPDATE staff_invites SET status = 'revoked' WHERE id = ? AND tenant_id = ?`,
    [inviteId, tenantId]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "staff_invite",
      entity_id: inviteId,
      summary: "Staff invitation revoked",
      before: { status: row.status },
      after: { status: "revoked" },
    },
    {
      tenant_id: tenantId,
      username: ctx.username || null,
      role: ctx.role || null,
      ip: ctx.ip || null,
      userAgent: ctx.userAgent || null,
    }
  );

  return getInvite(tenantId, inviteId);
}

/**
 * Accept an invitation: create the user account and assign the role/scopes.
 *
 * @param {string} token
 * @param {{username: string, password: string, name?: string, phone?: string, email?: string, designation?: string}} payload
 */
async function acceptInvite(token, payload = {}) {
  const { withTransaction, queryOne } = db();

  const username = String(payload.username || "").trim().toLowerCase();
  const password = String(payload.password || "");
  if (!username) throw AppError.badRequest("USERNAME_REQUIRED", "Username is required");
  if (password.length < 6) {
    throw AppError.badRequest("PASSWORD_TOO_SHORT", "Password must be at least 6 characters long");
  }

  const hashed = await bcrypt.hash(password, CONFIG.PASSWORD_SALT || 10);

  const created = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id, tenant_id, email, name, role, role_id, scopes, permission_codes, status, expires_at
         FROM staff_invites
        WHERE token = ?
        LIMIT 1
        FOR UPDATE`,
      [token]
    );
    const invite = rows[0];
    if (!invite) throw AppError.notFound("INVITE_NOT_FOUND", "Invitation not found");

    if (invite.status === "accepted") {
      throw AppError.conflict("INVITE_ALREADY_ACCEPTED", "This invitation was already accepted");
    }
    if (invite.status === "revoked") {
      throw AppError.badRequest("INVITE_REVOKED", "This invitation was revoked");
    }
    if (!isInviteUsable(invite)) {
      await conn.query(
        `UPDATE staff_invites SET status = 'expired' WHERE id = ? AND tenant_id = ? AND status = 'pending'`,
        [invite.id, invite.tenant_id]
      );
      throw AppError.badRequest("INVITE_EXPIRED", "This invitation has expired");
    }

    const [existingUser] = await conn.query(
      `SELECT username FROM users WHERE username = ? AND tenant_id = ? LIMIT 1`,
      [username, invite.tenant_id]
    );
    if (existingUser[0]) {
      throw AppError.conflict("USERNAME_TAKEN", "This username is already taken");
    }

    const scopeCsv = normalizeScopes(invite.scopes);

    await conn.query(
      `INSERT INTO users (username, password, name, role, phone, email, scope, designation, tenant_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        username,
        hashed,
        payload.name ? String(payload.name).trim() : invite.name || username,
        invite.role,
        payload.phone ? String(payload.phone).trim() : null,
        payload.email ? String(payload.email).trim().toLowerCase() : invite.email,
        scopeCsv || null,
        payload.designation ? String(payload.designation).trim() : null,
        invite.tenant_id,
      ]
    );

    if (invite.role_id) {
      await conn.query(
        `INSERT INTO user_roles (username, role_id, tenant_id) VALUES (?, ?, ?)`,
        [username, invite.role_id, invite.tenant_id]
      );
      const roleRow = await conn.query(`SELECT slug FROM roles WHERE id = ? LIMIT 1`, [
        invite.role_id,
      ]);
      const legacy = roleRow[0] ? legacyScopesForRole(invite.tenant_id, roleRow[0].slug) : [];
      if (legacy.length) {
        await conn.query(
          `UPDATE users SET scope = ? WHERE username = ? AND tenant_id = ?`,
          [normalizeScopes(`${scopeCsv},${legacy.join(",")}`), username, invite.tenant_id]
        );
      }
    }

    let permissionCodes = [];
    if (invite.permission_codes) {
      try {
        const parsed = JSON.parse(invite.permission_codes);
        if (Array.isArray(parsed)) permissionCodes = parsed;
      } catch (e) {
        permissionCodes = [];
      }
    }
    if (permissionCodes.length) {
      const permissionRows = await resolvePermissionRows(permissionCodes);
      for (const permission of permissionRows) {
        await conn.query(
          `INSERT INTO user_permissions (username, permission_id, tenant_id) VALUES (?, ?, ?)`,
          [username, permission.id, invite.tenant_id]
        );
      }
    }

    await conn.query(
      `UPDATE staff_invites SET status = 'accepted', accepted_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [invite.id, invite.tenant_id]
    );

    return { username, tenant_id: invite.tenant_id, role: invite.role };
  });

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "user",
      entity_id: created.username,
      summary: `Staff invitation accepted, account created for ${created.username}`,
      after: { username: created.username, role: created.role },
    },
    {
      tenant_id: created.tenant_id,
      username: created.username,
      role: created.role,
    }
  );

  return {
    username: created.username,
    role: created.role,
    tenant_id: created.tenant_id,
  };
}

/**
 * Mark expired pending invitations of a tenant.
 * @param {number} tenantId
 */
async function expireStaleInvites(tenantId) {
  const { query } = db();
  const rows = await query(
    `UPDATE staff_invites
        SET status = 'expired'
      WHERE tenant_id = ? AND status = 'pending' AND expires_at IS NOT NULL AND expires_at < NOW()`,
    [tenantId]
  );
  return { expired: rows?.affectedRows || 0 };
}

module.exports = {
  INVITE_ROLES,
  DEFAULT_EXPIRY_HOURS,
  listInvites,
  getInvite,
  getInviteByToken,
  createInvite,
  revokeInvite,
  acceptInvite,
  expireStaleInvites,
  // pure helpers
  normalizeScopes,
  normalizePermissionCodes,
  isInviteUsable,
  shapeInvite,
};
