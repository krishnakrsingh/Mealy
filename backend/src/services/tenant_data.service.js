/**
 * Tenant data lifecycle: export, purge and archive.
 *
 * Three capabilities that decide what happens to the data of a tenant:
 *
 *   - **Export** — a complete JSON bundle of every tenant scoped table, in an
 *     order that never breaks a foreign key. The bundle is streamed, so a
 *     large tenant does not have to fit in memory at once.
 *   - **Purge** — a destructive, irreversible operation. It is a two phase
 *     process: a dry run reports exactly what would be deleted, and the
 *     execution only runs when the owner re-types the name of the tenant.
 *     Every step writes an audit row.
 *   - **Archive** — the non destructive alternative: the tenant is hidden from
 *     the active list but keeps its data.
 *
 * The table list below is the contract with the schema: `test/importexport/
 * tenant_data.test.js` parses the migrations and asserts that every table with
 * a `tenant_id` column is covered.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const { AppError } = require("../utils/errors");
const { query, withTransaction } = require("../db/pool");
const audit = require("./audit.service");
const fileManager = require("./file_manager.service");

/**
 * Every tenant scoped table, parents first.
 *
 * The order matters: the export writes the parents before the children, and
 * the purge deletes them in the reverse order, so a foreign key never points
 * at a row that is already gone.
 *
 * @type {Array<{table: string, label: string}>}
 */
const PRIORITY_TABLES = [
  { table: "tenant_settings", label: "Tenant settings" },
  { table: "tenant_feature_flags", label: "Feature flag overrides" },
  { table: "tenant_feature_audit", label: "Feature flag audit" },
  { table: "outlets", label: "Outlets" },
  { table: "store_details", label: "Store details" },
  { table: "print_settings", label: "Print settings" },
  { table: "invoice_sequences", label: "Invoice sequences" },
  { table: "token_sequences", label: "Token sequences" },
  { table: "subscription_history", label: "Subscription history" },

  { table: "roles", label: "Roles" },
  { table: "users", label: "User accounts" },
  { table: "user_roles", label: "User roles" },
  { table: "user_permissions", label: "User permissions" },
  { table: "staff_invites", label: "Staff invites" },
  { table: "idempotency_keys", label: "Idempotency keys" },
  { table: "refresh_tokens", label: "Refresh tokens" },

  { table: "categories", label: "Categories" },
  { table: "menu_items", label: "Menu items" },
  { table: "menu_item_variants", label: "Menu item variants" },
  { table: "menu_item_addons", label: "Menu item add-ons" },
  { table: "modifier_groups", label: "Modifier groups" },
  { table: "menu_item_modifier_groups", label: "Menu item modifier groups" },
  { table: "menus", label: "Menus" },
  { table: "menu_items_map", label: "Menu item map" },

  { table: "taxes", label: "Taxes" },
  { table: "tax_templates", label: "Tax templates" },
  { table: "tax_template_lines", label: "Tax template lines" },
  { table: "hsn_codes", label: "HSN codes" },
  { table: "fiscal_years", label: "Fiscal years" },
  { table: "bill_series", label: "Bill series" },
  { table: "number_policies", label: "Number policies" },
  { table: "number_sequences", label: "Number sequences" },

  { table: "payment_types", label: "Payment types" },
  { table: "payment_methods", label: "Payment methods" },
  { table: "payment_webhook_events", label: "Payment webhook events" },
  { table: "gateway_credentials", label: "Gateway credentials" },

  { table: "customers", label: "Customers" },
  { table: "customer_visits", label: "Customer visits" },
  { table: "feedbacks", label: "Feedback" },

  { table: "suppliers", label: "Suppliers" },
  { table: "locations", label: "Locations" },
  { table: "inventory_items", label: "Inventory items" },
  { table: "inventory_logs", label: "Inventory logs" },
  { table: "stock_batches", label: "Stock batches" },
  { table: "location_stock", label: "Location stock" },
  { table: "supplier_items", label: "Supplier items" },
  { table: "unit_conversions", label: "Unit conversions" },
  { table: "wastage_reasons", label: "Wastage reasons" },
  { table: "wastage_entries", label: "Wastage entries" },
  { table: "purchase_orders", label: "Purchase orders" },
  { table: "purchase_order_items", label: "Purchase order items" },
  { table: "purchase_receipts", label: "Purchase receipts" },
  { table: "purchase_receipt_items", label: "Purchase receipt items" },
  { table: "supplier_invoices", label: "Supplier invoices" },
  { table: "stock_transfers", label: "Stock transfers" },
  { table: "stock_transfer_items", label: "Stock transfer items" },
  { table: "po_number_counters", label: "PO number counters" },
  { table: "stock_count_sessions", label: "Stock count sessions" },
  { table: "stock_count_items", label: "Stock count items" },
  { table: "menu_item_recipes", label: "Recipes" },

  { table: "floors", label: "Floors" },
  { table: "floor_waiters", label: "Floor waiters" },
  { table: "store_tables", label: "Tables" },
  { table: "table_groups", label: "Table groups" },
  { table: "table_group_members", label: "Table group members" },
  { table: "reservations", label: "Reservations" },
  { table: "reservation_slots", label: "Reservation slots" },
  { table: "waitlist_entries", label: "Waitlist" },
  { table: "table_pin_attempts", label: "Table PIN attempts" },

  { table: "orders", label: "Orders" },
  { table: "order_items", label: "Order items" },
  { table: "order_events", label: "Order events" },
  { table: "order_discounts", label: "Order discounts" },
  { table: "discounts", label: "Discounts" },
  { table: "discount_targets", label: "Discount targets" },
  { table: "discount_conditions", label: "Discount conditions" },
  { table: "discount_reasons", label: "Discount reasons" },
  { table: "discount_approvals", label: "Discount approvals" },
  { table: "coupons", label: "Coupons" },
  { table: "coupon_redemptions", label: "Coupon redemptions" },

  { table: "invoices", label: "Invoices" },
  { table: "invoice_tips", label: "Invoice tips" },
  { table: "payments", label: "Payments" },
  { table: "payment_refunds", label: "Payment refunds" },
  { table: "split_groups", label: "Split groups" },
  { table: "split_group_allocations", label: "Split group allocations" },

  { table: "business_days", label: "Business days" },
  { table: "shifts", label: "Shifts" },
  { table: "cash_sessions", label: "Cash sessions" },
  { table: "cash_session_movements", label: "Cash session movements" },
  { table: "cash_session_balances", label: "Cash session balances" },

  { table: "departments", label: "Departments" },
  { table: "positions", label: "Positions" },
  { table: "cost_centers", label: "Cost centers" },
  { table: "employees", label: "Employees" },
  { table: "shift_templates", label: "Shift templates" },
  { table: "employee_shifts", label: "Employee shifts" },
  { table: "attendance_entries", label: "Attendance entries" },
  { table: "attendance_breaks", label: "Attendance breaks" },
  { table: "attendance_adjustments", label: "Attendance adjustments" },
  { table: "leave_types", label: "Leave types" },
  { table: "leave_requests", label: "Leave requests" },
  { table: "leave_balances", label: "Leave balances" },
  { table: "leave_ledger", label: "Leave ledger" },
  { table: "public_holidays", label: "Public holidays" },
  { table: "workforce_settings", label: "Workforce settings" },
  { table: "venue_clockin_secrets", label: "Venue clock-in secrets" },
  { table: "pay_profiles", label: "Pay profiles" },
  { table: "payroll_runs", label: "Payroll runs" },
  { table: "payroll_slips", label: "Payroll slips" },
  { table: "payroll_adjustments", label: "Payroll adjustments" },
  { table: "tip_distributions", label: "Tip distributions" },
  { table: "tip_distribution_entries", label: "Tip distribution entries" },

  { table: "loyalty_programs", label: "Loyalty programs" },
  { table: "loyalty_tiers", label: "Loyalty tiers" },
  { table: "loyalty_memberships", label: "Loyalty memberships" },
  { table: "loyalty_transactions", label: "Loyalty transactions" },
  { table: "gift_cards", label: "Gift cards" },
  { table: "gift_card_transactions", label: "Gift card transactions" },

  { table: "delivery_zones", label: "Delivery zones" },
  { table: "couriers", label: "Couriers" },
  { table: "delivery_orders", label: "Delivery orders" },
  { table: "delivery_tracking_events", label: "Delivery tracking events" },
  { table: "aggregator_integrations", label: "Aggregator integrations" },
  { table: "aggregator_webhook_events", label: "Aggregator webhook events" },

  { table: "kitchen_stations", label: "Kitchen stations" },
  { table: "dish_station_routes", label: "Dish station routes" },
  { table: "kot_batches", label: "KOT batches" },
  { table: "kot_batch_items", label: "KOT batch items" },
  { table: "kot_sequences", label: "KOT sequences" },
  { table: "print_jobs", label: "Print jobs" },
  { table: "print_templates", label: "Print templates" },
  { table: "kitchen_display_settings", label: "KDS settings" },
  { table: "printer_configs", label: "Printers" },
  { table: "print_agents", label: "Print agents" },

  { table: "notification_templates", label: "Notification templates" },
  { table: "notifications", label: "Notifications" },
  { table: "notification_preferences", label: "Notification preferences" },
  { table: "notification_logs", label: "Notification log" },
  { table: "notification_dedupe", label: "Notification dedupe" },
  { table: "notification_usage", label: "Notification usage" },
  { table: "campaigns", label: "Campaigns" },
  { table: "campaign_recipients", label: "Campaign recipients" },
  { table: "report_subscriptions", label: "Report subscriptions" },
  { table: "report_digest_runs", label: "Report digest runs" },
  { table: "integration_configs", label: "Integration configurations" },
  { table: "integration_runs", label: "Integration runs" },

  { table: "qr_orders", label: "QR orders" },
  { table: "qr_order_items", label: "QR order items" },
  { table: "guest_sessions", label: "Guest sessions" },
  { table: "self_order_checkouts", label: "Self order checkouts" },
  { table: "guest_menu_settings", label: "Guest menu settings" },
  { table: "held_orders", label: "Held orders" },

  { table: "files", label: "Files" },
  { table: "import_jobs", label: "Import jobs" },
  { table: "audit_logs", label: "Audit log" },
];

/**
 * Columns that must never leave the tenant in an export bundle.
 *
 * A bundle is a portable JSON file: it is emailed, stored on disks and passed
 * around, so a credential in it is a credential out in the open. These are
 * dropped (not merely blanked) so an accidental re-import cannot overwrite a
 * live secret with a placeholder value.
 */
const EXCLUDED_COLUMNS = {
  users: ["password"],
  gateway_credentials: ["credentials"],
  refresh_tokens: ["refresh_token"],
  gift_cards: ["card_number", "pin_hash"],
  venue_clockin_secrets: ["secret_encrypted", "secret_hash"],
  guest_sessions: ["session_token"],
  print_agents: ["token_hash"],
  aggregator_integrations: ["webhook_secret", "settings"],
};

/**
 * Fail-closed backstop: drop any column whose NAME looks like a credential,
 * including columns introduced by future migrations that are not in the
 * explicit list above. Anchored on word boundaries so ordinary columns such
 * as `sequence_no`, `author_id` or `status` are untouched.
 */
const SENSITIVE_COLUMN_RE =
  /(?:^|_)(?:password|passwd|pwd|secret|token|credentials?|api_?key|api_?secret|private_?key|encryption_?key|access_?key|card_?number|pin|auth)(?:_|$)/i;

/**
 * Is a column name one that must never be exported?
 * @param {string} column
 * @returns {boolean}
 */
function isSensitiveColumn(column) {
  return SENSITIVE_COLUMN_RE.test(String(column || ""));
}

/** A table name must be a plain SQL identifier. */
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Validate a table name before it reaches a statement.
 * @param {string} table
 * @returns {string}
 */
function tableName(table) {
  const value = String(table || "");
  if (!IDENTIFIER_RE.test(value)) {
    throw AppError.internal("INVALID_TABLE", `"${value}" is not a valid table name.`);
  }
  return value;
}

/**
 * The tables of the tenant, in the safe order.
 * @returns {Array<{table: string, label: string}>}
 */
function listTenantTables() {
  return TENANT_TABLES.map((entry) => ({ ...entry }));
}

/* -------------------------------------------------------------------------- */
/* Discovery                                                                    */
/* -------------------------------------------------------------------------- */

/** The directory that holds the migrations. */
const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");

/** The base schema of the platform. */
const BASE_SCHEMA = path.resolve(__dirname, "..", "..", "restropro_saas.sql");

/**
 * Read every tenant scoped table of the schema.
 *
 * The migrations are the contract: a table that carries a `tenant_id` column
 * belongs to a tenant, so it is exported and purged. Reading the schema
 * instead of hard-coding a list keeps the export complete when a new
 * migration adds a table.
 *
 * @returns {Map<string, {table: string, parents: string[]}>}
 */
function discoverSchemaTables() {
  const found = new Map();

  const files = [];
  try {
    for (const name of fs.readdirSync(MIGRATIONS_DIR)) {
      if (name.toLowerCase().endsWith(".sql")) files.push(path.join(MIGRATIONS_DIR, name));
    }
  } catch (error) {
    console.error("[tenant-data] the migrations could not be read:", error.message);
  }
  if (fs.existsSync(BASE_SCHEMA)) files.push(BASE_SCHEMA);

  const createPattern =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\(([\s\S]*?)\n\)\s*ENGINE/gi;
  const fkPattern = /FOREIGN\s+KEY\s*\([^)]*\)\s*REFERENCES\s+`?(\w+)`?/gi;

  for (const file of files) {
    let sql = "";
    try {
      sql = fs.readFileSync(file, "utf8");
    } catch (error) {
      continue;
    }

    let match;
    createPattern.lastIndex = 0;
    while ((match = createPattern.exec(sql)) !== null) {
      const name = match[1];
      const body = match[2];
      if (!/`?tenant_id`?\s+(INT|BIGINT)/i.test(body)) continue;

      const parents = [];
      fkPattern.lastIndex = 0;
      let fk;
      while ((fk = fkPattern.exec(body)) !== null) {
        if (fk[1] !== name) parents.push(fk[1]);
      }

      found.set(name, { table: name, parents });
    }
  }

  return found;
}

/**
 * A human readable label of a table.
 * @param {string} table
 * @returns {string}
 */
function humaniseTableName(table) {
  const words = String(table || "").split("_").filter(Boolean);
  if (!words.length) return table;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

/**
 * The complete, FK safe list of the tenant tables.
 *
 * The tables of `PRIORITY_TABLES` keep their hand written order (it is the
 * order a human expects to read), every other tenant scoped table of the
 * schema is appended in a topological order, so a parent always comes before
 * its children.
 *
 * @returns {Array<{table: string, label: string}>}
 */
function buildTenantTables() {
  const discovered = discoverSchemaTables();
  const labels = new Map(PRIORITY_TABLES.map((entry) => [entry.table, entry.label]));

  const ordered = [];
  const seen = new Set();

  const visit = (name) => {
    if (seen.has(name)) return;
    const entry = discovered.get(name);
    if (!entry) return;
    seen.add(name);

    for (const parent of [...entry.parents].sort()) visit(parent);

    ordered.push({ table: name, label: labels.get(name) || humaniseTableName(name) });
  };

  for (const entry of PRIORITY_TABLES) visit(entry.table);
  for (const name of [...discovered.keys()].sort()) visit(name);

  return ordered;
}

/** Every tenant scoped table, parents first. */
const TENANT_TABLES = buildTenantTables();

/**
 * The name of a tenant.
 * @param {number} tenantId
 * @returns {Promise<string|null>}
 */
async function getTenantName(tenantId) {
  const rows = await query("SELECT id, name FROM tenants WHERE id = ? LIMIT 1", [tenantId]);
  if (!rows || !rows.length) return null;
  return rows[0].name;
}

/* -------------------------------------------------------------------------- */
/* Export                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The metadata of an export bundle.
 * @param {number} tenantId
 * @param {object} [extra]
 * @returns {Promise<object>}
 */
async function buildExportMeta(tenantId, extra = {}) {
  const rows = await query("SELECT id, name, created_at FROM tenants WHERE id = ? LIMIT 1", [
    tenantId,
  ]);
  const tenant = rows && rows.length ? rows[0] : null;

  return {
    format: "restropro.tenant-bundle",
    version: 1,
    generated_at: new Date().toISOString(),
    tenant: tenant ? { id: tenant.id, name: tenant.name } : { id: tenantId, name: null },
    table_order: TENANT_TABLES.map((entry) => entry.table),
    ...extra,
  };
}

/**
 * Read the rows of a tenant table.
 * @param {number} tenantId
 * @param {string} table
 * @returns {Promise<object[]>}
 */
async function readTenantTable(tenantId, table) {
  const excluded = EXCLUDED_COLUMNS[table] || [];
  const rows = await query("SELECT * FROM " + tableName(table) + " WHERE tenant_id = ?", [
    tenantId,
  ]);

  // Drop both the explicitly listed columns and any column whose name marks
  // it as a secret. This runs for EVERY table so a credential in a newly
  // added / unlisted table cannot slip into the bundle.
  const drop = new Set(excluded);
  const secretColumns = rows.length
    ? Object.keys(rows[0]).filter((column) => drop.has(column) || isSensitiveColumn(column))
    : [];
  if (!secretColumns.length) return rows;

  return rows.map((row) => {
    const copy = { ...row };
    for (const column of secretColumns) delete copy[column];
    return copy;
  });
}

/**
 * Build the complete bundle of a tenant.
 *
 * @param {number} tenantId
 * @param {{onProgress?: (table: string, index: number) => void}} [options]
 * @returns {Promise<object>} the bundle
 */
async function buildTenantBundle(tenantId, options = {}) {
  const meta = await buildExportMeta(tenantId);
  const tables = {};

  for (let index = 0; index < TENANT_TABLES.length; index += 1) {
    const entry = TENANT_TABLES[index];
    tables[entry.table] = await readTenantTable(tenantId, entry.table);
    if (options.onProgress) options.onProgress(entry.table, index + 1);
  }

  return { meta, tables };
}

/**
 * Stream the bundle of a tenant as JSON.
 *
 * @param {number} tenantId
 * @param {{onChunk: (chunk: string) => void, onProgress?: (table: string, index: number) => void}} options
 * @returns {Promise<{tables: number, rows: number}>}
 */
async function streamTenantBundle(tenantId, options = {}) {
  const meta = await buildExportMeta(tenantId);

  options.onChunk(JSON.stringify({ meta, tables: {} }).slice(0, -1));

  let rows = 0;
  let tables = 0;

  for (let index = 0; index < TENANT_TABLES.length; index += 1) {
    const entry = TENANT_TABLES[index];
    const data = await readTenantTable(tenantId, entry.table);
    rows += data.length;
    tables += 1;

    const prefix = index === 0 ? "" : ",";
    options.onChunk(`${prefix}${JSON.stringify(entry.table)}:${JSON.stringify(data)}`);
    if (options.onProgress) options.onProgress(entry.table, index + 1);
  }

  options.onChunk("}}");
  return { tables, rows };
}

/* -------------------------------------------------------------------------- */
/* Purge                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The guard of the purge: the owner has to re-type the name of the tenant.
 *
 * @param {string} expectedName the name of the tenant
 * @param {string} providedName what the owner typed
 * @returns {boolean} true when the confirmation matches
 */
function matchesPurgeConfirmation(expectedName, providedName) {
  const expected = String(expectedName === undefined || expectedName === null ? "" : expectedName).trim();
  const provided = String(providedName === undefined || providedName === null ? "" : providedName).trim();
  if (!expected) return false;
  return expected === provided;
}

/**
 * Throw unless the confirmation matches.
 *
 * @param {string} expectedName
 * @param {string} providedName
 * @throws {AppError} 400 when the confirmation does not match
 */
function assertPurgeConfirmation(expectedName, providedName) {
  if (!matchesPurgeConfirmation(expectedName, providedName)) {
    throw AppError.badRequest(
      "PURGE_CONFIRMATION_MISMATCH",
      "Type the exact name of the tenant to confirm the purge."
    );
  }
}

/**
 * The minimum role level that may destroy or freeze a tenant. The seeded
 * `owner` role has level 100; `manager` has 80.
 */
const OWNER_ROLE_LEVEL = 100;

/**
 * Fail-closed owner-only guard at the service boundary.
 *
 * The routes require administrative settings permissions, but a tenant can
 * grant those to a custom role that is not the owner. Re-typing the tenant
 * name is not a secret either — /status returns it. So the destructive and
 * tenant-wide state changes additionally require an actual owner-level role,
 * resolved from `user_roles`/`roles`, for EVERY caller of this service.
 *
 * @param {number} tenantId
 * @param {string|null|undefined} username the principal from the request context
 * @returns {Promise<void>}
 * @throws {AppError} 403 when the principal has no owner-level role
 */
async function assertOwnerLevel(tenantId, username) {
  const denied = AppError.forbidden(
    "OWNER_REQUIRED",
    "Only the tenant owner may perform this action."
  );
  if (!username) throw denied;

  const rows = await query(
    `SELECT 1
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id AND r.tenant_id = ur.tenant_id
      WHERE ur.username = ? AND ur.tenant_id = ? AND r.is_active = 1
        AND (r.slug = 'owner' OR r.level >= ?)
      LIMIT 1`,
    [username, tenantId, OWNER_ROLE_LEVEL]
  );

  if (!rows || !rows.length) throw denied;
}

/**
 * The dry run of a purge: exactly what would be deleted.
 *
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function planTenantPurge(tenantId) {
  const name = await getTenantName(tenantId);
  if (name === null) {
    throw AppError.notFound("TENANT_NOT_FOUND", "The tenant does not exist.");
  }

  const tables = [];
  let totalRows = 0;

  for (const entry of TENANT_TABLES) {
    const rows = await query(
      "SELECT COUNT(*) AS count FROM " + tableName(entry.table) + " WHERE tenant_id = ?",
      [tenantId]
    );
    const count = rows && rows.length ? Number(rows[0].count) : 0;
    totalRows += count;
    tables.push({ table: entry.table, label: entry.label, rows: count });
  }

  const usage = await fileManager.getStorageUsage(tenantId);

  return {
    tenant: { id: tenantId, name },
    tables,
    files: { count: usage.files, bytes: usage.bytes },
    totalRows,
    irreversible: true,
  };
}

/**
 * Execute the purge of a tenant.
 *
 * @param {number} tenantId
 * @param {{confirmation: string, ctx?: object}} input
 * @returns {Promise<object>} the report of the purge
 */
async function executeTenantPurge(tenantId, input = {}) {
  const ctx = input.ctx || {};

  // RBAC at the route is not enough: only an owner-level role may destroy a
  // tenant. Fail closed here so no other caller can bypass the route guard.
  await assertOwnerLevel(tenantId, ctx.username);

  const name = await getTenantName(tenantId);
  if (name === null) {
    throw AppError.notFound("TENANT_NOT_FOUND", "The tenant does not exist.");
  }

  // The guard: the owner has to re-type the name of the tenant.
  assertPurgeConfirmation(name, input.confirmation);

  const auditCtx = { ...ctx, tenant_id: tenantId };

  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "tenant",
      entity_id: tenantId,
      summary: `Purge of the tenant "${name}" started`,
      meta: { tables: TENANT_TABLES.length },
    },
    auditCtx
  );

  const deleted = [];
  let totalRows = 0;

  // Children first: the reverse of the export order.
  const order = [...TENANT_TABLES].reverse();

  await withTransaction(async (connection) => {
    for (const entry of order) {
      const table = tableName(entry.table);
      const [rows] = await connection.query(
        "SELECT COUNT(*) AS count FROM " + table + " WHERE tenant_id = ?",
        [tenantId]
      );
      const count = rows && rows.length ? Number(rows[0].count) : 0;

      await connection.query("DELETE FROM " + table + " WHERE tenant_id = ?", [tenantId]);
      totalRows += count;
      deleted.push({ table: entry.table, rows: count });

      await audit.record(
        {
          action: audit.ACTIONS.DELETE,
          entity: "tenant_table",
          entity_id: entry.table,
          summary: `Deleted ${count} row(s) of ${entry.table}`,
          meta: { tenant_id: tenantId, rows: count },
        },
        auditCtx
      );
    }
  });

  // The uploaded files of the tenant.
  const files = await fileManager.purgeTenantFiles(tenantId);
  await fileManager.removeTenantFolder(tenantId);

  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "tenant_files",
      entity_id: tenantId,
      summary: `Deleted ${files.files} file(s) of the tenant "${name}"`,
      meta: { files: files.files, bytes: files.bytes },
    },
    auditCtx
  );

  // The tenant itself.
  await query("DELETE FROM tenants WHERE id = ?", [tenantId]);

  // The final trail survives the cascade: audit_logs.tenant_id is nullable.
  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "tenant",
      entity_id: tenantId,
      summary: `The tenant "${name}" was purged (${totalRows} rows, ${files.files} files)`,
      meta: { tenant_id: tenantId, rows: totalRows, files: files.files, bytes: files.bytes },
    },
    { ...ctx, tenant_id: null }
  );

  return {
    tenant: { id: tenantId, name },
    deleted,
    files,
    totalRows,
    completedAt: new Date().toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* Archive                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Archive or unarchive a tenant.
 *
 * @param {number} tenantId
 * @param {boolean} archived
 * @param {{ctx?: object}} [options]
 * @returns {Promise<object>}
 */
async function setTenantArchived(tenantId, archived, options = {}) {
  // Archiving hides the tenant from every staff member, so it is owner-only
  // just like the purge. Enforced here, not only at the route.
  await assertOwnerLevel(tenantId, (options.ctx || {}).username);

  const rows = await query("SELECT id, name FROM tenants WHERE id = ? LIMIT 1", [tenantId]);
  if (!rows || !rows.length) {
    throw AppError.notFound("TENANT_NOT_FOUND", "The tenant does not exist.");
  }

  await query(
    archived
      ? "UPDATE tenants SET is_archived = 1, archived_at = NOW() WHERE id = ?"
      : "UPDATE tenants SET is_archived = 0, archived_at = NULL WHERE id = ?",
    [tenantId]
  );

  await audit.record(
    {
      action: archived ? audit.ACTIONS.UPDATE : audit.ACTIONS.UPDATE,
      entity: "tenant",
      entity_id: tenantId,
      summary: archived
        ? `The tenant "${rows[0].name}" was archived`
        : `The tenant "${rows[0].name}" was restored from the archive`,
      meta: { archived: Boolean(archived) },
    },
    { ...(options.ctx || {}), tenant_id: tenantId }
  );

  return { id: tenantId, name: rows[0].name, archived: Boolean(archived) };
}

/**
 * Is the tenant archived?
 * @param {number} tenantId
 * @returns {Promise<boolean>}
 */
async function isTenantArchived(tenantId) {
  const rows = await query("SELECT is_archived FROM tenants WHERE id = ? LIMIT 1", [tenantId]);
  return Boolean(rows && rows.length && Number(rows[0].is_archived) === 1);
}

/**
 * The tenants of the platform, archived ones hidden by default.
 *
 * @param {{includeArchived?: boolean}} [filters]
 * @returns {Promise<object[]>}
 */
async function listTenants(filters = {}) {
  const where = [];
  const params = [];

  if (!filters.includeArchived) {
    where.push("is_archived = 0");
  }

  const sql =
    "SELECT id, name, is_archived, archived_at, created_at FROM tenants" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY id DESC";

  return query(sql, params);
}

module.exports = {
  EXCLUDED_COLUMNS,
  OWNER_ROLE_LEVEL,
  PRIORITY_TABLES,
  TENANT_TABLES,
  assertOwnerLevel,
  assertPurgeConfirmation,
  buildExportMeta,
  buildTenantBundle,
  buildTenantTables,
  discoverSchemaTables,
  executeTenantPurge,
  getTenantName,
  isTenantArchived,
  listTenantTables,
  listTenants,
  matchesPurgeConfirmation,
  planTenantPurge,
  readTenantTable,
  setTenantArchived,
  streamTenantBundle,
};
