/**
 * Tip distribution.
 *
 * A tip pool of a business date is split between the staff who worked that
 * day. The split is done with `money.allocate`, so the parts always sum back
 * to the pool exactly — no minor unit is created or lost.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

const TIP_DISTRIBUTION_STATUSES = Object.freeze(["draft", "approved", "paid"]);

/* ========================================================================== */
/* Pure helpers                                                                */
/* ========================================================================== */

/**
 * Split a tip pool between the staff by weight.
 *
 * @param {number} poolMinor the pool in minor units
 * @param {Array} allocations [{ weight }]
 * @returns {number[]} the amounts in minor units, summing exactly to the pool
 */
function splitTipPool(poolMinor, allocations = []) {
  const total = Math.round(Number(poolMinor) || 0);
  if (total < 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The tip pool cannot be negative");
  }
  if (!allocations.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "At least one allocation is required");
  }
  const weights = allocations.map((allocation) =>
    Math.max(0, Number(allocation.weight === undefined ? 1 : allocation.weight) || 0)
  );
  return money.allocate(total, weights);
}

/**
 * Shape a tip distribution for the API.
 * @param {object} row
 */
function shapeDistribution(row, currency = "INR") {
  if (!row) return null;
  const shaped = { ...row };
  const minor = money.toMinor(row.tip_pool_total || 0, currency);
  shaped.tip_pool_total_minor = minor;
  shaped.tip_pool_total_formatted = money.format(minor, currency);
  shaped.entries = (shaped.entries || []).map((entry) => {
    const amountMinor = money.toMinor(entry.amount || 0, currency);
    return {
      ...entry,
      amount_minor: amountMinor,
      amount_formatted: money.format(amountMinor, currency),
      weight: Number(entry.weight || 0),
    };
  });
  const sum = shaped.entries.reduce((total, entry) => total + entry.amount_minor, 0);
  shaped.allocated_minor = sum;
  shaped.allocated_formatted = money.format(sum, currency);
  shaped.is_balanced = sum === minor;
  return shaped;
}

/* ========================================================================== */
/* Reads                                                                       */
/* ========================================================================== */

/**
 * The tip distributions of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { business_date, status, from, to, page, perPage }
 */
async function listTipDistributions(tenantId, filters = {}) {
  const { query } = db();
  const page = Math.max(1, Number(filters.page) || 1);
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage) || 50));

  const where = ["td.tenant_id = ?"];
  const params = [tenantId];

  if (filters.business_date) {
    where.push("td.business_date = ?");
    params.push(filters.business_date);
  }
  if (filters.status) {
    where.push("td.status = ?");
    params.push(filters.status);
  }
  if (filters.from) {
    where.push("td.business_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("td.business_date <= ?");
    params.push(filters.to);
  }

  const rows = await query(
    `SELECT td.* FROM tip_distributions td WHERE ${where.join(" AND ")} ORDER BY td.id DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );

  const countRows = await query(
    `SELECT COUNT(*) AS total FROM tip_distributions td WHERE ${where.join(" AND ")}`,
    params
  );

  const distributions = [];
  for (const row of rows) {
    const entries = await query(
      `SELECT tde.*, e.full_name AS employee_name, e.employee_code
         FROM tip_distribution_entries tde
         LEFT JOIN employees e ON e.id = tde.employee_id AND e.tenant_id = tde.tenant_id
        WHERE tde.tip_distribution_id = ? AND tde.tenant_id = ?
        ORDER BY tde.id ASC`,
      [row.id, tenantId]
    );
    distributions.push({ ...row, entries });
  }

  return {
    rows: distributions.map((row) => shapeDistribution(row)),
    pagination: {
      page,
      perPage,
      total: Number(countRows[0]?.total || 0),
      pages: Math.ceil(Number(countRows[0]?.total || 0) / perPage),
    },
  };
}

/**
 * One tip distribution of a tenant.
 * @param {number} tenantId
 * @param {number} distributionId
 */
async function getTipDistribution(tenantId, distributionId) {
  const { query, queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [distributionId, tenantId]
  );
  if (!row) throw AppError.notFound("TIP_DISTRIBUTION_NOT_FOUND", "Tip distribution not found");

  const entries = await query(
    `SELECT tde.*, e.full_name AS employee_name, e.employee_code
       FROM tip_distribution_entries tde
       LEFT JOIN employees e ON e.id = tde.employee_id AND e.tenant_id = tde.tenant_id
      WHERE tde.tip_distribution_id = ? AND tde.tenant_id = ?
      ORDER BY tde.id ASC`,
    [distributionId, tenantId]
  );

  return shapeDistribution({ ...row, entries });
}

/**
 * The tips granted to every employee in a period (used by the payroll).
 * @param {number} tenantId
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @returns {Promise<Map<number, number>>} employee id -> amount in major units
 */
async function getTipsByEmployee(tenantId, from, to) {
  const { query } = db();
  const rows = await query(
    `SELECT tde.employee_id, COALESCE(SUM(tde.amount), 0) AS tip_total
       FROM tip_distribution_entries tde
       JOIN tip_distributions td
         ON td.id = tde.tip_distribution_id AND td.tenant_id = tde.tenant_id
      WHERE tde.tenant_id = ? AND td.business_date BETWEEN ? AND ?
        AND td.status IN ('approved', 'paid')
      GROUP BY tde.employee_id`,
    [tenantId, from, to]
  );
  const map = new Map();
  for (const row of rows) map.set(Number(row.employee_id), Number(row.tip_total || 0));
  return map;
}

/* ========================================================================== */
/* Writes                                                                      */
/* ========================================================================== */

/**
 * Create a tip pool and split it between the staff.
 *
 * @param {number} tenantId
 * @param {object} payload { business_date, shift_id, pool_minor, allocations: [{ employee_id, weight }] }
 * @param {object} ctx
 */
async function createTipDistribution(tenantId, payload = {}, ctx = {}) {
  const { withTransaction, queryOne } = db();

  const businessDate = String(payload.business_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    throw AppError.badRequest("INVALID_DATE", "business_date must be an ISO date");
  }

  const poolMinor = Math.round(Number(payload.pool_minor ?? payload.tip_pool_total_minor ?? 0));
  if (!Number.isFinite(poolMinor) || poolMinor <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The tip pool must be greater than zero");
  }

  const allocations = Array.isArray(payload.allocations) ? payload.allocations : [];
  if (!allocations.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "At least one allocation is required");
  }

  for (const allocation of allocations) {
    const employeeId = Number(allocation.employee_id);
    if (!Number.isInteger(employeeId) || employeeId <= 0) {
      throw AppError.badRequest("INVALID_EMPLOYEE", "Every allocation needs a valid employee_id");
    }
    const employee = await queryOne(
      `SELECT id FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [employeeId, tenantId]
    );
    if (!employee) throw AppError.notFound("EMPLOYEE_NOT_FOUND", "Employee not found");
  }

  const amounts = splitTipPool(poolMinor, allocations);

  const result = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO tip_distributions (tenant_id, shift_id, business_date, tip_pool_total, status, created_by)
       VALUES (?, ?, ?, ?, 'draft', ?)`,
      [
        tenantId,
        payload.shift_id || null,
        businessDate,
        money.toMajor(poolMinor),
        ctx.username || null,
      ]
    );
    const distributionId = insert.insertId;

    for (let i = 0; i < allocations.length; i++) {
      const allocation = allocations[i];
      const employeeId = Number(allocation.employee_id);
      const employee = await conn.query(
        `SELECT username FROM employees WHERE id = ? AND tenant_id = ? LIMIT 1`,
        [employeeId, tenantId]
      );
      await conn.query(
        `INSERT INTO tip_distribution_entries
           (tip_distribution_id, employee_id, username, tenant_id, amount, weight)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          distributionId,
          employeeId,
          allocation.username || (employee[0] && employee[0][0] ? employee[0][0].username : null),
          tenantId,
          money.toMajor(amounts[i]),
          Math.max(0, Number(allocation.weight === undefined ? 1 : allocation.weight) || 0),
        ]
      );
    }

    const [rows] = await conn.query(
      `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    return rows[0];
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "tip_distribution",
      entity_id: result.id,
      summary: `Tip pool of ${money.format(poolMinor)} split between ${allocations.length} staff`,
      after: { pool_minor: poolMinor, entries: allocations.length },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("tip.distributed", {
    tenant_id: tenantId,
    distribution_id: result.id,
    pool_minor: poolMinor,
  });

  return getTipDistribution(tenantId, result.id);
}

/**
 * Approve a tip pool.
 * @param {number} tenantId
 * @param {number} distributionId
 * @param {object} ctx
 */
async function approveTipDistribution(tenantId, distributionId, ctx = {}) {
  const { withTransaction } = db();

  const distribution = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [distributionId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("TIP_DISTRIBUTION_NOT_FOUND", "Tip distribution not found");
    if (row.status !== "draft") {
      throw AppError.conflict(
        "TIP_DISTRIBUTION_NOT_DRAFT",
        `The tip pool is already ${row.status}`
      );
    }
    await conn.query(
      `UPDATE tip_distributions SET status = 'approved' WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    { action: audit().ACTIONS.APPROVAL, entity: "tip_distribution", entity_id: distributionId, summary: "Tip pool approved" },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("tip.distribution_approved", {
    tenant_id: tenantId,
    distribution_id: distributionId,
  });

  return getTipDistribution(tenantId, distributionId);
}

/**
 * Mark a tip pool as paid.
 * @param {number} tenantId
 * @param {number} distributionId
 * @param {object} ctx
 */
async function markTipDistributionPaid(tenantId, distributionId, ctx = {}) {
  const { withTransaction } = db();

  const distribution = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [distributionId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("TIP_DISTRIBUTION_NOT_FOUND", "Tip distribution not found");
    if (row.status !== "approved") {
      throw AppError.conflict(
        "TIP_DISTRIBUTION_NOT_APPROVED",
        `The tip pool must be approved first (current status: ${row.status})`
      );
    }
    await conn.query(
      `UPDATE tip_distributions SET status = 'paid' WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    await conn.query(
      `UPDATE tip_distribution_entries SET paid_at = NOW()
        WHERE tip_distribution_id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    { action: audit().ACTIONS.PAYMENT, entity: "tip_distribution", entity_id: distributionId, summary: "Tip pool paid" },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("tip.distribution_paid", {
    tenant_id: tenantId,
    distribution_id: distributionId,
  });

  return getTipDistribution(tenantId, distributionId);
}

/**
 * Write an audit entry without breaking the business operation.
 */
async function auditSafe(entry, ctx) {
  try {
    await audit().record(entry, ctx);
  } catch (error) {
    /* audit must not break the operation */
  }
}

module.exports = {
  TIP_DISTRIBUTION_STATUSES,
  // pure
  splitTipPool,
  shapeDistribution,
  // db
  listTipDistributions,
  getTipDistribution,
  getTipsByEmployee,
  createTipDistribution,
  approveTipDistribution,
  markTipDistributionPaid,
};
