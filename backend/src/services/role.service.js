/**
 * RBAC v2 — roles.
 *
 * A role is a named bundle of permissions. Every tenant gets the seven system
 * roles below seeded with sensible permission sets; owners may then create
 * custom roles, attach permissions to them and assign them to staff members.
 *
 * All queries are tenant scoped: `roles.tenant_id` is always part of the
 * WHERE clause and every join re-checks the tenant.
 */

const { AppError } = require("../utils/errors");
const { SCOPES } = require("../config/user.config");
const {
  PERMISSION_CATALOGUE,
  ensurePermissionsSeeded,
  resolvePermissionRows,
  assertKnownPermissions,
  invalidatePermissionCache,
  clearPermissionCache,
} = require("./permission.service");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/* -------------------------------------------------------------------------- */
/* Default system roles                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The seven system roles every tenant receives.
 * `permissionSelectors` may use `*` (everything) or `module.*`.
 */
const DEFAULT_ROLES = [
  {
    slug: "owner",
    name: "Owner",
    level: 100,
    description: "Full access to every module and every outlet",
    legacyScopes: Object.values(SCOPES),
    permissionSelectors: ["*"],
  },
  {
    slug: "manager",
    name: "Manager",
    level: 80,
    description: "Runs day-to-day operations across every outlet",
    legacyScopes: [
      SCOPES.DASHBOARD,
      SCOPES.POS,
      SCOPES.ORDERS,
      SCOPES.ORDER_STATUS,
      SCOPES.CUSTOMER_DISPLAY,
      SCOPES.KITCHEN_DISPLAY,
      SCOPES.ORDER_STATUS_DISPLAY,
      SCOPES.KITCHEN,
      SCOPES.RESERVATIONS,
      SCOPES.VIEW_RESERVATIONS,
      SCOPES.MANAGE_RESERVATIONS,
      SCOPES.CUSTOMERS,
      SCOPES.VIEW_CUSTOMERS,
      SCOPES.MANAGE_CUSTOMERS,
      SCOPES.INVOICES,
      SCOPES.INVENTORY,
      SCOPES.VIEW_INVENTORY,
      SCOPES.MANAGE_INVENTORY,
      SCOPES.REPORTS,
      SCOPES.FEEDBACK,
      SCOPES.SETTINGS,
    ],
    permissionSelectors: [
      "pos.*",
      "orders.*",
      "kitchen.*",
      "inventory.*",
      "reports.*",
      "customers.*",
      "billing.view",
      "billing.discounts.manage",
      "billing.day_close.execute",
      "staff.view",
      "staff.create",
      "staff.update",
      "staff.invite",
      "staff.roles.manage",
      "staff.shifts.manage",
      "staff.attendance.view",
      "finance.view",
      "finance.payments.view",
      "finance.cash_session.view",
      "settings.view",
      "settings.general",
      "settings.store",
      "settings.outlets",
      "settings.taxes",
      "settings.payment_types",
      "settings.printing",
    ],
  },
  {
    slug: "cashier",
    name: "Cashier",
    level: 40,
    description: "Takes payments, prints receipts and manages the till",
    legacyScopes: [
      SCOPES.POS,
      SCOPES.ORDERS,
      SCOPES.INVOICES,
      SCOPES.ORDER_STATUS,
      SCOPES.CUSTOMER_DISPLAY,
      SCOPES.ORDER_STATUS_DISPLAY,
      SCOPES.VIEW_CUSTOMERS,
    ],
    permissionSelectors: [
      "pos.access",
      "pos.order.create",
      "pos.discount.apply",
      "pos.table.manage",
      "pos.held_orders.manage",
      "pos.cash_session.manage",
      "orders.view",
      "orders.create",
      "orders.update",
      "orders.reprint",
      "orders.hold",
      "orders.split_bill",
      "customers.view",
      "customers.create",
      "finance.payments.view",
    ],
  },
  {
    slug: "waiter",
    name: "Waiter",
    level: 30,
    description: "Takes orders, serves tables and manages reservations",
    legacyScopes: [
      SCOPES.POS,
      SCOPES.ORDERS,
      SCOPES.ORDER_STATUS,
      SCOPES.VIEW_CUSTOMERS,
      SCOPES.VIEW_RESERVATIONS,
    ],
    permissionSelectors: [
      "pos.access",
      "pos.order.create",
      "pos.table.manage",
      "orders.view",
      "orders.create",
      "orders.update",
      "orders.hold",
      "orders.transfer",
      "customers.view",
      "customers.create",
      "kitchen.kot.view",
    ],
  },
  {
    slug: "chef",
    name: "Chef / Kitchen",
    level: 30,
    description: "Runs the kitchen, manages tickets and station routing",
    legacyScopes: [SCOPES.KITCHEN, SCOPES.KITCHEN_DISPLAY, SCOPES.ORDERS],
    permissionSelectors: ["kitchen.*", "orders.view", "inventory.view"],
  },
  {
    slug: "accountant",
    name: "Accountant",
    level: 50,
    description: "Handles payments, day close, expenses and finance reports",
    legacyScopes: [
      SCOPES.INVOICES,
      SCOPES.REPORTS,
      SCOPES.DASHBOARD,
    ],
    permissionSelectors: [
      "finance.*",
      "accounting.*",
      "reports.*",
      "orders.view",
      "orders.view_all",
      "inventory.view",
      "customers.view",
    ],
  },
  {
    slug: "store_manager",
    name: "Store Manager",
    level: 60,
    description: "Manages one outlet: stock, staff rota, customers and tables",
    legacyScopes: [
      SCOPES.POS,
      SCOPES.ORDERS,
      SCOPES.ORDER_STATUS,
      SCOPES.KITCHEN,
      SCOPES.INVENTORY,
      SCOPES.VIEW_INVENTORY,
      SCOPES.MANAGE_INVENTORY,
      SCOPES.REPORTS,
      SCOPES.VIEW_CUSTOMERS,
      SCOPES.RESERVATIONS,
      SCOPES.MANAGE_RESERVATIONS,
    ],
    permissionSelectors: [
      "pos.*",
      "orders.*",
      "kitchen.view",
      "kitchen.kot.view",
      "inventory.view",
      "inventory.items.manage",
      "inventory.stock.adjust",
      "reports.sales",
      "reports.inventory",
      "staff.view",
      "staff.shifts.manage",
      "staff.attendance.view",
      "customers.view",
      "customers.create",
      "customers.update",
      "settings.store",
    ],
  },
];

/** Roles already seeded per tenant in this process. */
const seededTenants = new Set();

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Expand a role's permission selectors into concrete permission codes.
 * @param {string[]} selectors
 * @returns {string[]}
 */
function expandPermissionSelectors(selectors) {
  const out = new Set();
  for (const selector of selectors || []) {
    if (!selector) continue;
    if (selector === "*") {
      PERMISSION_CATALOGUE.forEach((p) => out.add(p.code));
      continue;
    }
    if (selector.endsWith(".*")) {
      const module = selector.slice(0, -2);
      PERMISSION_CATALOGUE.filter((p) => p.module === module).forEach((p) => out.add(p.code));
      continue;
    }
    out.add(selector);
  }
  return Array.from(out).sort();
}

/**
 * Slug rules for custom roles.
 * @param {string} slug
 */
function isValidRoleSlug(slug) {
  return typeof slug === "string" && /^[a-z0-9][a-z0-9_-]{1,63}$/.test(slug);
}

/**
 * Turn a name into a slug.
 * @param {string} name
 */
function slugify(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/**
 * Union of two legacy scope lists, keeping the original order.
 * @param {string|string[]|null} existing
 * @param {string[]} additions
 * @returns {string}
 */
function mergeLegacyScopes(existing, additions) {
  const set = new Set();
  const push = (value) => {
    if (!value) return;
    String(value)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => set.add(s));
  };
  push(existing);
  push(Array.isArray(additions) ? additions.join(",") : additions);
  return Array.from(set).join(",");
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the roles of a tenant.
 * @param {number} tenantId
 */
async function listRoles(tenantId) {
  const { query } = db();
  const roles = await query(
    `SELECT id, name, slug, description, level, is_system, is_active, created_at, updated_at
       FROM roles
      WHERE tenant_id = ?
      ORDER BY level DESC, name ASC`,
    [tenantId]
  );
  if (!roles.length) return [];

  const permissions = await query(
    `SELECT rp.role_id, p.code
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
       JOIN roles r ON r.id = rp.role_id AND r.tenant_id = ?
      WHERE r.tenant_id = ?
      ORDER BY p.code ASC`,
    [tenantId, tenantId]
  );

  const byRole = new Map();
  for (const row of permissions) {
    if (!byRole.has(row.role_id)) byRole.set(row.role_id, []);
    byRole.get(row.role_id).push(row.code);
  }

  return roles.map((role) => ({
    ...role,
    permission_codes: byRole.get(role.id) || [],
    permission_count: (byRole.get(role.id) || []).length,
  }));
}

/**
 * Fetch one role of a tenant with its permission codes.
 * @param {number} tenantId
 * @param {number} roleId
 */
async function getRole(tenantId, roleId) {
  const { query, queryOne } = db();
  const role = await queryOne(
    `SELECT id, name, slug, description, level, is_system, is_active, created_at, updated_at
       FROM roles
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [roleId, tenantId]
  );
  if (!role) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");

  const permissions = await query(
    `SELECT p.id, p.code, p.module
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = ?
      ORDER BY p.module ASC, p.code ASC`,
    [roleId]
  );

  return { ...role, permission_codes: permissions.map((p) => p.code), permissions };
}

/**
 * List the roles held by a user.
 * @param {number} tenantId
 * @param {string} username
 */
async function listUserRoles(tenantId, username) {
  const { query } = db();
  return query(
    `SELECT r.id, r.name, r.slug, r.description, r.level, r.is_system, r.is_active, ur.created_at AS assigned_at
       FROM user_roles ur
       JOIN users u ON u.username = ur.username AND u.tenant_id = ur.tenant_id
       JOIN roles r ON r.id = ur.role_id AND r.tenant_id = u.tenant_id
      WHERE ur.username = ? AND ur.tenant_id = ?
      ORDER BY r.level DESC, r.name ASC`,
    [username, tenantId]
  );
}

/**
 * List the staff members of a tenant (used by the role assignment screen).
 * @param {number} tenantId
 */
async function listTenantUsers(tenantId) {
  const { query } = db();
  return query(
    `SELECT username, name, email, phone, role, designation, scope
       FROM users
      WHERE tenant_id = ?
      ORDER BY name ASC`,
    [tenantId]
  );
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Create a custom role.
 * @param {number} tenantId
 * @param {{name: string, slug?: string, description?: string, level?: number, permissionCodes?: string[]}} payload
 */
async function createRole(tenantId, payload = {}) {
  const { withTransaction } = db();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("ROLE_NAME_REQUIRED", "Role name is required");

  const slug = payload.slug ? slugify(payload.slug) : slugify(name);
  if (!isValidRoleSlug(slug)) {
    throw AppError.badRequest("ROLE_SLUG_INVALID", "Role slug must be 2-64 lowercase characters");
  }

  const permissionCodes = Array.from(new Set(payload.permissionCodes || [])).filter(Boolean);
  assertKnownPermissions(permissionCodes);
  const permissionRows = await resolvePermissionRows(permissionCodes);

  const roleId = await withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM roles WHERE tenant_id = ? AND slug = ? LIMIT 1`,
      [tenantId, slug]
    );
    if (existing[0]) {
      throw AppError.conflict("ROLE_EXISTS", "A role with this slug already exists");
    }

    const [result] = await conn.query(
      `INSERT INTO roles (tenant_id, name, slug, description, level, is_system, is_active)
            VALUES (?, ?, ?, ?, ?, 0, 1)`,
      [
        tenantId,
        name,
        slug,
        payload.description ? String(payload.description).trim() : null,
        Number.isFinite(Number(payload.level)) ? Number(payload.level) : 10,
      ]
    );

    const newRoleId = result.insertId;
    for (const permission of permissionRows) {
      await conn.query(
        `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
        [newRoleId, permission.id]
      );
    }
    return newRoleId;
  });

  return getRole(tenantId, roleId);
}

/**
 * Update the editable fields of a role.
 * @param {number} tenantId
 * @param {number} roleId
 * @param {object} payload
 */
async function updateRole(tenantId, roleId, payload = {}) {
  const { query } = db();
  const existing = await query(
    `SELECT id, name, slug, is_system FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [roleId, tenantId]
  );
  if (!existing[0]) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");

  const updates = [];
  const params = [];
  if (payload.name !== undefined) {
    const name = String(payload.name).trim();
    if (!name) throw AppError.badRequest("ROLE_NAME_REQUIRED", "Role name is required");
    updates.push("name = ?");
    params.push(name);
  }
  if (payload.description !== undefined) {
    updates.push("description = ?");
    params.push(payload.description ? String(payload.description).trim() : null);
  }
  if (payload.level !== undefined && Number.isFinite(Number(payload.level))) {
    updates.push("level = ?");
    params.push(Number(payload.level));
  }
  if (payload.isActive !== undefined) {
    if (existing[0].is_system) {
      throw AppError.badRequest("SYSTEM_ROLE_IMMUTABLE", "System roles cannot be deactivated");
    }
    updates.push("is_active = ?");
    params.push(payload.isActive ? 1 : 0);
  }
  if (payload.slug !== undefined && !existing[0].is_system) {
    const slug = slugify(payload.slug);
    if (!isValidRoleSlug(slug)) {
      throw AppError.badRequest("ROLE_SLUG_INVALID", "Role slug must be 2-64 lowercase characters");
    }
    updates.push("slug = ?");
    params.push(slug);
  }

  if (updates.length) {
    params.push(roleId, tenantId);
    await query(`UPDATE roles SET ${updates.join(", ")} WHERE id = ? AND tenant_id = ?`, params);
  }

  return getRole(tenantId, roleId);
}

/**
 * Delete a custom role. System roles are protected.
 * @param {number} tenantId
 * @param {number} roleId
 */
async function deleteRole(tenantId, roleId) {
  const { query } = db();
  const existing = await query(
    `SELECT id, is_system FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [roleId, tenantId]
  );
  if (!existing[0]) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");
  if (existing[0].is_system) {
    throw AppError.badRequest("SYSTEM_ROLE_IMMUTABLE", "System roles cannot be deleted");
  }

  await query(`DELETE FROM roles WHERE id = ? AND tenant_id = ?`, [roleId, tenantId]);
  return { id: roleId };
}

/**
 * Replace the permission set of a role.
 * @param {number} tenantId
 * @param {number} roleId
 * @param {string[]} permissionCodes
 */
async function setRolePermissions(tenantId, roleId, permissionCodes) {
  const { withTransaction, queryOne } = db();

  const role = await queryOne(
    `SELECT id FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [roleId, tenantId]
  );
  if (!role) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");

  const codes = Array.from(new Set(permissionCodes || [])).filter(Boolean);
  assertKnownPermissions(codes);
  const permissionRows = await resolvePermissionRows(codes);

  await withTransaction(async (conn) => {
    await conn.query(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
    for (const permission of permissionRows) {
      await conn.query(
        `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
        [roleId, permission.id]
      );
    }
  });

  clearPermissionCache();
  return getRole(tenantId, roleId);
}

/**
 * Assign a role to a staff member.
 * @param {number} tenantId
 * @param {string} username
 * @param {number} roleId
 */
async function assignRoleToUser(tenantId, username, roleId) {
  const { withTransaction, queryOne } = db();

  const user = await queryOne(
    `SELECT username, scope FROM users WHERE username = ? AND tenant_id = ? LIMIT 1`,
    [username, tenantId]
  );
  if (!user) throw AppError.notFound("USER_NOT_FOUND", "User not found");

  const role = await queryOne(
    `SELECT id, slug, name FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [roleId, tenantId]
  );
  if (!role) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");

  const legacyScopes = legacyScopesForRole(tenantId, role.slug);

  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO user_roles (username, role_id, tenant_id)
            VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE tenant_id = VALUES(tenant_id)`,
      [username, roleId, tenantId]
    );
    await conn.query(
      `UPDATE users SET scope = ? WHERE username = ? AND tenant_id = ?`,
      [mergeLegacyScopes(user.scope, legacyScopes), username, tenantId]
    );
  });

  invalidatePermissionCache(username, tenantId);
  return { username, role_id: roleId, role: role.name };
}

/**
 * Remove a role from a staff member.
 * @param {number} tenantId
 * @param {string} username
 * @param {number} roleId
 */
async function removeRoleFromUser(tenantId, username, roleId) {
  const { query, queryOne } = db();

  const user = await queryOne(
    `SELECT username FROM users WHERE username = ? AND tenant_id = ? LIMIT 1`,
    [username, tenantId]
  );
  if (!user) throw AppError.notFound("USER_NOT_FOUND", "User not found");

  await query(
    `DELETE FROM user_roles WHERE username = ? AND role_id = ? AND tenant_id = ?`,
    [username, roleId, tenantId]
  );

  invalidatePermissionCache(username, tenantId);
  return { username, role_id: roleId };
}

/**
 * Legacy (flat) scopes granted by a system role.
 * @param {number} tenantId
 * @param {string} slug
 * @returns {string[]}
 */
function legacyScopesForRole(tenantId, slug) {
  const defaultRole = DEFAULT_ROLES.find((r) => r.slug === slug);
  return defaultRole ? defaultRole.legacyScopes : [];
}

/* -------------------------------------------------------------------------- */
/* Seeding                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Seed the seven system roles (and their permissions) for a tenant.
 * Idempotent — existing roles keep their id and get their permissions topped up.
 *
 * @param {number} tenantId
 * @returns {Promise<{created: string[], roles: number}>}
 */
async function seedDefaultRoles(tenantId) {
  const { withTransaction } = db();
  await ensurePermissionsSeeded();

  const created = [];

  await withTransaction(async (conn) => {
    for (const definition of DEFAULT_ROLES) {
      const [existing] = await conn.query(
        `SELECT id FROM roles WHERE tenant_id = ? AND slug = ? LIMIT 1`,
        [tenantId, definition.slug]
      );

      let roleId;
      if (existing[0]) {
        roleId = existing[0].id;
        await conn.query(
          `UPDATE roles
              SET name = ?, description = ?, level = ?, is_system = 1, is_active = 1
            WHERE id = ? AND tenant_id = ?`,
          [definition.name, definition.description, definition.level, roleId, tenantId]
        );
      } else {
        const [result] = await conn.query(
          `INSERT INTO roles (tenant_id, name, slug, description, level, is_system, is_active)
                VALUES (?, ?, ?, ?, ?, 1, 1)`,
          [
            tenantId,
            definition.name,
            definition.slug,
            definition.description,
            definition.level,
          ]
        );
        roleId = result.insertId;
        created.push(definition.slug);
      }

      const codes = expandPermissionSelectors(definition.permissionSelectors);
      const permissionRows = await resolvePermissionRows(codes);
      await conn.query(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
      for (const permission of permissionRows) {
        await conn.query(
          `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
          [roleId, permission.id]
        );
      }
    }
  });

  seededTenants.add(String(tenantId));
  return { created, roles: DEFAULT_ROLES.length };
}

/**
 * Make sure the tenant has its system roles. Runs at most once per tenant
 * per process.
 * @param {number} tenantId
 */
async function ensureTenantRoles(tenantId) {
  if (seededTenants.has(String(tenantId))) return null;
  return seedDefaultRoles(tenantId);
}

module.exports = {
  DEFAULT_ROLES,
  listRoles,
  getRole,
  listUserRoles,
  listTenantUsers,
  createRole,
  updateRole,
  deleteRole,
  setRolePermissions,
  assignRoleToUser,
  removeRoleFromUser,
  seedDefaultRoles,
  ensureTenantRoles,
  // pure helpers
  expandPermissionSelectors,
  isValidRoleSlug,
  slugify,
  mergeLegacyScopes,
  legacyScopesForRole,
};
