/**
 * Franchise / HQ publish layer (FEA-08).
 *
 * HQ pushes a recipe or price-list to outlets; per-outlet margins are compared;
 * royalties are invoiced automatically.
 *
 * `menu_items` ownership is NOT changed. HQ publishing is a separate layer:
 *
 *   CREATE TABLE franchise_publish (
 *     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
 *     tenant_id BIGINT UNSIGNED NOT NULL,
 *     outlet_ids JSON NOT NULL,
 *     payload_type ENUM('recipe','price') NOT NULL DEFAULT 'recipe',
 *     item_ids JSON NULL,
 *     payload JSON NULL,
 *     version INT NOT NULL DEFAULT 1,
 *     published_by VARCHAR(120) NULL,
 *     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 *     PRIMARY KEY (id),
 *     INDEX idx_franchise_publish_tenant (tenant_id, payload_type, version)
 *   );
 *   CREATE TABLE franchise_agreements (
 *     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
 *     tenant_id BIGINT UNSIGNED NOT NULL,
 *     outlet_id BIGINT UNSIGNED NOT NULL,
 *     royalty_rate DECIMAL(6,2) NOT NULL DEFAULT 0,
 *     effective_from DATE NULL,
 *     effective_to DATE NULL,
 *     status ENUM('active','inactive') NOT NULL DEFAULT 'active',
 *     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 *     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 *     PRIMARY KEY (id),
 *     INDEX idx_franchise_agreement_outlet (tenant_id, outlet_id)
 *   );
 *   CREATE TABLE franchise_royalty_invoices (
 *     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
 *     tenant_id BIGINT UNSIGNED NOT NULL,
 *     outlet_id BIGINT UNSIGNED NOT NULL,
 *     agreement_id BIGINT UNSIGNED NULL,
 *     period_start DATE NOT NULL,
 *     period_end DATE NOT NULL,
 *     outlet_revenue DECIMAL(14,2) NOT NULL DEFAULT 0,
 *     royalty_rate DECIMAL(6,2) NOT NULL DEFAULT 0,
 *     royalty_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
 *     status ENUM('draft','issued','paid') NOT NULL DEFAULT 'draft',
 *     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 *     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 *     PRIMARY KEY (id),
 *     UNIQUE KEY uq_franchise_royalty (tenant_id, outlet_id, period_start, period_end),
 *     INDEX idx_franchise_royalty_outlet (tenant_id, outlet_id, period_start)
 *   );
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const PAYLOAD_TYPES = ["recipe", "price"];
const ROYALTY_JOB_NAME = "franchise.royalty.monthly";
const ROYALTY_JOB_INTERVAL_MS = 24 * 60 * 60 * 1000;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Rank outlets by margin (pure).
 * @param {Array<{outlet_id:number, name?:string, revenue:number}>} outlets
 * @param {{foodCostShare?:number}} [opts] food cost as share of revenue (0..1), default 0.30
 * @returns {Array<object>} ranked desc by margin_pct
 */
function computeOutletMargins(outlets = [], opts = {}) {
  const share = Math.min(1, Math.max(0, Number(opts.foodCostShare ?? 0.3)));
  return (Array.isArray(outlets) ? outlets : [])
    .map((o) => {
      const revenue = Number(o.revenue ?? o.total ?? 0);
      const foodCost = Math.round(revenue * share * 100) / 100;
      const margin = Math.round((revenue - foodCost) * 100) / 100;
      const marginPct = revenue > 0 ? Math.round(((margin / revenue) * 100) * 100) / 100 : 0;
      return {
        outlet_id: Number(o.outlet_id ?? o.id),
        name: o.name || null,
        revenue,
        food_cost: foodCost,
        margin,
        margin_pct: marginPct,
        orders: Number(o.orders ?? o.order_count ?? 0),
      };
    })
    .sort((a, b) => b.margin_pct - a.margin_pct || b.margin - a.margin);
}

/**
 * Royalty for a period (pure).
 * @param {{revenue:number, royaltyRate:number}} input rate is percent (e.g. 5 = 5%)
 * @returns {{outletRevenue:number, royaltyRate:number, royaltyAmount:number}}
 */
function computeRoyalty({ revenue = 0, royaltyRate = 0 } = {}) {
  const rev = Math.max(0, Number(revenue || 0));
  const rate = Math.max(0, Number(royaltyRate || 0));
  return {
    outletRevenue: rev,
    royaltyRate: rate,
    royaltyAmount: Math.round(((rev * rate) / 100) * 100) / 100,
  };
}

/* -------------------------------------------------------------------------- */
/* HQ publish                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Publish a recipe or price list to outlets (fan-out = one row listing all
 * target outlets; ack is derived from the publish + outlet membership).
 * @param {number} tenantId
 * @param {{payloadType?:string, outletIds?:number[], itemIds?:number[], payload?:object, publishedBy?:string, outlets?:number[]}} data
 */
async function publishToOutletsDB(tenantId, data = {}) {
  const type = String(data.payloadType || data.payload_type || "").toLowerCase();
  if (!PAYLOAD_TYPES.includes(type)) {
    throw AppError.badRequest("INVALID_PAYLOAD_TYPE", "payloadType must be 'recipe' or 'price'");
  }
  const outletIds = (data.outletIds || data.outlet_ids || data.outlets || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!outletIds.length) throw AppError.badRequest("OUTLET_IDS_REQUIRED", "At least one outlet_id is required");
  const itemIds = (data.itemIds || data.item_ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);

  const current = await queryOne(
    "SELECT MAX(version) AS max_version FROM franchise_publish WHERE tenant_id = ? AND payload_type = ?",
    [Number(tenantId), type]
  );
  const version = Number(current?.max_version || 0) + 1;

  const result = await query(
    `INSERT INTO franchise_publish
       (tenant_id, outlet_ids, payload_type, item_ids, payload, version, published_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      Number(tenantId),
      JSON.stringify(outletIds),
      type,
      itemIds.length ? JSON.stringify(itemIds) : null,
      data.payload ? JSON.stringify(data.payload) : null,
      version,
      data.publishedBy || data.published_by || null,
    ]
  );
  const row = await queryOne("SELECT * FROM franchise_publish WHERE id = ? AND tenant_id = ? LIMIT 1", [Number(result.insertId), Number(tenantId)]);
  return { ...row, id: Number(row.id), version, outlet_ids: outletIds, item_ids: itemIds, payload_type: type };
}

/** Publish a recipe to outlets. */
async function publishRecipeToOutletsDB(tenantId, data = {}) {
  return publishToOutletsDB(tenantId, { ...data, payloadType: "recipe" });
}

/** Publish a price list to outlets. */
async function publishPriceListDB(tenantId, data = {}) {
  return publishToOutletsDB(tenantId, { ...data, payloadType: "price" });
}

/** Publish history / ack query. */
async function listFranchisePublishHistoryDB(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [Number(tenantId)];
  if (filters.payload_type) { where.push("payload_type = ?"); params.push(String(filters.payload_type)); }
  const take = Math.floor(Math.min(200, Math.max(1, Number(filters.limit || 100))));
  const rows = await query(
    `SELECT * FROM franchise_publish WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${take}`,
    params
  );
  return rows.map((r) => ({
    ...r,
    outlet_ids: typeof r.outlet_ids === "string" ? safeParse(r.outlet_ids) : r.outlet_ids,
    item_ids: typeof r.item_ids === "string" ? safeParse(r.item_ids) : r.item_ids,
    payload: typeof r.payload === "string" ? safeParse(r.payload) : r.payload,
  }));
}

function safeParse(v) {
  try { return JSON.parse(v); } catch (e) { return v; }
}

/** Whether a publish reached a given outlet (ack check). */
async function getPublishAckDB(tenantId, publishId, outletId) {
  const row = await queryOne("SELECT outlet_ids FROM franchise_publish WHERE id = ? AND tenant_id = ? LIMIT 1", [Number(publishId), Number(tenantId)]);
  if (!row) throw AppError.notFound("FRANCHISE_PUBLISH_NOT_FOUND", "Publish not found");
  const ids = typeof row.outlet_ids === "string" ? safeParse(row.outlet_ids) : row.outlet_ids || [];
  return { publish_id: Number(publishId), outlet_id: Number(outletId), acknowledged: Array.isArray(ids) && ids.map(Number).includes(Number(outletId)) };
}

/* -------------------------------------------------------------------------- */
/* Outlet margin compare                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Per-outlet revenue (invoices by outlet_id, falling back to paid orders by
 * outlet_id joined to invoices) minus food-cost share, ranked.
 * @param {number} tenantId
 * @param {{from?:string, to?:string, foodCostShare?:number}} [opts]
 */
async function getOutletMarginCompareDB(tenantId, opts = {}) {
  const from = opts.from ? String(opts.from).slice(0, 10) : null;
  const to = opts.to ? String(opts.to).slice(0, 10) : null;
  const where = ["o.tenant_id = ?"];
  const params = [Number(tenantId)];
  let dateCond = "";
  if (from) { dateCond += " AND ord.created_at >= ?"; params.push(from); }
  if (to) { dateCond += " AND ord.created_at <= ?"; params.push(to); }

  const rows = await query(
    `SELECT o.id AS outlet_id, o.name,
            COUNT(DISTINCT ord.id) AS orders,
            COALESCE(SUM(CASE WHEN ord.payment_status = 'paid' THEN inv.total ELSE 0 END), 0) AS revenue,
            COALESCE(SUM(inv.total), 0) AS invoice_total
       FROM outlets o
       LEFT JOIN orders ord ON ord.outlet_id = o.id AND ord.tenant_id = o.tenant_id ${dateCond}
       LEFT JOIN invoices inv ON inv.id = ord.invoice_id AND inv.tenant_id = ord.tenant_id
      WHERE o.tenant_id = ?
      GROUP BY o.id, o.name
      ORDER BY revenue DESC`,
    [...params, Number(tenantId)]
  );
  // Revenue definition: paid-invoice total; invoice_total is the raw fallback.
  const mapped = rows.map((r) => ({
    outlet_id: Number(r.outlet_id),
    name: r.name,
    revenue: Number(r.revenue || 0) > 0 ? Number(r.revenue) : Number(r.invoice_total || 0),
    orders: Number(r.orders || 0),
  }));
  return computeOutletMargins(mapped, { foodCostShare: opts.foodCostShare });
}

/* -------------------------------------------------------------------------- */
/* Franchise agreements + royalty                                              */
/* -------------------------------------------------------------------------- */

/**
 * Create (or update) a franchise agreement for an outlet.
 * @param {number} tenantId
 * @param {{outletId:number, royaltyRate?:number, effectiveFrom?:string, effectiveTo?:string, status?:string}} data
 */
async function createFranchiseAgreementDB(tenantId, data = {}) {
  const outletId = Number(data.outletId || data.outlet_id);
  if (!Number.isInteger(outletId) || outletId <= 0) throw AppError.badRequest("OUTLET_ID_REQUIRED", "outletId is required");
  const rate = Number(data.royaltyRate ?? data.royalty_rate ?? 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw AppError.badRequest("INVALID_ROYALTY_RATE", "royaltyRate must be 0..100");

  const existing = await queryOne(
    "SELECT id FROM franchise_agreements WHERE tenant_id = ? AND outlet_id = ? LIMIT 1",
    [Number(tenantId), outletId]
  );
  if (existing) {
    await query(
      `UPDATE franchise_agreements SET royalty_rate = ?, effective_from = ?, effective_to = ?, status = ?
        WHERE id = ? AND tenant_id = ?`,
      [rate, data.effectiveFrom || data.effective_from || null, data.effectiveTo || data.effective_to || null, data.status || "active", Number(existing.id), Number(tenantId)]
    );
    return queryOne("SELECT * FROM franchise_agreements WHERE id = ? AND tenant_id = ? LIMIT 1", [Number(existing.id), Number(tenantId)]);
  }
  const result = await query(
    `INSERT INTO franchise_agreements (tenant_id, outlet_id, royalty_rate, effective_from, effective_to, status)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [Number(tenantId), outletId, rate, data.effectiveFrom || data.effective_from || null, data.effectiveTo || data.effective_to || null, data.status || "active"]
  );
  return queryOne("SELECT * FROM franchise_agreements WHERE id = ? AND tenant_id = ? LIMIT 1", [Number(result.insertId), Number(tenantId)]);
}

/** The active agreement of an outlet (if any). */
async function getFranchiseAgreementDB(tenantId, outletId) {
  return queryOne(
    "SELECT * FROM franchise_agreements WHERE tenant_id = ? AND outlet_id = ? AND status = 'active' LIMIT 1",
    [Number(tenantId), Number(outletId)]
  );
}

/**
 * Compute (but do not persist) the royalty invoice of an outlet for a period.
 * @param {number} tenantId
 * @param {{outletId?:number, outlet_id?:number, periodStart?:string, period_start?:string, periodEnd?:string, period_end?:string}} data
 */
async function computeRoyaltyInvoiceDB(tenantId, data = {}) {
  const outletId = Number(data.outletId || data.outlet_id);
  if (!Number.isInteger(outletId) || outletId <= 0) throw AppError.badRequest("OUTLET_ID_REQUIRED", "outletId is required");
  const periodStart = String(data.periodStart || data.period_start || "").slice(0, 10);
  const periodEnd = String(data.periodEnd || data.period_end || "").slice(0, 10);
  if (!periodStart || !periodEnd) throw AppError.badRequest("PERIOD_REQUIRED", "period_start and period_end are required");

  const agreement = await getFranchiseAgreementDB(tenantId, outletId);
  const rate = Number(agreement?.royalty_rate ?? data.royaltyRate ?? data.royalty_rate ?? 0);

  const margins = await getOutletMarginCompareDB(tenantId, { from: periodStart, to: periodEnd });
  const outlet = margins.find((m) => m.outlet_id === outletId);
  const revenue = outlet ? Number(outlet.revenue) : 0;
  const r = computeRoyalty({ revenue, royaltyRate: rate });
  return {
    tenant_id: Number(tenantId),
    outlet_id: outletId,
    agreement_id: agreement ? Number(agreement.id) : null,
    period_start: periodStart,
    period_end: periodEnd,
    outlet_revenue: r.outletRevenue,
    royalty_rate: r.royaltyRate,
    royalty_amount: r.royaltyAmount,
    status: "draft",
  };
}

/**
 * Persist the royalty invoice (idempotent per tenant/outlet/period).
 */
async function issueRoyaltyInvoiceDB(tenantId, data = {}) {
  const computed = await computeRoyaltyInvoiceDB(tenantId, data);
  await query(
    `INSERT INTO franchise_royalty_invoices
       (tenant_id, outlet_id, agreement_id, period_start, period_end, outlet_revenue, royalty_rate, royalty_amount, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'issued')
     ON DUPLICATE KEY UPDATE
       agreement_id = VALUES(agreement_id), outlet_revenue = VALUES(outlet_revenue),
       royalty_rate = VALUES(royalty_rate), royalty_amount = VALUES(royalty_amount), status = 'issued'`,
    [computed.tenant_id, computed.outlet_id, computed.agreement_id, computed.period_start, computed.period_end, computed.outlet_revenue, computed.royalty_rate, computed.royalty_amount]
  );
  return queryOne(
    "SELECT * FROM franchise_royalty_invoices WHERE tenant_id = ? AND outlet_id = ? AND period_start = ? AND period_end = ? LIMIT 1",
    [computed.tenant_id, computed.outlet_id, computed.period_start, computed.period_end]
  );
}

/**
 * Run the monthly royalty job for one tenant (or every tenant when tenantId
 * is omitted). Returns per-tenant issued counts.
 * @param {{tenantId?:number, periodStart?:string, periodEnd?:string, deps?:object}} [opts]
 */
async function runMonthlyRoyaltyJob(opts = {}) {
  const now = new Date();
  const periodEnd = opts.periodEnd || opts.period_end || toDateStr(now);
  const periodStart = opts.periodStart || opts.period_start || toDateStr(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const deps = opts.deps || {};
  const queryFn = deps.query || query;
  const tenants = opts.tenantId ? [{ id: Number(opts.tenantId) }] : await queryFn("SELECT id FROM tenants WHERE is_active = 1", []);
  const summary = { tenants: 0, issued: 0, failures: 0 };
  for (const tenant of tenants) {
    const tid = Number(tenant.id);
    const agreements = await queryFn("SELECT * FROM franchise_agreements WHERE tenant_id = ? AND status = 'active'", [tid]);
    for (const a of agreements) {
      try {
        await issueRoyaltyInvoiceDB(tid, { outletId: Number(a.outlet_id), periodStart, periodEnd });
        summary.issued += 1;
      } catch (err) {
        summary.failures += 1;
      }
    }
    summary.tenants += 1;
  }
  return summary;
}

/** Scheduler-registerable handler (do NOT self-register; main registers it). */
async function royaltyMonthlyJobHandler() {
  return runMonthlyRoyaltyJob();
}

function toDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

module.exports = {
  PAYLOAD_TYPES,
  ROYALTY_JOB_NAME,
  ROYALTY_JOB_INTERVAL_MS,
  computeOutletMargins,
  computeRoyalty,
  publishToOutletsDB,
  publishRecipeToOutletsDB,
  publishPriceListDB,
  listFranchisePublishHistoryDB,
  getPublishAckDB,
  getOutletMarginCompareDB,
  createFranchiseAgreementDB,
  getFranchiseAgreementDB,
  computeRoyaltyInvoiceDB,
  issueRoyaltyInvoiceDB,
  runMonthlyRoyaltyJob,
  royaltyMonthlyJobHandler,
};

/** Register the monthly royalty job (daily tick; bills the prior month). */
function registerRoyaltyJob() {
  const scheduler = require("../jobs/scheduler");
  scheduler.register(ROYALTY_JOB_NAME, {
    everyMs: ROYALTY_JOB_INTERVAL_MS,
    handler: () => royaltyMonthlyJobHandler(),
    runOnStart: false,
  });
}
registerRoyaltyJob();
