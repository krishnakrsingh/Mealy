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
const {
  PERMISSIONS,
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
 * Explicit permission codes granted to the Owner system role.
 *
 * This is a deliberate snapshot of the catalogue, NOT a wildcard. Seeding
 * re-expands selectors on every boot, so a `"*"` selector would silently grant
 * every future catalogue code to every tenant's Owner. New catalogue codes must
 * be reviewed and added here explicitly before Owners receive them (fail-closed).
 */
const OWNER_PERMISSION_CODES = Object.freeze([
  // POS
  PERMISSIONS.POS_ACCESS,
  PERMISSIONS.POS_ORDER_CREATE,
  PERMISSIONS.POS_ORDER_CANCEL,
  PERMISSIONS.POS_DISCOUNT_APPLY,
  PERMISSIONS.POS_DISCOUNT_OVERRIDE,
  PERMISSIONS.POS_COMPLIMENTARY,
  PERMISSIONS.POS_TABLE_MANAGE,
  PERMISSIONS.POS_HELD_ORDERS_MANAGE,
  PERMISSIONS.POS_SHIFT_CLOSE,
  PERMISSIONS.POS_CASH_SESSION_MANAGE,
  // Orders
  PERMISSIONS.ORDERS_VIEW,
  PERMISSIONS.ORDERS_VIEW_ALL,
  PERMISSIONS.ORDERS_CREATE,
  PERMISSIONS.ORDERS_UPDATE,
  PERMISSIONS.ORDERS_CANCEL,
  PERMISSIONS.ORDERS_VOID,
  PERMISSIONS.ORDERS_REFUND,
  PERMISSIONS.ORDERS_REPRINT,
  PERMISSIONS.ORDERS_HOLD,
  PERMISSIONS.ORDERS_TRANSFER,
  PERMISSIONS.ORDERS_SPLIT_BILL,
  PERMISSIONS.ORDERS_TIPS_MANAGE,
  // Kitchen
  PERMISSIONS.KITCHEN_VIEW,
  PERMISSIONS.KITCHEN_KOT_VIEW,
  PERMISSIONS.KITCHEN_KOT_CREATE,
  PERMISSIONS.KITCHEN_KOT_UPDATE,
  PERMISSIONS.KITCHEN_KOT_RECALL,
  PERMISSIONS.KITCHEN_STATIONS_MANAGE,
  PERMISSIONS.KITCHEN_DISPLAY_MANAGE,
  PERMISSIONS.KITCHEN_PRINT_MANAGE,
  // Inventory
  PERMISSIONS.INVENTORY_VIEW,
  PERMISSIONS.INVENTORY_ITEMS_MANAGE,
  PERMISSIONS.INVENTORY_STOCK_ADJUST,
  PERMISSIONS.INVENTORY_PURCHASE_MANAGE,
  PERMISSIONS.INVENTORY_RECEIPTS_MANAGE,
  PERMISSIONS.INVENTORY_TRANSFERS_MANAGE,
  PERMISSIONS.INVENTORY_SUPPLIERS_MANAGE,
  PERMISSIONS.INVENTORY_WASTAGE_RECORD,
  PERMISSIONS.INVENTORY_RECIPES_MANAGE,
  // Reports
  PERMISSIONS.REPORTS_VIEW,
  PERMISSIONS.REPORTS_SALES,
  PERMISSIONS.REPORTS_KITCHEN,
  PERMISSIONS.REPORTS_INVENTORY,
  PERMISSIONS.REPORTS_STAFF,
  PERMISSIONS.REPORTS_FINANCE,
  PERMISSIONS.REPORTS_EXPORT,
  PERMISSIONS.REPORTS_SCHEDULE,
  // Settings
  PERMISSIONS.SETTINGS_VIEW,
  PERMISSIONS.SETTINGS_GENERAL,
  PERMISSIONS.SETTINGS_STORE,
  PERMISSIONS.SETTINGS_OUTLETS,
  PERMISSIONS.SETTINGS_TAXES,
  PERMISSIONS.SETTINGS_PAYMENT_TYPES,
  PERMISSIONS.SETTINGS_PRINTING,
  PERMISSIONS.SETTINGS_FEATURE_FLAGS,
  PERMISSIONS.SETTINGS_ROLES,
  PERMISSIONS.SETTINGS_AUDIT,
  // Staff & Workforce
  PERMISSIONS.STAFF_VIEW,
  PERMISSIONS.STAFF_CREATE,
  PERMISSIONS.STAFF_UPDATE,
  PERMISSIONS.STAFF_DELETE,
  PERMISSIONS.STAFF_INVITE,
  PERMISSIONS.STAFF_ROLES_MANAGE,
  PERMISSIONS.STAFF_PERMISSIONS_MANAGE,
  PERMISSIONS.STAFF_ATTENDANCE_VIEW,
  PERMISSIONS.STAFF_ATTENDANCE_MANAGE,
  PERMISSIONS.STAFF_SHIFTS_MANAGE,
  PERMISSIONS.STAFF_PAYROLL_VIEW,
  PERMISSIONS.STAFF_PAYROLL_MANAGE,
  // Finance
  PERMISSIONS.FINANCE_VIEW,
  PERMISSIONS.FINANCE_PAYMENTS_VIEW,
  PERMISSIONS.FINANCE_REFUNDS_APPROVE,
  PERMISSIONS.FINANCE_CASH_SESSION_VIEW,
  PERMISSIONS.FINANCE_CASH_SESSION_CLOSE,
  PERMISSIONS.FINANCE_EXPENSES_MANAGE,
  PERMISSIONS.FINANCE_REPORTS_VIEW,
  // Customers
  PERMISSIONS.CUSTOMERS_VIEW,
  PERMISSIONS.CUSTOMERS_CREATE,
  PERMISSIONS.CUSTOMERS_UPDATE,
  PERMISSIONS.CUSTOMERS_DELETE,
  PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE,
  // Accounting
  PERMISSIONS.ACCOUNTING_VIEW,
  PERMISSIONS.ACCOUNTING_MANAGE,
  PERMISSIONS.ACCOUNTING_JOURNALS_MANAGE,
  PERMISSIONS.ACCOUNTING_REPORTS_VIEW,
  PERMISSIONS.ACCOUNTING_AUDIT_VIEW,
  // Billing
  PERMISSIONS.BILLING_VIEW,
  PERMISSIONS.BILLING_DISCOUNTS_MANAGE,
  PERMISSIONS.BILLING_REFUNDS_MANAGE,
  PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE,
  PERMISSIONS.BILLING_INVOICES_MANAGE,
  // Gateways
  PERMISSIONS.GATEWAYS_VIEW,
  PERMISSIONS.GATEWAYS_MANAGE,
  PERMISSIONS.GATEWAYS_CREDENTIALS_ROTATE,
  PERMISSIONS.GATEWAYS_TEST,
  PERMISSIONS.GATEWAYS_LOGS_VIEW,
  // Reservations
  PERMISSIONS.RESERVATIONS_VIEW,
  PERMISSIONS.RESERVATIONS_MANAGE,
  PERMISSIONS.RESERVATIONS_CREATE,
  PERMISSIONS.RESERVATIONS_UPDATE,
  PERMISSIONS.RESERVATIONS_CANCEL,
  // Dashboard
  PERMISSIONS.DASHBOARD_VIEW,
  PERMISSIONS.DASHBOARD_METRICS_VIEW,
  PERMISSIONS.DASHBOARD_KPI_VIEW,
  PERMISSIONS.DASHBOARD_EXPORT,
  PERMISSIONS.DASHBOARD_ANALYTICS_VIEW,
  // Feedback
  PERMISSIONS.FEEDBACK_VIEW,
  PERMISSIONS.FEEDBACK_MANAGE,
  PERMISSIONS.FEEDBACK_RESPOND,
  PERMISSIONS.FEEDBACK_QUESTIONS_MANAGE,
  PERMISSIONS.FEEDBACK_EXPORT,
  // Notifications
  PERMISSIONS.NOTIFICATIONS_VIEW,
  PERMISSIONS.NOTIFICATIONS_MANAGE,
  PERMISSIONS.NOTIFICATIONS_BROADCAST,
  PERMISSIONS.NOTIFICATIONS_SETTINGS_MANAGE,
  PERMISSIONS.NOTIFICATIONS_DISMISS,
]);

/**
 * The seven system roles every tenant receives.
 * `permissionSelectors` may use `module.*` (other roles) or be an explicit
 * list of codes (Owner). No role persists a literal `"*"`.
 */
const DEFAULT_ROLES = [
  {
    slug: "owner",
    name: "Owner",
    level: 100,
    description: "Full access to every module and every outlet",
    legacyScopes: ["DASHBOARD", "POS", "ORDERS", "KITCHEN", "RESERVATIONS", "CUSTOMERS", "INVOICES", "INVENTORY", "SETTINGS", "REPORTS"],
    permissionSelectors: [...OWNER_PERMISSION_CODES],
  },
  {
    slug: "manager",
    name: "Manager",
    level: 80,
    description: "Runs day-to-day operations across every outlet",
    legacyScopes: ["DASHBOARD", "POS", "ORDERS", "KITCHEN", "RESERVATIONS", "CUSTOMERS", "INVOICES", "INVENTORY", "REPORTS"],
    permissionSelectors: [
      "pos.*",
      "orders.*",
      "kitchen.*",
      "inventory.*",
      "reports.*",
      "customers.*",
      "reservations.*",
      "feedback.*",
      "notifications.*",
      "dashboard.view",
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
      "staff.attendance.manage",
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
    legacyScopes: ["POS", "ORDERS", "INVOICES", "CUSTOMERS"],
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
      "dashboard.view",
      "notifications.view",
    ],
  },
  {
    slug: "waiter",
    name: "Waiter",
    level: 30,
    description: "Takes orders, serves tables and manages reservations",
    legacyScopes: ["POS", "ORDERS", "CUSTOMERS", "RESERVATIONS"],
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
      "reservations.view",
      "reservations.manage",
      "notifications.view",
    ],
  },
  {
    slug: "chef",
    name: "Chef / Kitchen",
    level: 30,
    description: "Runs the kitchen, manages tickets and station routing",
    legacyScopes: ["KITCHEN", "ORDERS", "INVENTORY"],
    permissionSelectors: ["kitchen.*", "orders.view", "inventory.view", "notifications.view"],
  },
  {
    slug: "accountant",
    name: "Accountant",
    level: 50,
    description: "Handles payments, day close, expenses and finance reports",
    legacyScopes: ["INVOICES", "REPORTS", "ORDERS", "INVENTORY"],
    permissionSelectors: [
      "finance.*",
      "accounting.*",
      "reports.*",
      "orders.view",
      "orders.view_all",
      "inventory.view",
      "customers.view",
      "dashboard.view",
      "staff.payroll.view",
      "staff.payroll.manage",
      "notifications.view",
    ],
  },
  {
    slug: "store_manager",
    name: "Store Manager",
    level: 60,
    description: "Manages one outlet: stock, staff rota, customers and tables",
    legacyScopes: ["INVENTORY", "POS", "ORDERS", "CUSTOMERS", "REPORTS"],
    permissionSelectors: [
      "inventory.*",
      "pos.access",
      "pos.order.create",
      "pos.table.manage",
      "orders.view",
      "orders.create",
      "kitchen.kot.view",
      "customers.view",
      "customers.create",
      "reports.inventory",
      "reports.sales",
      "staff.view",
      "staff.attendance.view",
      "staff.attendance.manage",
      "staff.shifts.manage",
      "reservations.view",
      "reservations.manage",
      "dashboard.view",
      "notifications.view",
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
  const list = [];
  const add = (v) => {
    if (!v) return;
    const items = Array.isArray(v) ? v : String(v).split(",");
    for (const item of items) {
      const trimmed = String(item).trim();
      if (trimmed && !list.includes(trimmed)) list.push(trimmed);
    }
  };
  add(existing);
  add(additions);
  return list.join(",");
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
    `SELECT username, name, email, phone, role, designation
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
  if (!tenantId) {
    throw AppError.forbidden("TENANT_REQUIRED", "Tenant context is required; cannot create global roles");
  }
  const { withTransaction } = db();
  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("ROLE_NAME_REQUIRED", "Role name is required");

  const slug = payload.slug ? slugify(payload.slug) : slugify(name);
  if (!isValidRoleSlug(slug)) {
    throw AppError.badRequest("ROLE_SLUG_INVALID", "Role slug must be 2-64 lowercase characters");
  }

  const permissionCodes = Array.from(new Set(payload.permissionCodes || [])).filter(Boolean);
  if (permissionCodes.includes("*")) {
    throw AppError.forbidden("ROOT_WILDCARD_PROHIBITED", "Root wildcard '*' cannot be assigned to tenant roles");
  }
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
  if (!tenantId) {
    throw AppError.forbidden("TENANT_REQUIRED", "Tenant context is required");
  }
  const { withTransaction, queryOne } = db();

  const role = await queryOne(
    `SELECT id, is_system FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [roleId, tenantId]
  );
  if (!role) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");
  if (role.is_system) {
    throw AppError.forbidden("SYSTEM_ROLE_IMMUTABLE", "Global system role definitions cannot be modified by tenants");
  }

  const codes = Array.from(new Set(permissionCodes || [])).filter(Boolean);
  if (codes.includes("*")) {
    throw AppError.forbidden("ROOT_WILDCARD_PROHIBITED", "Root wildcard '*' cannot be assigned to tenant roles");
  }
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

/* -------------------------------------------------------------------------- */
/* Role-assignment authorization                                               */
/* -------------------------------------------------------------------------- */

/**
 * Slugs that denote platform / tenant-owner level authority. Kept alongside
 * `is_system` so a mis-flagged row cannot be used to escalate privileges.
 */
const PRIVILEGED_ROLE_SLUGS = Object.freeze(
  new Set(["owner", "admin", "platform", "superadmin", "super_admin"])
);

/** Level of the Owner role — the highest level a tenant role can carry. */
const OWNER_LEVEL = 100;

/**
 * Highest role level that may be granted when no caller context is supplied.
 * Uncontexted/internal callers may only grant low-level, non-system roles
 * (default custom roles are level 10, cashier is level 40). This is the
 * fail-closed ceiling for callers that cannot be verified.
 */
const MAX_UNCONTEXTED_ROLE_LEVEL = 40;

/**
 * Fail-closed authorization for relational role assignment. This lives in the
 * service so every caller is protected, not just the HTTP controllers.
 *
 * Callers MUST derive `isOwner` / `callerLevel` from verified authentication
 * context — never from request/user input. When `callerUsername` is supplied
 * without an explicit level/owner flag, the caller's effective roles are read
 * from this tenant and used instead.
 *
 * Rules:
 *   - Owner-level principals are trusted to grant any role (they already hold
 *     every privilege, and level 100 cannot be strictly exceeded).
 *   - Privileged / system roles (is_system = 1, owner/admin/platform slug or
 *     level 100) are rejected unless the caller is explicitly Owner-level.
 *   - Other roles require the caller's level to strictly exceed the target's.
 *   - With no caller context, privileged/above-ceiling roles are rejected.
 *
 * @param {number} tenantId
 * @param {{id: number, slug: string, level: number, is_system: number}} role
 * @param {{callerUsername?: string, callerLevel?: number, isOwner?: boolean}} [options]
 */
async function assertRoleAssignmentAllowed(tenantId, role, options = {}) {
  const opts = options || {};
  const targetLevel = Number(role.level) || 0;
  const targetSlug = String(role.slug || "").toLowerCase();
  const targetIsPrivileged =
    Boolean(role.is_system) ||
    PRIVILEGED_ROLE_SLUGS.has(targetSlug) ||
    targetLevel >= OWNER_LEVEL;

  let callerIsOwner = opts.isOwner === true;

  let callerLevel = null;
  if (
    opts.callerLevel !== undefined &&
    opts.callerLevel !== null &&
    Number.isFinite(Number(opts.callerLevel))
  ) {
    callerLevel = Number(opts.callerLevel);
  }

  // Resolve the caller's real standing from the tenant when only a username is
  // provided (or when the explicit flag/level is missing). This avoids having
  // to trust a self-reported `isOwner` flag on its own.
  if (opts.callerUsername && (!callerIsOwner || callerLevel === null)) {
    const callerRoles = await listUserRoles(tenantId, opts.callerUsername);
    if (!callerIsOwner) {
      callerIsOwner = callerRoles.some(
        (r) =>
          String(r.slug || "").toLowerCase() === "owner" ||
          (Number(r.is_system) && Number(r.level) >= OWNER_LEVEL)
      );
    }
    if (callerLevel === null) {
      callerLevel = callerRoles.reduce(
        (max, r) => Math.max(max, Number(r.level) || 0),
        0
      );
    }
  }

  // Owners are the top-level principal and may grant any role. This mirrors
  // the controller-layer guard added by the parallel fix.
  if (callerIsOwner) return;

  // System / privileged roles can never be granted by a non-owner, regardless
  // of the caller's numeric level.
  if (targetIsPrivileged) {
    throw AppError.forbidden(
      "SYSTEM_ROLE_REQUIRES_OWNER",
      "This role may only be assigned by an Owner-level principal"
    );
  }

  // No verifiable caller context: allow only low-level, non-system roles and
  // reject everything else (fail closed).
  if (callerLevel === null) {
    if (targetLevel > MAX_UNCONTEXTED_ROLE_LEVEL) {
      throw AppError.forbidden(
        "ROLE_ASSIGNMENT_REQUIRES_CALLER_CONTEXT",
        "Caller context is required to assign this role"
      );
    }
    return;
  }

  // A caller may never grant a role at or above their own level.
  if (callerLevel <= targetLevel) {
    throw AppError.forbidden(
      "ROLE_LEVEL_VIOLATION",
      "Caller level must exceed the target role level"
    );
  }
}

/**
 * Assign a role to a staff member.
 *
 * Fail-closed RBAC: pass verified caller context via `options` (see
 * `assertRoleAssignmentAllowed`). Without it only low-level, non-system roles
 * can be assigned.
 *
 * @param {number} tenantId
 * @param {string} username
 * @param {number} roleId
 * @param {{callerUsername?: string, callerLevel?: number, isOwner?: boolean}} [options]
 */
async function assignRoleToUser(tenantId, username, roleId, options) {
  const { withTransaction, queryOne } = db();

  const user = await queryOne(
    `SELECT username FROM users WHERE username = ? AND tenant_id = ? LIMIT 1`,
    [username, tenantId]
  );
  if (!user) throw AppError.notFound("USER_NOT_FOUND", "User not found");

  const role = await queryOne(
    `SELECT id, slug, name, level, is_system FROM roles WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [roleId, tenantId]
  );
  if (!role) throw AppError.notFound("ROLE_NOT_FOUND", "Role not found");

  // Authorize before mutating so a rejected grant leaves no state behind.
  await assertRoleAssignmentAllowed(tenantId, role, options);

  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO user_roles (username, role_id, tenant_id)
            VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE tenant_id = VALUES(tenant_id)`,
      [username, roleId, tenantId]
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
function legacyScopesForRole() {
  return [];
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
