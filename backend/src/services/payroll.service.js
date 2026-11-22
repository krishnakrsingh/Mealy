/**
 * Payroll.
 *
 * A payroll run covers a period. It is created as a draft, processed (which
 * computes one `payroll_slips` row per employee from the attendance, the pay
 * profile, the tips and the manual adjustments) and then approved and paid.
 *
 * All the money is computed in integer minor units and only converted to the
 * DECIMAL columns at the persistence boundary.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

/**
 * Pure payroll helpers live in ./payroll/pure (Facade split, no logic change).
 */
const {
  RUN_STATUSES,
  SLIP_STATUSES,
  ADJUSTMENT_KINDS,
  PAID_DAY_STATUSES,
  computePayrollSlip,
  sumSlips,
  buildFallbackProfile,
  shapeSlip,
  shapeRun,
  validatePayrollPeriod,
  assertRunProcessable,
  assertRunApprovable,
  assertRunCancellable,
  validateAdjustment,
  computeAdjustmentTotals,
} = require("./payroll/pure");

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

let _payProfile = null;
function payProfiles() {
  if (!_payProfile) _payProfile = require("./pay_profile.service");
  return _payProfile;
}

/**
 * The currency of a tenant (taken from the outlet of the run).
 * @param {number} tenantId
 * @param {number|null} outletId
 * @returns {Promise<string>}
 */
async function resolveCurrency(tenantId, outletId) {
  const { queryOne } = db();
  if (outletId) {
    const row = await queryOne(
      `SELECT currency FROM outlets WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [outletId, tenantId]
    );
    if (row && row.currency) return row.currency;
  }
  const fallback = await queryOne(
    `SELECT currency FROM outlets WHERE tenant_id = ? ORDER BY is_default DESC, id ASC LIMIT 1`,
    [tenantId]
  );
  return (fallback && fallback.currency) || "INR";
}

/* ========================================================================== */
/* Runs                                                                        */
/* ========================================================================== */

/**
 * List the payroll runs of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { status, page, perPage }
 */
async function listPayrollRuns(tenantId, filters = {}) {
  const { query } = db();
  const page = Math.max(1, Number(filters.page) || 1);
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage) || 50));

  const where = ["pr.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("pr.status = ?");
    params.push(filters.status);
  }

  const rows = await query(
    `SELECT pr.* FROM payroll_runs pr WHERE ${where.join(" AND ")} ORDER BY pr.id DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  const countRows = await query(
    `SELECT COUNT(*) AS total FROM payroll_runs pr WHERE ${where.join(" AND ")}`,
    params
  );

  const currency = await resolveCurrency(tenantId, rows[0] ? rows[0].outlet_id : null);

  return {
    rows: rows.map((row) => shapeRun(row, row.currency || currency)),
    pagination: {
      page,
      perPage,
      total: Number(countRows[0]?.total || 0),
      pages: Math.ceil(Number(countRows[0]?.total || 0) / perPage),
    },
  };
}

/**
 * Create a payroll run (always as a draft).
 * @param {number} tenantId
 * @param {object} payload { period_start, period_end, outlet_id, notes }
 * @param {object} ctx
 */
async function createPayrollRun(tenantId, payload = {}, ctx = {}) {
  const { withTransaction } = db();
  const { periodStart, periodEnd } = validatePayrollPeriod(payload);

  const currency = await resolveCurrency(tenantId, payload.outlet_id || null);

  const runId = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO payroll_runs (tenant_id, outlet_id, period_start, period_end, status, notes, currency)
       VALUES (?, ?, ?, ?, 'draft', ?, ?)`,
      [tenantId, payload.outlet_id || null, periodStart, periodEnd, payload.notes || null, currency]
    );
    return insert.insertId;
  });

  await auditSafe(
    {
      action: audit().ACTIONS.CREATE,
      entity: "payroll_run",
      entity_id: runId,
      summary: `Payroll run ${periodStart} → ${periodEnd} created`,
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("payroll.run_created", { tenant_id: tenantId, payroll_run_id: runId });
  return getPayrollRun(tenantId, runId);
}

/**
 * One payroll run of a tenant.
 * @param {number} tenantId
 * @param {number} runId
 */
async function getPayrollRun(tenantId, runId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [runId, tenantId]
  );
  if (!row) throw AppError.notFound("PAYROLL_RUN_NOT_FOUND", "Payroll run not found");
  return shapeRun(row, row.currency || "INR");
}

/**
 * The slips of a payroll run.
 * @param {number} tenantId
 * @param {number} runId
 */
async function listPayrollSlips(tenantId, runId) {
  const { query } = db();
  const run = await queryOneRun(tenantId, runId);
  const rows = await query(
    `SELECT ps.*, e.full_name AS employee_name, e.employee_code, e.username AS employee_username,
            d.name AS department_name
       FROM payroll_slips ps
       JOIN employees e ON e.id = ps.employee_id AND e.tenant_id = ps.tenant_id
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
      WHERE ps.payroll_run_id = ? AND ps.tenant_id = ?
      ORDER BY e.full_name ASC`,
    [runId, tenantId]
  );
  return rows.map((row) => shapeSlip(row, run.currency || "INR"));
}

/**
 * Helper: read the run header (tenant scoped).
 */
async function queryOneRun(tenantId, runId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [runId, tenantId]
  );
  if (!row) throw AppError.notFound("PAYROLL_RUN_NOT_FOUND", "Payroll run not found");
  return row;
}

/**
 * One payslip.
 * @param {number} tenantId
 * @param {number} slipId
 */
async function getPayrollSlip(tenantId, slipId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT ps.*, e.full_name AS employee_name, e.employee_code
       FROM payroll_slips ps
       JOIN employees e ON e.id = ps.employee_id AND e.tenant_id = ps.tenant_id
      WHERE ps.id = ? AND ps.tenant_id = ?
      LIMIT 1`,
    [slipId, tenantId]
  );
  if (!row) throw AppError.notFound("PAYROLL_SLIP_NOT_FOUND", "Payslip not found");
  const currency = await resolveCurrency(tenantId, null);
  return shapeSlip(row, currency);
}

/**
 * Process a payroll run: compute one slip per employee.
 *
 * @param {number} tenantId
 * @param {number} runId
 * @param {object} ctx
 */
async function processPayrollRun(tenantId, runId, ctx = {}) {
  const { withTransaction, query } = db();

  const run = await queryOneRun(tenantId, runId);
  assertRunProcessable(run.status);

  const currency = run.currency || (await resolveCurrency(tenantId, run.outlet_id));

  const employees = await query(
    `SELECT e.*, d.name AS department_name
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
      WHERE e.tenant_id = ? AND e.status NOT IN ('terminated', 'resigned')
      ORDER BY e.id ASC`,
    [tenantId]
  );

  const attendanceRows = await query(
    `SELECT employee_id,
            COALESCE(SUM(worked_minutes), 0) AS worked_minutes,
            COALESCE(SUM(overtime_minutes), 0) AS overtime_minutes,
            COUNT(DISTINCT CASE WHEN status IN ('present','late','half_day') THEN attendance_date END) AS pay_days
       FROM attendance_entries
      WHERE tenant_id = ? AND attendance_date BETWEEN ? AND ?
      GROUP BY employee_id`,
    [tenantId, run.period_start, run.period_end]
  );

  const shiftRows = await query(
    `SELECT employee_id, COUNT(*) AS shift_count
       FROM employee_shifts
      WHERE tenant_id = ? AND shift_date BETWEEN ? AND ?
      GROUP BY employee_id`,
    [tenantId, run.period_start, run.period_end]
  );

  const tipRows = await query(
    `SELECT tde.employee_id, COALESCE(SUM(tde.amount), 0) AS tip_total
       FROM tip_distribution_entries tde
       JOIN tip_distributions td
         ON td.id = tde.tip_distribution_id AND td.tenant_id = tde.tenant_id
      WHERE tde.tenant_id = ? AND td.business_date BETWEEN ? AND ?
        AND td.status IN ('approved', 'paid')
      GROUP BY tde.employee_id`,
    [tenantId, run.period_start, run.period_end]
  );

  const attendanceBy = new Map(attendanceRows.map((r) => [Number(r.employee_id), r]));
  const shiftsBy = new Map(shiftRows.map((r) => [Number(r.employee_id), r]));
  const tipsBy = new Map(tipRows.map((r) => [Number(r.employee_id), r]));

  // One query for every employee's effective profile instead of one (or two)
  // queries per employee inside the loop below.
  const effectiveProfiles = await payProfiles().getEffectiveProfiles(
    tenantId,
    employees.map((e) => e.id)
  );

  const slips = [];
  const skipped = [];

  for (const employee of employees) {
    const attendance = attendanceBy.get(Number(employee.id));
    const workedMinutes = Number(attendance?.worked_minutes || 0);
    const overtimeMinutes = Number(attendance?.overtime_minutes || 0);
    const payDays = Number(attendance?.pay_days || 0);
    const shiftCount = Number(shiftsBy.get(Number(employee.id))?.shift_count || 0);
    const tipMinor = money.toMinor(tipsBy.get(Number(employee.id))?.tip_total || 0, currency);

    if (!payDays && !workedMinutes && !tipMinor && !shiftCount) {
      skipped.push({ employee_id: employee.id, reason: "NO_ACTIVITY" });
      continue;
    }

    let profile = effectiveProfiles.get(Number(employee.id));
    if (!profile) {
      const fallback = buildFallbackProfile(employee);
      if (!fallback) {
        skipped.push({ employee_id: employee.id, reason: "NO_PAY_PROFILE" });
        continue;
      }
      profile = fallback;
    }

    const computed = computePayrollSlip({
      profile,
      workedMinutes,
      overtimeMinutes,
      payDays,
      shiftCount,
      tipMinor,
      currency,
    });

    slips.push({ employee, computed });
  }

  const totals = sumSlips(slips.map((s) => s.computed));

  /* the run is marked as processing while the slips are computed */
  await query(
    `UPDATE payroll_runs SET status = 'processing' WHERE id = ? AND tenant_id = ?`,
    [runId, tenantId]
  );

  await withTransaction(async (conn) => {
    await conn.query(
      `DELETE FROM payroll_slips WHERE payroll_run_id = ? AND tenant_id = ? AND status = 'draft'`,
      [runId, tenantId]
    );

    // Batch all slips into multi-row INSERTs instead of one INSERT per slip
    // (N+1). Chunk to stay within placeholder / packet-size limits.
    if (slips.length) {
      const columns =
        `payroll_run_id, employee_id, tenant_id, worked_minutes, overtime_minutes, pay_days, ` +
        `gross_amount, basic_amount, overtime_amount, bonus_amount, tip_amount, deduction_amount, ` +
        `net_amount, breakdown, pay_type, pay_rate, status`;
      const updateClause =
        `worked_minutes = VALUES(worked_minutes), ` +
        `overtime_minutes = VALUES(overtime_minutes), ` +
        `pay_days = VALUES(pay_days), ` +
        `gross_amount = VALUES(gross_amount), ` +
        `basic_amount = VALUES(basic_amount), ` +
        `overtime_amount = VALUES(overtime_amount), ` +
        `bonus_amount = VALUES(bonus_amount), ` +
        `tip_amount = VALUES(tip_amount), ` +
        `deduction_amount = VALUES(deduction_amount), ` +
        `net_amount = VALUES(net_amount), ` +
        `breakdown = VALUES(breakdown), ` +
        `pay_type = VALUES(pay_type), ` +
        `pay_rate = VALUES(pay_rate)`;

      const toValues = ({ employee, computed }) => [
        runId,
        employee.id,
        tenantId,
        computed.worked_minutes,
        computed.overtime_minutes,
        computed.pay_days,
        money.toMajor(computed.gross_minor, currency),
        money.toMajor(computed.basic_minor, currency),
        money.toMajor(computed.overtime_minor, currency),
        money.toMajor(computed.bonus_minor, currency),
        money.toMajor(computed.tip_minor, currency),
        money.toMajor(computed.deduction_minor, currency),
        money.toMajor(computed.net_minor, currency),
        JSON.stringify(computed.breakdown),
        computed.pay_type,
        computed.pay_rate,
      ];

      const CHUNK = 500;
      for (let i = 0; i < slips.length; i += CHUNK) {
        const batch = slips.slice(i, i + CHUNK);
        const rowSql = batch.map(() => `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`);
        const params = [];
        for (const slip of batch) params.push(...toValues(slip));
        await conn.query(
          `INSERT INTO payroll_slips (${columns}) VALUES ${rowSql.join(", ")}
           ON DUPLICATE KEY UPDATE ${updateClause}`,
          params
        );
      }
    }

    await conn.query(
      `UPDATE payroll_runs
          SET status = 'completed', employee_count = ?, gross_total = ?, deduction_total = ?,
              net_total = ?, processed_by = ?, processed_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [
        slips.length,
        money.toMajor(totals.gross_minor, currency),
        money.toMajor(totals.deduction_minor, currency),
        money.toMajor(totals.net_minor, currency),
        ctx.username || null,
        runId,
        tenantId,
      ]
    );
  });

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "payroll_run",
      entity_id: runId,
      summary: `Payroll run processed (${slips.length} slips)`,
      after: {
        gross_minor: totals.gross_minor,
        deduction_minor: totals.deduction_minor,
        net_minor: totals.net_minor,
      },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("payroll.run_processed", {
    tenant_id: tenantId,
    payroll_run_id: runId,
    slips: slips.length,
    net_minor: totals.net_minor,
  });

  return {
    run: await getPayrollRun(tenantId, runId),
    slips: slips.length,
    skipped,
    totals,
  };
}

/**
 * Approve a payroll run: every draft slip becomes approved.
 * @param {number} tenantId
 * @param {number} runId
 * @param {object} ctx
 */
async function approvePayrollRun(tenantId, runId, ctx = {}) {
  const { withTransaction } = db();

  const run = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [runId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("PAYROLL_RUN_NOT_FOUND", "Payroll run not found");
    assertRunApprovable(row.status);
    await conn.query(
      `UPDATE payroll_slips SET status = 'approved'
        WHERE payroll_run_id = ? AND tenant_id = ? AND status = 'draft'`,
      [runId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ?`,
      [runId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    { action: audit().ACTIONS.APPROVAL, entity: "payroll_run", entity_id: runId, summary: "Payroll run approved" },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("payroll.run_approved", { tenant_id: tenantId, payroll_run_id: runId });
  return shapeRun(run, run.currency || "INR");
}

/**
 * Mark a payroll run as paid: every approved slip becomes paid.
 * @param {number} tenantId
 * @param {number} runId
 * @param {object} ctx
 */
async function markPayrollRunPaid(tenantId, runId, ctx = {}) {
  const { withTransaction } = db();

  const run = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [runId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("PAYROLL_RUN_NOT_FOUND", "Payroll run not found");

    const pending = await conn.query(
      `SELECT COUNT(*) AS total FROM payroll_slips
        WHERE payroll_run_id = ? AND tenant_id = ? AND status = 'draft'`,
      [runId, tenantId]
    );
    if (Number(pending[0]?.total || 0) > 0) {
      throw AppError.conflict(
        "PAYROLL_RUN_NOT_APPROVED",
        "Every payslip must be approved before the run can be paid"
      );
    }

    await conn.query(
      `UPDATE payroll_slips SET status = 'paid'
        WHERE payroll_run_id = ? AND tenant_id = ? AND status = 'approved'`,
      [runId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ?`,
      [runId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    { action: audit().ACTIONS.PAYMENT, entity: "payroll_run", entity_id: runId, summary: "Payroll run paid" },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  events().emit("payroll.run_paid", { tenant_id: tenantId, payroll_run_id: runId });
  return shapeRun(run, run.currency || "INR");
}

/**
 * Cancel a payroll run.
 * @param {number} tenantId
 * @param {number} runId
 * @param {object} ctx
 */
async function cancelPayrollRun(tenantId, runId, ctx = {}) {
  const { withTransaction } = db();

  const run = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [runId, tenantId]
    );
    const row = rows[0] && rows[0][0];
    if (!row) throw AppError.notFound("PAYROLL_RUN_NOT_FOUND", "Payroll run not found");
    assertRunCancellable(row.status);
    await conn.query(
      `UPDATE payroll_runs SET status = 'cancelled' WHERE id = ? AND tenant_id = ?`,
      [runId, tenantId]
    );
    const [updated] = await conn.query(
      `SELECT * FROM payroll_runs WHERE id = ? AND tenant_id = ?`,
      [runId, tenantId]
    );
    return updated[0];
  });

  await auditSafe(
    { action: audit().ACTIONS.UPDATE, entity: "payroll_run", entity_id: runId, summary: "Payroll run cancelled" },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );
  return shapeRun(run, run.currency || "INR");
}

/**
 * Add a manual bonus or deduction to a payslip and recompute it.
 *
 * @param {number} tenantId
 * @param {number} slipId
 * @param {object} payload { kind, amount, note }
 * @param {object} ctx
 */
async function addPayrollAdjustment(tenantId, slipId, payload = {}, ctx = {}) {
  const { withTransaction } = db();
  const { kind, amountMajor } = validateAdjustment(payload);

  const result = await withTransaction(async (conn) => {
    const rows = await conn.query(
      `SELECT * FROM payroll_slips WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [slipId, tenantId]
    );
    const slip = rows[0] && rows[0][0];
    if (!slip) throw AppError.notFound("PAYROLL_SLIP_NOT_FOUND", "Payslip not found");
    if (slip.status === "paid") {
      throw AppError.conflict("PAYROLL_SLIP_PAID", "A paid payslip cannot be adjusted");
    }

    const runRows = await conn.query(
      `SELECT currency FROM payroll_runs WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [slip.payroll_run_id, tenantId]
    );
    const currency = (runRows[0] && runRows[0][0] && runRows[0][0].currency) || "INR";
    const amountMinor = money.toMinor(amountMajor, currency);

    const [insert] = await conn.query(
      `INSERT INTO payroll_adjustments
         (tenant_id, payroll_run_id, payroll_slip_id, employee_id, kind, amount, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        slip.payroll_run_id,
        slip.id,
        slip.employee_id,
        kind,
        money.toMajor(amountMinor, currency),
        payload.note || null,
        ctx.username || null,
      ]
    );

    const adjustmentRows = await conn.query(
      `SELECT kind, amount FROM payroll_adjustments WHERE payroll_slip_id = ? AND tenant_id = ?`,
      [slip.id, tenantId]
    );

    const { bonusMinor, deductionMinor, grossMinor, netMinor, breakdown: nextBreakdown } =
      computeAdjustmentTotals(adjustmentRows[0], slip, currency);

    await conn.query(
      `UPDATE payroll_slips
          SET bonus_amount = ?, deduction_amount = ?, gross_amount = ?, net_amount = ?, breakdown = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        money.toMajor(bonusMinor, currency),
        money.toMajor(deductionMinor, currency),
        money.toMajor(grossMinor, currency),
        money.toMajor(netMinor, currency),
        JSON.stringify(nextBreakdown),
        slip.id,
        tenantId,
      ]
    );

    const [updated] = await conn.query(
      `SELECT * FROM payroll_slips WHERE id = ? AND tenant_id = ?`,
      [slip.id, tenantId]
    );
    return { adjustment_id: insert.insertId, slip: updated[0], amount_minor: amountMinor, currency };
  });

  await auditSafe(
    {
      action: audit().ACTIONS.UPDATE,
      entity: "payroll_slip",
      entity_id: slipId,
      summary: `Payroll adjustment (${kind}) added`,
      after: { kind, amount_minor: result.amount_minor },
    },
    { tenant_id: tenantId, username: ctx.username, role: ctx.role }
  );

  return shapeSlip(result.slip, result.currency);
}

/**
 * The payslips of one employee (self service).
 * @param {number} tenantId
 * @param {number} employeeId
 */
async function listEmployeeSlips(tenantId, employeeId) {
  const { query } = db();
  const rows = await query(
    `SELECT ps.*, pr.period_start, pr.period_end, pr.status AS run_status
       FROM payroll_slips ps
       JOIN payroll_runs pr ON pr.id = ps.payroll_run_id AND pr.tenant_id = ps.tenant_id
      WHERE ps.tenant_id = ? AND ps.employee_id = ?
      ORDER BY pr.period_start DESC, ps.id DESC`,
    [tenantId, employeeId]
  );
  const currency = await resolveCurrency(tenantId, null);
  return rows.map((row) => shapeSlip(row, currency));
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
  RUN_STATUSES,
  SLIP_STATUSES,
  ADJUSTMENT_KINDS,
  PAID_DAY_STATUSES,
  // pure
  computePayrollSlip,
  sumSlips,
  buildFallbackProfile,
  shapeSlip,
  shapeRun,
  // db
  listPayrollRuns,
  createPayrollRun,
  getPayrollRun,
  listPayrollSlips,
  getPayrollSlip,
  processPayrollRun,
  approvePayrollRun,
  markPayrollRunPaid,
  cancelPayrollRun,
  addPayrollAdjustment,
  listEmployeeSlips,
  resolveCurrency,
};
