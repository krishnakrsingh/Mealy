/**
 * Per-tenant feature flags.
 *
 * `feature_flags` holds the global catalogue (code + default value).
 * `tenant_feature_flags` holds the per-tenant override.
 * `tenant_feature_audit` records every toggle so an owner can answer
 * "who switched this off, and when".
 *
 * Effective value = tenant override first, catalogue default second.
 */

const { AppError } = require("../utils/errors");
const audit = require("./audit.service");

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/** Cache lifetime for the effective-flag lookup. */
const DEFAULT_FLAG_CACHE_TTL_MS = 30 * 1000;

/**
 * The platform feature catalogue.
 * @type {{code: string, name: string, module: string, description: string, default_enabled: boolean, is_plan_feature: boolean}[]}
 */
const FEATURE_CATALOGUE = [
  { code: "multi_outlet", name: "Multi outlet / branch", module: "platform", description: "Operate more than one branch per tenant", default_enabled: false, is_plan_feature: true },
  { code: "advanced_rbac", name: "Advanced roles & permissions", module: "platform", description: "Granular per-tenant roles and permissions", default_enabled: true, is_plan_feature: false },
  { code: "feature_flags", name: "Feature flag console", module: "platform", description: "Toggle platform features per tenant", default_enabled: true, is_plan_feature: false },
  { code: "audit_log", name: "Audit trail", module: "platform", description: "Record privileged and financial actions", default_enabled: true, is_plan_feature: false },
  { code: "staff_invites", name: "Staff invitations", module: "platform", description: "Invite staff members by email invitation", default_enabled: true, is_plan_feature: false },
  { code: "kitchen_display", name: "Kitchen display system", module: "kitchen", description: "KDS screens, stations and ticket routing", default_enabled: true, is_plan_feature: true },
  { code: "kot_printing", name: "KOT printing", module: "kitchen", description: "Print kitchen tickets per station", default_enabled: true, is_plan_feature: true },
  { code: "inventory_procurement", name: "Inventory & procurement", module: "inventory", description: "Suppliers, purchase orders and stock transfers", default_enabled: true, is_plan_feature: true },
  { code: "inventory_batches", name: "Batch & expiry tracking", module: "inventory", description: "Track batches and expiry dates", default_enabled: false, is_plan_feature: true },
  { code: "qr_ordering", name: "QR self ordering", module: "orders", description: "Guests order from their own phone", default_enabled: true, is_plan_feature: true },
  { code: "split_bill", name: "Split bill", module: "orders", description: "Split a bill by seat, item or amount", default_enabled: false, is_plan_feature: true },
  { code: "tips", name: "Tips & gratuity", module: "orders", description: "Collect tips and pool them for the team", default_enabled: false, is_plan_feature: true },
  { code: "refunds", name: "Refunds", module: "orders", description: "Full and partial refunds with approval", default_enabled: true, is_plan_feature: true },
  { code: "table_management", name: "Table management", module: "dining", description: "Floor plan, table states and transfers", default_enabled: true, is_plan_feature: true },
  { code: "reservations", name: "Reservations", module: "dining", description: "Bookings, waitlist and no-show tracking", default_enabled: true, is_plan_feature: true },
  { code: "loyalty", name: "Loyalty programme", module: "customers", description: "Points, tiers and member benefits", default_enabled: false, is_plan_feature: true },
  { code: "gift_cards", name: "Gift cards", module: "customers", description: "Issue and redeem gift cards", default_enabled: false, is_plan_feature: true },
  { code: "customer_display", name: "Customer display", module: "pos", description: "Second screen for the guest", default_enabled: true, is_plan_feature: true },
  { code: "whatsapp_receipts", name: "WhatsApp receipts", module: "pos", description: "Send receipts over WhatsApp", default_enabled: false, is_plan_feature: true },
  { code: "gst_invoicing", name: "GST invoicing", module: "finance", description: "GST invoices, HSN codes and returns", default_enabled: false, is_plan_feature: true },
  { code: "daily_accounting", name: "Daily accounting", module: "finance", description: "Cash sessions, shifts and day close", default_enabled: true, is_plan_feature: true },
  { code: "staff_attendance", name: "Staff attendance", module: "workforce", description: "Clock in/out, shifts and leave", default_enabled: false, is_plan_feature: true },
  { code: "payroll", name: "Payroll", module: "workforce", description: "Pay runs and payslips", default_enabled: false, is_plan_feature: true },
  { code: "delivery", name: "Delivery orders", module: "delivery", description: "Delivery zones, couriers and tracking", default_enabled: false, is_plan_feature: true },
  { code: "ai_assistant", name: "AI assistant", module: "platform", description: "Natural language assistant over business data", default_enabled: false, is_plan_feature: true },
];

/** Fast lookup of the catalogue by code. */
const FEATURE_CODE_SET = new Set(FEATURE_CATALOGUE.map((f) => f.code));

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Effective value of a flag: the tenant override wins over the default.
 * @param {{default_enabled: number|boolean}|null|undefined} definition
 * @param {{enabled: number|boolean}|null|undefined} override
 * @returns {boolean}
 */
function resolveEffectiveFlag(definition, override) {
  if (override && override.enabled !== null && override.enabled !== undefined) {
    return !!override.enabled;
  }
  if (definition && definition.default_enabled !== null && definition.default_enabled !== undefined) {
    return !!definition.default_enabled;
  }
  return false;
}

/**
 * Shape a flag row for the API.
 * @param {object} definition
 * @param {object|null} override
 */
function shapeFlag(definition, override) {
  return {
    code: definition.code,
    name: definition.name,
    module: definition.module,
    description: definition.description,
    default_enabled: !!definition.default_enabled,
    is_plan_feature: !!definition.is_plan_feature,
    overridden: !!(override && override.enabled !== null && override.enabled !== undefined),
    override_enabled: override ? !!override.enabled : null,
    updated_by: override ? override.updated_by || null : null,
    updated_at: override ? override.updated_at || null : null,
    effective_enabled: resolveEffectiveFlag(definition, override),
  };
}

/* -------------------------------------------------------------------------- */
/* Catalogue persistence                                                       */
/* -------------------------------------------------------------------------- */

let seeded = false;

/**
 * Insert the feature catalogue. Idempotent.
 * @returns {Promise<number>}
 */
async function seedFeatureFlags() {
  const { withTransaction } = db();
  await withTransaction(async (conn) => {
    for (const flag of FEATURE_CATALOGUE) {
      await conn.query(
        `INSERT INTO feature_flags (code, name, module, description, default_enabled, is_plan_feature)
              VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
              name = VALUES(name),
              module = VALUES(module),
              description = VALUES(description),
              default_enabled = VALUES(default_enabled),
              is_plan_feature = VALUES(is_plan_feature)`,
        [
          flag.code,
          flag.name,
          flag.module,
          flag.description,
          flag.default_enabled ? 1 : 0,
          flag.is_plan_feature ? 1 : 0,
        ]
      );
    }
  });
  seeded = true;
  return FEATURE_CATALOGUE.length;
}

/**
 * Seed the catalogue once per process.
 */
async function ensureFeatureFlagsSeeded() {
  if (seeded) return;
  await seedFeatureFlags();
}

/**
 * List the global catalogue.
 * @param {{ module?: string }} [filters]
 */
async function listFeatureFlags(filters = {}) {
  const { query } = db();
  const params = [];
  const where = [];
  if (filters.module) {
    where.push("module = ?");
    params.push(filters.module);
  }
  return query(
    `SELECT id, code, name, module, description, default_enabled, is_plan_feature
       FROM feature_flags
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY module ASC, name ASC`,
    params
  );
}

/* -------------------------------------------------------------------------- */
/* Tenant flags                                                                */
/* -------------------------------------------------------------------------- */

/** @type {Map<string, {enabled: boolean, expiresAt: number}>} */
const flagCache = new Map();
const cacheKeyOf = (tenantId, code) => `${tenantId}::${code}`;

/** Drop the cached effective value of one flag. */
function invalidateFlagCache(tenantId, code) {
  flagCache.delete(cacheKeyOf(tenantId, code));
}

/** Drop every cached effective value. */
function clearFlagCache() {
  flagCache.clear();
}

/**
 * The effective value of a flag for a tenant (override first, default second).
 * @param {number} tenantId
 * @param {string} code
 * @returns {Promise<boolean>}
 */
async function isFeatureEnabled(tenantId, code) {
  if (!tenantId || !code) return false;

  const cacheKey = cacheKeyOf(tenantId, code);
  const cached = flagCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.enabled;

  const { queryOne } = db();
  const row = await queryOne(
    `SELECT f.default_enabled, tff.enabled
       FROM feature_flags f
       LEFT JOIN tenant_feature_flags tff
         ON tff.feature_code = f.code AND tff.tenant_id = ?
      WHERE f.code = ?
      LIMIT 1`,
    [tenantId, code]
  );

  const enabled = resolveEffectiveFlag(row || null, null);
  flagCache.set(cacheKey, { enabled, expiresAt: Date.now() + DEFAULT_FLAG_CACHE_TTL_MS });
  return enabled;
}

/**
 * The catalogue with the tenant's overrides and effective values applied.
 * @param {number} tenantId
 */
async function listTenantFeatureFlags(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT f.code, f.name, f.module, f.description, f.default_enabled, f.is_plan_feature,
            tff.enabled AS override_enabled, tff.updated_by, tff.updated_at
       FROM feature_flags f
       LEFT JOIN tenant_feature_flags tff
         ON tff.feature_code = f.code AND tff.tenant_id = ?
      ORDER BY f.module ASC, f.name ASC`,
    [tenantId]
  );

  return rows.map((row) =>
    shapeFlag(
      {
        code: row.code,
        name: row.name,
        module: row.module,
        description: row.description,
        default_enabled: row.default_enabled,
        is_plan_feature: row.is_plan_feature,
      },
      row.override_enabled === null || row.override_enabled === undefined
        ? null
        : { enabled: row.override_enabled, updated_by: row.updated_by, updated_at: row.updated_at }
    )
  );
}

/**
 * Enable or disable a flag for a tenant. Writes an audit row for every toggle.
 *
 * @param {number} tenantId
 * @param {string} code
 * @param {boolean} enabled
 * @param {{ username?: string, role?: string, ip?: string, userAgent?: string, source?: string }} [ctx]
 */
async function setTenantFeatureFlag(tenantId, code, enabled, ctx = {}) {
  const { withTransaction, queryOne } = db();

  const definition = await queryOne(
    `SELECT id, code, name, module, description, default_enabled, is_plan_feature
       FROM feature_flags
      WHERE code = ?
      LIMIT 1`,
    [code]
  );
  if (!definition) throw AppError.notFound("FEATURE_NOT_FOUND", "Feature flag not found");

  const value = enabled ? 1 : 0;

  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO tenant_feature_flags (tenant_id, feature_code, enabled, updated_by)
            VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
            enabled = VALUES(enabled),
            updated_by = VALUES(updated_by),
            updated_at = CURRENT_TIMESTAMP`,
      [tenantId, code, value, ctx.username || null]
    );

    await conn.query(
      `INSERT INTO tenant_feature_audit (tenant_id, feature_code, enabled, changed_by, source)
            VALUES (?, ?, ?, ?, ?)`,
      [tenantId, code, value, ctx.username || null, ctx.source || "manual"]
    );
  });

  invalidateFlagCache(tenantId, code);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "feature_flag",
      entity_id: code,
      summary: `Feature flag "${code}" ${value ? "enabled" : "disabled"}`,
      after: { enabled: !!value },
    },
    {
      tenant_id: tenantId,
      username: ctx.username || null,
      role: ctx.role || null,
      ip: ctx.ip || null,
      userAgent: ctx.userAgent || null,
    }
  );

  const flags = await listTenantFeatureFlags(tenantId);
  return flags.find((f) => f.code === code) || null;
}

/**
 * The toggle history of a tenant.
 * @param {number} tenantId
 * @param {{ limit?: number, offset?: number, featureCode?: string }} [filters]
 */
async function listFeatureFlagAudit(tenantId, filters = {}) {
  const { query } = db();
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const params = [tenantId];
  let where = "tenant_id = ?";
  if (filters.featureCode) {
    where += " AND feature_code = ?";
    params.push(filters.featureCode);
  }
  return query(
    `SELECT id, feature_code, enabled, changed_by, source, created_at
       FROM tenant_feature_audit
      WHERE ${where}
      ORDER BY id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );
}

/* -------------------------------------------------------------------------- */
/* Middleware                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Express middleware that rejects the request when the feature is off for
 * the caller's tenant.
 *
 * @param {string} code feature flag code
 */
function requireFeature(code) {
  return async function featureGuard(req, res, next) {
    try {
      const tenantId = req.user?.tenant_id;
      if (!tenantId) {
        return res.status(401).json({
          success: false,
          code: "UNAUTHENTICATED",
          message: "Authentication required",
        });
      }

      const enabled = await isFeatureEnabled(tenantId, code);
      if (!enabled) {
        return res.status(403).json({
          success: false,
          code: "FEATURE_DISABLED",
          message: `This feature is not enabled for your account (${code})`,
        });
      }

      return next();
    } catch (error) {
      console.error("[feature-flag]", error);
      return res.status(500).json({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Something went wrong",
      });
    }
  };
}

module.exports = {
  FEATURE_CATALOGUE,
  FEATURE_CODE_SET,
  DEFAULT_FLAG_CACHE_TTL_MS,
  seedFeatureFlags,
  ensureFeatureFlagsSeeded,
  listFeatureFlags,
  listTenantFeatureFlags,
  listFeatureFlagAudit,
  setTenantFeatureFlag,
  isFeatureEnabled,
  invalidateFlagCache,
  clearFlagCache,
  requireFeature,
  // pure helpers
  resolveEffectiveFlag,
  shapeFlag,
};
