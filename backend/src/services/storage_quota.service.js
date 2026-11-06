/**
 * Storage quota + usage accounting.
 *
 * The usage of a tenant is measured in two parts:
 *
 *   1. DATABASE BYTES — a per-table byte accounting. `information_schema` tells
 *      us how big a table is; the tenant's share of that table is estimated
 *      from its row count. The result is an ESTIMATE (MySQL has no per-row
 *      byte counter), but it is stable, cheap and per table.
 *   2. FILE BYTES — the bytes of the uploaded files. When the file manager
 *      (owned by another workstream) exposes `getStorageUsage(tenantId)` it is
 *      used; otherwise the file part is zero and only the database part is
 *      accounted for.
 *
 * The quota of a tenant comes from its plan, unless the tenant has an
 * override.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The default quota when neither the tenant nor its plan defines one (1 GB). */
const DEFAULT_QUOTA_BYTES = 1024 * 1024 * 1024;

/** The default maximum size of a single upload (25 MB). */
const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * The tables that are accounted for. They are the ones that grow with the
 * usage of a restaurant; the platform tables (roles, permissions, ...) are
 * shared and are not billed to a tenant.
 */
const BILLABLE_TABLES = [
  "orders",
  "order_items",
  "order_discounts",
  "invoices",
  "invoice_tips",
  "payments",
  "payment_refunds",
  "customers",
  "menu_items",
  "menu_item_variants",
  "menu_item_addons",
  "menu_item_recipes",
  "categories",
  "store_tables",
  "reservations",
  "waitlist_entries",
  "feedbacks",
  "inventory_items",
  "inventory_logs",
  "location_stock",
  "purchase_orders",
  "purchase_order_items",
  "purchase_receipts",
  "supplier_items",
  "employees",
  "employee_shifts",
  "attendance_entries",
  "leave_requests",
  "payroll_slips",
  "loyalty_memberships",
  "loyalty_transactions",
  "gift_cards",
  "gift_card_transactions",
  "notifications",
  "notification_logs",
  "audit_logs",
  "client_errors",
  "support_messages",
];

/**
 * The file bytes of a tenant, using the file manager when it is available.
 *
 * The file manager is owned by another workstream; when it is not present (or
 * does not expose `getStorageUsage`) the file part is simply zero.
 *
 * @param {number} tenantId
 * @returns {Promise<number>}
 */
async function getFileBytes(tenantId) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const fileManager = require("./file_manager.service");
    if (!fileManager || typeof fileManager.getStorageUsage !== "function") return 0;
    const usage = await fileManager.getStorageUsage(tenantId);
    const bytes = usage?.totalBytes ?? usage?.fileBytes ?? usage?.bytes ?? 0;
    return Number(bytes) || 0;
  } catch (error) {
    return 0;
  }
}

/**
 * The size of every table of the schema.
 * @returns {Promise<Map<string, {bytes:number, rows:number}>>}
 */
async function getTableSizes() {
  const rows = await query(
    `SELECT TABLE_NAME AS table_name,
            COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0) AS total_bytes,
            COALESCE(TABLE_ROWS, 0) AS estimated_rows
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE()`
  );
  const sizes = new Map();
  for (const row of rows) {
    sizes.set(String(row.table_name).toLowerCase(), {
      bytes: Number(row.total_bytes || 0),
      rows: Number(row.estimated_rows || 0),
    });
  }
  return sizes;
}

/**
 * The usage of a tenant.
 *
 * @param {number} tenantId
 * @returns {Promise<{tenantId:number, dbBytes:number, fileBytes:number, totalBytes:number, byTable:Array<object>, measuredAt:string}>}
 */
async function getStorageUsage(tenantId) {
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  const sizes = await getTableSizes();
  const byTable = [];
  let dbBytes = 0;

  for (const table of BILLABLE_TABLES) {
    // Defence in depth: the table name is a compile-time constant, and it is
    // validated again before it is interpolated into the statement.
    if (!/^[a-z_][a-z0-9_]*$/.test(table)) continue;

    const size = sizes.get(table.toLowerCase());
    let rows = 0;
    try {
      const row = await queryOne(`SELECT COUNT(*) AS c FROM \`${table}\` WHERE tenant_id = ?`, [tenantId]);
      rows = row ? Number(row.c || 0) : 0;
    } catch (error) {
      // The table may not exist in this deployment — skip it.
      continue;
    }

    let bytes = 0;
    if (size && size.bytes > 0 && size.rows > 0) {
      bytes = Math.round((size.bytes / size.rows) * rows);
    } else if (size && size.rows === 0 && rows > 0) {
      // No statistics yet: fall back to a conservative per-row estimate.
      bytes = rows * 128;
    }
    dbBytes += bytes;
    byTable.push({ table, rows, bytes });
  }

  const fileBytes = await getFileBytes(tenantId);

  byTable.sort((a, b) => b.bytes - a.bytes);

  return {
    tenantId: Number(tenantId),
    dbBytes,
    fileBytes,
    totalBytes: dbBytes + fileBytes,
    byTable,
    measuredAt: new Date().toISOString(),
  };
}

/**
 * The quota of a tenant: its own override, else the quota of its plan.
 * @param {number} tenantId
 */
async function getQuota(tenantId) {
  const override = await queryOne(
    `SELECT quota_bytes, max_file_bytes FROM tenant_storage_quotas WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );

  if (override) {
    return {
      quotaBytes: Number(override.quota_bytes || 0),
      maxFileBytes: Number(override.max_file_bytes || 0),
      source: "tenant",
    };
  }

  const plan = await queryOne(
    `SELECT sq.quota_bytes, sq.max_file_bytes
       FROM tenants t
       JOIN plans p ON p.payment_gateway_product_id = t.payment_gateway_product_id
       LEFT JOIN storage_quotas sq ON sq.plan_id = p.id AND sq.is_active = 1
      WHERE t.id = ?
      LIMIT 1`,
    [tenantId]
  );

  if (plan && plan.quota_bytes !== null && plan.quota_bytes !== undefined) {
    return {
      quotaBytes: Number(plan.quota_bytes || 0),
      maxFileBytes: Number(plan.max_file_bytes || 0),
      source: "plan",
    };
  }

  return {
    quotaBytes: DEFAULT_QUOTA_BYTES,
    maxFileBytes: DEFAULT_MAX_FILE_BYTES,
    source: "default",
  };
}

/**
 * Whether a tenant may store `additionalBytes` more.
 *
 * This is the function every upload path must call before writing a file.
 *
 * @param {object} params { tenantId, additionalBytes, fileBytes }
 * @returns {Promise<{allowed:boolean, reason:string|null, usage:object, quota:object}>}
 */
async function checkQuota(params = {}) {
  const { tenantId, additionalBytes = 0, fileBytes = 0 } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  const [usage, quota] = await Promise.all([getStorageUsage(tenantId), getQuota(tenantId)]);

  const extra = Number(additionalBytes || 0) + Number(fileBytes || 0);
  const projected = usage.totalBytes + extra;

  if (quota.maxFileBytes > 0 && fileBytes > quota.maxFileBytes) {
    return {
      allowed: false,
      reason: "FILE_TOO_LARGE",
      usage,
      quota,
    };
  }

  if (quota.quotaBytes > 0 && projected > quota.quotaBytes) {
    return {
      allowed: false,
      reason: "QUOTA_EXCEEDED",
      usage,
      quota,
    };
  }

  return { allowed: true, reason: null, usage, quota };
}

/**
 * Throw when the quota is exceeded. Used by the upload paths.
 * @param {object} params { tenantId, additionalBytes, fileBytes }
 */
async function assertQuota(params = {}) {
  const result = await checkQuota(params);
  if (!result.allowed) {
    throw new AppError(
      413,
      result.reason,
      result.reason === "FILE_TOO_LARGE"
        ? "The file is larger than the maximum allowed for this plan"
        : "The storage quota of this tenant is exhausted",
      { usage: result.usage, quota: result.quota }
    );
  }
  return result;
}

/**
 * Measure the usage and store the measurement.
 * @param {number} tenantId
 */
async function measureAndStore(tenantId) {
  const usage = await getStorageUsage(tenantId);
  await query(
    `INSERT INTO tenant_storage_usage (tenant_id, db_bytes, file_bytes, total_bytes, table_breakdown)
     VALUES (?, ?, ?, ?, ?)`,
    [
      tenantId,
      usage.dbBytes,
      usage.fileBytes,
      usage.totalBytes,
      JSON.stringify(usage.byTable.slice(0, 50)),
    ]
  );
  return usage;
}

/**
 * The recorded usage history of a tenant.
 * @param {number} tenantId
 * @param {object} [filters]
 */
async function listUsage(tenantId, filters = {}) {
  const limit = Math.min(Number(filters.limit) || 30, 200);
  return query(
    `SELECT id, tenant_id, db_bytes, file_bytes, total_bytes, measured_at
       FROM tenant_storage_usage
      WHERE tenant_id = ?
      ORDER BY id DESC
      LIMIT ${limit}`,
    [tenantId]
  );
}

/**
 * Set the quota of a plan.
 * @param {object} params { planId, quotaBytes, maxFileBytes, updatedBy }
 */
async function setPlanQuota(params = {}) {
  const { planId, quotaBytes, maxFileBytes = 0, updatedBy = null } = params;
  if (!planId) throw AppError.badRequest("MISSING_PLAN", "A plan is required");
  const quota = Number(quotaBytes);
  if (!Number.isFinite(quota) || quota < 0) {
    throw AppError.badRequest("INVALID_QUOTA", "The quota must be a positive number of bytes");
  }

  await query(
    `INSERT INTO storage_quotas (plan_id, quota_bytes, max_file_bytes, is_active, updated_by)
     VALUES (?, ?, ?, 1, ?)
     ON DUPLICATE KEY UPDATE quota_bytes = VALUES(quota_bytes),
                             max_file_bytes = VALUES(max_file_bytes),
                             is_active = 1,
                             updated_by = VALUES(updated_by)`,
    [planId, quota, Number(maxFileBytes || 0), updatedBy]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "storage_quota",
      entity_id: planId,
      summary: `Storage quota of plan ${planId} set to ${quota} bytes`,
    },
    { username: updatedBy }
  );

  events.emit("platform.storage_quota_updated", { planId, quotaBytes: quota });
  return getPlanQuota(planId);
}

/**
 * The quota of a plan.
 * @param {number} planId
 */
async function getPlanQuota(planId) {
  const row = await queryOne(
    `SELECT id, plan_id, quota_bytes, max_file_bytes, is_active, updated_at FROM storage_quotas WHERE plan_id = ? LIMIT 1`,
    [planId]
  );
  return row || null;
}

/**
 * Set the quota override of a tenant.
 * @param {object} params { tenantId, quotaBytes, maxFileBytes, updatedBy }
 */
async function setTenantQuota(params = {}) {
  const { tenantId, quotaBytes, maxFileBytes = 0, updatedBy = null } = params;
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");
  const quota = Number(quotaBytes);
  if (!Number.isFinite(quota) || quota < 0) {
    throw AppError.badRequest("INVALID_QUOTA", "The quota must be a positive number of bytes");
  }

  await query(
    `INSERT INTO tenant_storage_quotas (tenant_id, quota_bytes, max_file_bytes, updated_by)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE quota_bytes = VALUES(quota_bytes),
                             max_file_bytes = VALUES(max_file_bytes),
                             updated_by = VALUES(updated_by)`,
    [tenantId, quota, Number(maxFileBytes || 0), updatedBy]
  );

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "storage_quota",
      entity_id: tenantId,
      summary: `Storage quota of tenant ${tenantId} set to ${quota} bytes`,
    },
    { tenant_id: tenantId, username: updatedBy }
  );

  return getQuota(tenantId);
}

module.exports = {
  DEFAULT_QUOTA_BYTES,
  DEFAULT_MAX_FILE_BYTES,
  BILLABLE_TABLES,
  getFileBytes,
  getTableSizes,
  getStorageUsage,
  getQuota,
  checkQuota,
  assertQuota,
  measureAndStore,
  listUsage,
  setPlanQuota,
  getPlanQuota,
  setTenantQuota,
};
