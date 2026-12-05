  /**
 * RBAC v2 — permission catalogue and effective-permission resolution.
 *
 * The legacy platform stores a flat CSV of module scopes on `users.scope`.
 * RBAC v2 adds a real permission catalogue:
 *
 *   permissions         — global catalogue of permission codes
 *   role_permissions    — which permissions a role grants
 *   user_roles          — which roles a user holds
 *   user_permissions    — extra permissions granted directly to a user
 *
 * The effective permission set of a user is the UNION of the permissions
 * granted by their roles and the permissions granted directly to them.
 *
 * The pool is required lazily so this module can be imported (and unit tested)
 * in a process without a configured DATABASE_URL.
 */

const { AppError } = require("../utils/errors");
const {
  PERMISSIONS,
  PERMISSION_CATALOGUE,
  PERMISSION_CODE_SET,
  PERMISSION_MODULES,
} = require("../config/permissions.config");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/**
 * Default cache lifetime for a resolved permission set.
 *
 * Kept at 0 so authorization decisions never act on stale privileges: a
 * demoted or role-revoked user loses access on the very next check instead of
 * retaining it for a TTL window. Callers that deliberately want caching (e.g.
 * unit tests) can pass an explicit `ttlMs` to `createPermissionResolver`.
 */
const DEFAULT_PERMISSION_CACHE_TTL_MS = 0;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Union of two permission lists. De-duplicated and sorted so the result is
 * stable and comparable.
 *
 * @param {string[]} rolePermissions
 * @param {string[]} userPermissions
 * @returns {string[]}
 */
function mergePermissionSets(rolePermissions, userPermissions) {
  const merged = new Set();
  for (const list of [rolePermissions, userPermissions]) {
    if (!Array.isArray(list)) continue;
    for (const code of list) {
      if (typeof code !== "string") continue;
      const trimmed = code.trim();
      if (trimmed) merged.add(trimmed);
    }
  }
  return Array.from(merged).sort();
}

/**
 * Does the list contain the permission (or a module-wide grant)?
 *
 * Fails closed: a root/unknown wildcard ("*") never grants access. Module
 * wildcards ("orders.*") are honoured only for modules defined in the
 * catalogue, so an arbitrary or legacy prefix cannot widen access.
 *
 * @param {string[]} permissions
 * @param {string} code
 */
function hasPermission(permissions, code) {
  if (!Array.isArray(permissions) || !code) return false;
  if (permissions.includes(code)) return true;
  // A module-wide grant ("orders.*") covers every permission of that module,
  // but only for known catalogue modules. Root/legacy wildcards never grant.
  const module = String(code).split(".")[0];
  if (!PERMISSION_MODULES.includes(module)) return false;
  return permissions.includes(`${module}.*`);
}

/**
 * Map an authorization requirement (permission code or legacy scope)
 * to its corresponding high-level tenant plan entitlement module.
 *
 * @param {string} reqItem
 * @returns {string} Plan feature identifier (e.g. 'POS', 'INVENTORY', etc.)
 */
/** Canonical plan entitlement names used by `plans.features` and JWT checks. */
const KNOWN_PLAN_FEATURES = new Set([
  "DASHBOARD", "POS", "ORDERS", "KITCHEN", "RESERVATIONS", "CUSTOMERS",
  "INVOICES", "MEMBERSHIP", "INVENTORY", "SETTINGS", "REPORTS", "FEEDBACK"
]);

function mapRequirementToPlanFeature(reqItem) {
  if (!reqItem) return "";
  const str = String(reqItem).trim();
  const upper = str.toUpperCase();

  if (KNOWN_PLAN_FEATURES.has(upper)) return upper;

  const moduleName = str.includes(".") ? str.split(".")[0].toLowerCase() : str.toLowerCase();
  switch (moduleName) {
    case "pos":
      return "POS";
    case "orders":
    case "order_status":
    case "order_status_display":
      return "ORDERS";
    case "kitchen":
    case "kitchen_display":
      return "KITCHEN";
    case "inventory":
    case "view_inventory":
    case "manage_inventory":
      return "INVENTORY";
    case "reports":
      return "REPORTS";
    case "settings":
    case "staff":
    case "gateways":
      return "SETTINGS";
    case "customers":
    case "view_customers":
    case "manage_customers":
    case "membership":
      return "CUSTOMERS";
    case "finance":
    case "accounting":
    case "billing":
      return "INVOICES";
    case "reservations":
    case "view_reservations":
    case "manage_reservations":
      return "RESERVATIONS";
    case "feedback":
      return "FEEDBACK";
    case "dashboard":
    case "notifications":
      return "DASHBOARD";
    default:
      return upper;
  }
}

/**
 * Determine whether a staff user's effective permissions satisfy the authorization requirements.
 *
 * Evaluates strictly against database-resolved permissions:
 * 1. Exact permission code ('pos.order.create'), or a module wildcard
 *    ('pos.*') scoped to a known catalogue module.
 * Root/unknown wildcards ('*', 'unknown.*') never grant access (fail closed).
 *
 * Explicit AND / OR semantics:
 * - By default (mode === "ANY" or omitted), at least one requirement must be satisfied.
 * - When mode === "ALL", every requirement in the array must be satisfied.
 *
 * NO DOMAIN PREFIX FALLBACKS. NO STARTWITH SHIMS. ZERO COARSE TRANSLATION.
 *
 * @param {string[]} userPermissions - Effective permissions loaded from DB
 * @param {string|string[]} requirements - Canonical permission code(s) required
 * @param {{ mode?: "ANY" | "ALL" }} [options] - Evaluation mode (default "ANY")
 * @returns {boolean}
 */
function isAllowedByPermissions(userPermissions, requirements, options = {}) {
  if (!Array.isArray(userPermissions) || userPermissions.length === 0) return false;

  const reqs = Array.isArray(requirements) ? requirements : [requirements];
  if (reqs.length === 0) return false;

  const mode = String(options?.mode || "ANY").toUpperCase();

  if (mode === "ALL") {
    return reqs.every((req) => {
      if (!req) return false;
      return hasPermission(userPermissions, String(req).trim());
    });
  }

  // Default: ANY mode (at least one required permission must be held)
  return reqs.some((req) => {
    if (!req) return false;
    return hasPermission(userPermissions, String(req).trim());
  });
}

/**
 * Validate a list of permission codes against the catalogue.
 * @param {string[]} codes
 * @returns {string[]} unknown codes
 */
function findUnknownPermissions(codes) {
  if (!Array.isArray(codes)) return [];
  return codes.filter((code) => !PERMISSION_CODE_SET.has(code));
}

/* -------------------------------------------------------------------------- */
/* Resolver                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Build a permission resolver over two data loaders.
 *
 * @param {object} options
 * @param {(username: string, tenantId: number) => Promise<string[]>} options.loadRolePermissions
 * @param {(username: string, tenantId: number) => Promise<string[]>} options.loadUserPermissions
 * @param {number} [options.ttlMs]
 * @param {() => number} [options.now]
 */
function createPermissionResolver(options = {}) {
  const loadRolePermissions = options.loadRolePermissions || (async () => []);
  const loadUserPermissions = options.loadUserPermissions || (async () => []);
  const ttlMs = options.ttlMs ?? DEFAULT_PERMISSION_CACHE_TTL_MS;
  const now = options.now || (() => Date.now());

  /** @type {Map<string, {permissions: string[], expiresAt: number}>} */
  const cache = new Map();
  const cacheKeyOf = (username, tenantId) => `${tenantId}::${username}`;

  /**
   * Resolve the effective permissions of a user.
   * @param {string} username
   * @param {number|string} tenantId
   * @returns {Promise<string[]>}
   */
  async function getEffectivePermissions(username, tenantId) {
    if (!username || tenantId === null || tenantId === undefined) return [];

    const cacheKey = cacheKeyOf(username, tenantId);
    const cached = cache.get(cacheKey);
    const timestamp = now();
    if (cached && cached.expiresAt > timestamp) {
      return cached.permissions;
    }

    const [rolePermissions, userPermissions] = await Promise.all([
      loadRolePermissions(username, tenantId),
      loadUserPermissions(username, tenantId),
    ]);

    const permissions = mergePermissionSets(rolePermissions, userPermissions);
    // With a zero TTL there is nothing to reuse; avoid filling the cache with
    // entries that would be expired on the next read anyway.
    if (ttlMs > 0) {
      cache.set(cacheKey, { permissions, expiresAt: timestamp + ttlMs });
    }
    return permissions;
  }

  /**
   * @param {string} username
   * @param {number|string} tenantId
   * @param {string} code
   */
  async function userHasPermission(username, tenantId, code) {
    const permissions = await getEffectivePermissions(username, tenantId);
    return hasPermission(permissions, code);
  }

  /** Drop the cached entry of one user. */
  function invalidate(username, tenantId) {
    cache.delete(cacheKeyOf(username, tenantId));
  }

  /** Drop every cached entry. */
  function clear() {
    cache.clear();
  }

  return {
    getEffectivePermissions,
    userHasPermission,
    invalidate,
    clear,
    cache,
  };
}

/* -------------------------------------------------------------------------- */
/* Database loaders + default resolver                                         */
/* -------------------------------------------------------------------------- */

/**
 * Permissions granted through the user's roles.
 * @param {string} username
 * @param {number} tenantId
 * @returns {Promise<string[]>}
 */
async function loadRolePermissions(username, tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT DISTINCT p.code
       FROM users u
       JOIN user_roles ur
         ON ur.username = u.username AND ur.tenant_id = u.tenant_id
       JOIN roles r
         ON r.id = ur.role_id AND r.tenant_id = u.tenant_id AND r.is_active = 1
       JOIN role_permissions rp
         ON rp.role_id = r.id
       JOIN permissions p
         ON p.id = rp.permission_id AND p.is_active = 1
      WHERE u.username = ? AND u.tenant_id = ?`,
    [username, tenantId]
  );
  if (!rows || !rows.length) return [];
  if (rows[0] && rows[0].code !== undefined) {
    return rows.map((r) => r.code).filter(Boolean);
  }
  return [];
}

/**
 * Permissions granted directly to the user.
 * @param {string} username
 * @param {number} tenantId
 * @returns {Promise<string[]>}
 */
async function loadUserPermissions(username, tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT DISTINCT p.code
       FROM users u
       JOIN user_permissions up
         ON up.username = u.username AND up.tenant_id = u.tenant_id
       JOIN permissions p
         ON p.id = up.permission_id AND p.is_active = 1
      WHERE u.username = ? AND u.tenant_id = ?`,
    [username, tenantId]
  );
  if (!rows || !rows.length) return [];
  if (rows[0] && rows[0].code !== undefined) {
    return rows.map((r) => r.code).filter(Boolean);
  }
  return [];
}

const defaultResolver = createPermissionResolver({
  loadRolePermissions,
  loadUserPermissions,
});

/**
 * Effective permission set of a user (roles + direct grants).
 * @type {(username: string, tenantId: number|string) => Promise<string[]>}
 */
const getEffectivePermissions = defaultResolver.getEffectivePermissions;

/**
 * @type {(username: string, tenantId: number|string, code: string) => Promise<boolean>}
 */
const userHasPermission = defaultResolver.userHasPermission;

/** Invalidate the cached permission set of one user. */
function invalidatePermissionCache(username, tenantId) {
  defaultResolver.invalidate(username, tenantId);
}

/** Invalidate every cached permission set. */
function clearPermissionCache() {
  defaultResolver.clear();
}

/* -------------------------------------------------------------------------- */
/* Catalogue persistence                                                       */
/* -------------------------------------------------------------------------- */

let seeded = false;

/**
 * Insert the permission catalogue into `permissions`.
 * Idempotent — safe to call on every boot.
 * @returns {Promise<number>} number of codes in the catalogue
 */
async function seedDefaultPermissions() {
  const { withTransaction } = db();
  await withTransaction(async (conn) => {
    for (const permission of PERMISSION_CATALOGUE) {
      await conn.query(
        `INSERT INTO permissions (code, module, description, is_active)
              VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
              module = VALUES(module),
              description = VALUES(description),
              is_active = 1`,
        [permission.code, permission.module, permission.description]
      );
    }
  });
  // Catalogue activation state may have changed; never keep stale grants.
  clearPermissionCache();
  seeded = true;
  return PERMISSION_CATALOGUE.length;
}

/**
 * Seed the catalogue once per process.
 * @returns {Promise<void>}
 */
async function ensurePermissionsSeeded() {
  if (seeded) return;
  await seedDefaultPermissions();
}

/**
 * List the catalogue, optionally filtered by module.
 * @param {{ module?: string }} [filters]
 */
async function listPermissions(filters = {}) {
  const { query } = db();
  const where = [];
  const params = [];
  if (filters.module) {
    where.push("module = ?");
    params.push(filters.module);
  }
  const sql = `SELECT id, code, module, description, is_active
                 FROM permissions
                ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
                ORDER BY module ASC, code ASC`;
  return query(sql, params);
}

/**
 * Map permission codes to their catalogue rows.
 * @param {string[]} codes
 * @returns {Promise<{id: number, code: string, module: string}[]>}
 */
async function resolvePermissionRows(codes) {
  const unique = Array.from(new Set((codes || []).filter(Boolean)));
  if (!unique.length) return [];
  const { inClause, query } = db();
  const clause = inClause(unique);
  return query(
    `SELECT id, code, module FROM permissions WHERE code IN (${clause.sql})`,
    clause.params
  );
}

/**
 * Throw when a permission code is not part of the catalogue.
 * @param {string[]} codes
 */
function assertKnownPermissions(codes) {
  const unknown = findUnknownPermissions(codes);
  if (unknown.length) {
    throw AppError.unprocessable(
      "UNKNOWN_PERMISSION",
      `Unknown permission code(s): ${unknown.join(", ")}`
    );
  }
}

/**
 * Grant permissions directly to a user.
 * @param {number} tenantId
 * @param {string} username
 * @param {string[]} codes
 */
async function grantUserPermissions(tenantId, username, codes) {
  if (!tenantId) {
    throw AppError.forbidden("TENANT_REQUIRED", "Tenant context is required");
  }
  const cleanCodes = Array.from(new Set(codes || [])).filter(Boolean);
  if (cleanCodes.includes("*")) {
    throw AppError.forbidden("ROOT_WILDCARD_PROHIBITED", "Root wildcard '*' cannot be directly granted to users");
  }
  const { withTransaction } = db();
  assertKnownPermissions(cleanCodes);
  const rows = await resolvePermissionRows(cleanCodes);

  await withTransaction(async (conn) => {
    const [user] = await conn.query(
      `SELECT username FROM users WHERE username = ? AND tenant_id = ? LIMIT 1`,
      [username, tenantId]
    );
    if (!user[0]) {
      throw AppError.notFound("USER_NOT_FOUND", "User not found");
    }
    for (const row of rows) {
      // `user_permissions.scope` is nullable, so the unique key does not
      // prevent duplicates when the scope is NULL — check before inserting.
      const [existing] = await conn.query(
        `SELECT id FROM user_permissions
          WHERE username = ? AND permission_id = ? AND tenant_id = ?
            AND (scope IS NULL OR scope = '')
          LIMIT 1`,
        [username, row.id, tenantId]
      );
      if (existing[0]) continue;

      await conn.query(
        `INSERT INTO user_permissions (username, permission_id, tenant_id)
              VALUES (?, ?, ?)`,
        [username, row.id, tenantId]
      );
    }
  });

  invalidatePermissionCache(username, tenantId);
  return rows.map((r) => r.code);
}

/**
 * Revoke permissions granted directly to a user.
 * @param {number} tenantId
 * @param {string} username
 * @param {string[]} codes
 */
async function revokeUserPermissions(tenantId, username, codes) {
  const { withTransaction } = db();
  const rows = await resolvePermissionRows(codes);

  await withTransaction(async (conn) => {
    for (const row of rows) {
      await conn.query(
        `DELETE FROM user_permissions
          WHERE username = ? AND permission_id = ? AND tenant_id = ?`,
        [username, row.id, tenantId]
      );
    }
  });

  invalidatePermissionCache(username, tenantId);
  return rows.map((r) => r.code);
}

/**
 * List the permissions granted directly to a user.
 * @param {number} tenantId
 * @param {string} username
 */
async function listUserPermissions(tenantId, username) {
  const { query } = db();
  return query(
    `SELECT p.id, p.code, p.module, p.description
       FROM user_permissions up
       JOIN permissions p ON p.id = up.permission_id
      WHERE up.username = ? AND up.tenant_id = ?
      ORDER BY p.module ASC, p.code ASC`,
    [username, tenantId]
  );
}

module.exports = {
  PERMISSIONS,
  PERMISSION_CATALOGUE,
  PERMISSION_MODULES,
  PERMISSION_CODE_SET,
  PLAN_FEATURES: Array.from(KNOWN_PLAN_FEATURES),
  DEFAULT_PERMISSION_CACHE_TTL_MS,
  // catalogue persistence
  seedDefaultPermissions,
  ensurePermissionsSeeded,
  listPermissions,
  resolvePermissionRows,
  assertKnownPermissions,
  // direct user grants
  grantUserPermissions,
  revokeUserPermissions,
  listUserPermissions,
  // resolution
  getEffectivePermissions,
  userHasPermission,
  invalidatePermissionCache,
  clearPermissionCache,
  createPermissionResolver,
  mergePermissionSets,
  hasPermission,
  findUnknownPermissions,
  mapRequirementToPlanFeature,
  isAllowedByPermissions,
};
