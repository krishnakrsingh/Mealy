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

const RUN_STATUSES = Object.freeze(["draft", "processing", "completed", "cancelled"]);
const SLIP_STATUSES = Object.freeze(["draft", "approved", "paid"]);
const ADJUSTMENT_KINDS = Object.freeze(["bonus", "deduction"]);

/** The attendance statuses that count as a paid day. */
const PAID_DAY_STATUSES = Object.freeze(["present", "late", "half_day"]);

/* ========================================================================== */
/* Pure helpers                                                                */
/* ========================================================================== */

/**
 * Compute one payslip.
 *
 * @param {object} input
 * @param {object} input.profile the pay profile (pay_type, rate, …)
 * @param {number} [input.workedMinutes]
 * @param {number} [input.overtimeMinutes]
 * @param {number} [input.payDays]
 * @param {number} [input.shiftCount]
 * @param {number} [input.coverCount]
 * @param {number} [input.commissionBaseMinor]
 * @param {number} [input.tipMinor]
 * @param {Array} [input.adjustments] [{ kind, amount_minor, note }]
 * @param {string} [input.currency]
 * @returns {object}
 */
function computePayrollSlip(input = {}) {
  const {
    profile = {},
    workedMinutes = 0,
    overtimeMinutes = 0,
    payDays = 0,
    shiftCount = 0,
    coverCount = 0,
    commissionBaseMinor = 0,
    tipMinor = 0,
    adjustments = [],
    currency = "INR",
  } = input;

  const payType = profile.pay_type || "hourly";
  const rate = Number(profile.rate || 0);
  const rateMinor = money.toMinor(rate, currency);
  const workingDays = Number(profile.working_days_per_month) || 26;
  const workingHoursPerDay = Number(profile.working_hours_per_day) || 8;
  const multiplier = Number(profile.overtime_multiplier) || 1.5;

  const workedHours = Math.max(0, Number(workedMinutes) || 0) / 60;
  const overtimeHours = Math.max(0, Number(overtimeMinutes) || 0) / 60;
  const days = Math.max(0, Number(payDays) || 0);
  const shifts = Math.max(0, Number(shiftCount) || 0);
  const covers = Math.max(0, Number(coverCount) || 0);

  let basicMinor = 0;
  let paidHours = 0;

  switch (payType) {
    case "hourly":
      basicMinor = Math.round(workedHours * rateMinor);
      paidHours = workedHours;
      break;
    case "daily":
      basicMinor = Math.round(days * rateMinor);
      paidHours = days * workingHoursPerDay;
      break;
    case "monthly":
      basicMinor = Math.round((days / workingDays) * rateMinor);
      paidHours = days * workingHoursPerDay;
      break;
    case "weekly": {
      const weeks = workingDays / 7;
      basicMinor = Math.round((days / weeks) * rateMinor);
      paidHours = days * workingHoursPerDay;
      break;
    }
    case "per_shift":
      basicMinor = Math.round(shifts * rateMinor);
      paidHours = shifts * workingHoursPerDay;
      break;
    case "per_cover":
      basicMinor = Math.round(covers * rateMinor);
      paidHours = covers * workingHoursPerDay;
      break;
    case "commission":
      basicMinor = money.percentOf(Number(commissionBaseMinor) || 0, rate);
      paidHours = days * workingHoursPerDay;
      break;
    default:
      basicMinor = 0;
      paidHours = 0;
  }

  const hourlyEquivalent = paidHours > 0 ? basicMinor / paidHours : 0;
  const overtimeMinor = Math.round(overtimeHours * hourlyEquivalent * multiplier);

  let bonusMinor = 0;
  let deductionMinor = 0;
  for (const adjustment of adjustments || []) {
    const amount = Math.max(
      0,
      Math.round(Number(adjustment.amount_minor ?? adjustment.amount ?? 0) || 0)
    );
    if (adjustment.kind === "deduction") deductionMinor += amount;
    else bonusMinor += amount;
  }

  const tips = Math.max(0, Math.round(Number(tipMinor) || 0));
  const grossMinor = basicMinor + overtimeMinor + bonusMinor + tips;
  const netMinor = grossMinor - deductionMinor;

  const breakdown = [
    { code: "basic", label: "Basic", amount_minor: basicMinor },
    { code: "overtime", label: "Overtime", amount_minor: overtimeMinor },
    { code: "bonus", label: "Bonus", amount_minor: bonusMinor },
    { code: "tips", label: "Tips", amount_minor: tips },
    { code: "deduction", label: "Deductions", amount_minor: -deductionMinor },
  ];

  return {
    pay_type: payType,
    pay_rate: rate,
    worked_minutes: Math.max(0, Math.round(Number(workedMinutes) || 0)),
    overtime_minutes: Math.max(0, Math.round(Number(overtimeMinutes) || 0)),
    pay_days: Math.round(days * 100) / 100,
    basic_minor: basicMinor,
    overtime_minor: overtimeMinor,
    bonus_minor: bonusMinor,
    tip_minor: tips,
    deduction_minor: deductionMinor,
    gross_minor: grossMinor,
    net_minor: netMinor,
    breakdown,
  };
}

/**
 * The totals of a set of slips.
 * @param {Array} slips
 * @returns {object}
 */
function sumSlips(slips = []) {
  const totals = {
    gross_minor: 0,
    basic_minor: 0,
    overtime_minor: 0,
    bonus_minor: 0,
    tip_minor: 0,
    deduction_minor: 0,
    net_minor: 0,
  };
  for (const slip of slips) {
    totals.gross_minor += Number(slip.gross_minor || 0);
    totals.basic_minor += Number(slip.basic_minor || 0);
    totals.overtime_minor += Number(slip.overtime_minor || 0);
    totals.bonus_minor += Number(slip.bonus_minor || 0);
    totals.tip_minor += Number(slip.tip_minor || 0);
    totals.deduction_minor += Number(slip.deduction_minor || 0);
    totals.net_minor += Number(slip.net_minor || 0);
  }
  return totals;
}

/* ========================================================================== */
/* DB helpers                                                                  */
/* ========================================================================== */

/**
 * Shape a payroll slip for the API.
 * @param {object} row
 */
function shapeSlip(row, currency = "INR") {
  if (!row) return null;
  const shaped = { ...row };
  for (const key of [
    "gross_amount",
    "basic_amount",
    "overtime_amount",
    "bonus_amount",
    "tip_amount",
    "deduction_amount",
    "net_amount",
  ]) {
    if (shaped[key] === undefined) continue;
    const minor = money.toMinor(shaped[key], currency);
    shaped[`${key}_minor`] = minor;
    shaped[`${key}_formatted`] = money.format(minor, currency);
  }
  shaped.worked_minutes = Number(shaped.worked_minutes || 0);
  shaped.overtime_minutes = Number(shaped.overtime_minutes || 0);
  shaped.pay_days = Number(shaped.pay_days || 0);
  if (typeof shaped.breakdown === "string") {
    try {
      shaped.breakdown = JSON.parse(shaped.breakdown);
    } catch (error) {
      shaped.breakdown = [];
    }
  }
  return shaped;
}

/**
 * Shape a payroll run for the API.
 * @param {object} row
 */
function shapeRun(row, currency = "INR") {
  if (!row) return null;
  const shaped = { ...row };
  for (const key of ["gross_total", "deduction_total", "net_total"]) {
    const minor = money.toMinor(shaped[key] || 0, currency);
    shaped[`${key}_minor`] = minor;
    shaped[`${key}_formatted`] = money.format(minor, currency);
  }
  shaped.employee_count = Number(shaped.employee_count || 0);
  return shaped;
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
  const periodStart = String(payload.period_start || "").trim();
  const periodEnd = String(payload.period_end || "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
    throw AppError.badRequest("INVALID_DATE", "period_start and period_end must be ISO dates");
  }
  if (periodEnd < periodStart) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "period_end cannot be before period_start");
  }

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
  if (!["draft", "processing"].includes(run.status)) {
    throw AppError.conflict(
      "PAYROLL_RUN_NOT_PROCESSABLE",
      `A ${run.status} payroll run cannot be processed`
    );
  }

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

    let profile = await payProfiles().getEffectiveProfile(tenantId, employee.id);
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

    for (const { employee, computed } of slips) {
      await conn.query(
        `INSERT INTO payroll_slips
           (payroll_run_id, employee_id, tenant_id, worked_minutes, overtime_minutes, pay_days,
            gross_amount, basic_amount, overtime_amount, bonus_amount, tip_amount, deduction_amount,
            net_amount, breakdown, pay_type, pay_rate, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
         ON DUPLICATE KEY UPDATE
            worked_minutes = VALUES(worked_minutes),
            overtime_minutes = VALUES(overtime_minutes),
            pay_days = VALUES(pay_days),
            gross_amount = VALUES(gross_amount),
            basic_amount = VALUES(basic_amount),
            overtime_amount = VALUES(overtime_amount),
            bonus_amount = VALUES(bonus_amount),
            tip_amount = VALUES(tip_amount),
            deduction_amount = VALUES(deduction_amount),
            net_amount = VALUES(net_amount),
            breakdown = VALUES(breakdown),
            pay_type = VALUES(pay_type),
            pay_rate = VALUES(pay_rate)`,
        [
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
        ]
      );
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
 * Build a pay profile out of the employee record when no profile exists.
 * @param {object} employee
 * @returns {object|null}
 */
function buildFallbackProfile(employee) {
  const monthly = Number(employee.monthly_salary || 0);
  const hourly = Number(employee.hourly_rate || 0);
  if (monthly > 0) {
    return {
      id: null,
      name: "Derived monthly salary",
      pay_type: "monthly",
      rate: monthly,
      overtime_multiplier: 1.5,
      working_days_per_month: 26,
      working_hours_per_day: 8,
      is_active: 1,
    };
  }
  if (hourly > 0) {
    return {
      id: null,
      name: "Derived hourly rate",
      pay_type: "hourly",
      rate: hourly,
      overtime_multiplier: 1.5,
      working_days_per_month: 26,
      working_hours_per_day: 8,
      is_active: 1,
    };
  }
  return null;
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
    if (row.status !== "completed") {
      throw AppError.conflict(
        "PAYROLL_RUN_NOT_COMPLETED",
        "Only a processed payroll run can be approved"
      );
    }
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
    if (row.status === "paid" || row.status === "completed") {
      throw AppError.conflict("PAYROLL_RUN_LOCKED", "A processed payroll run cannot be cancelled");
    }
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
  const kind = String(payload.kind || "bonus").toLowerCase();
  if (!ADJUSTMENT_KINDS.includes(kind)) {
    throw AppError.badRequest("INVALID_ADJUSTMENT_KIND", "kind must be bonus or deduction");
  }
  const amountMajor = Number(payload.amount);
  if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The adjustment amount must be greater than zero");
  }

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

    const bonus = adjustmentRows[0].filter((r) => r.kind === "bonus");
    const deductions = adjustmentRows[0].filter((r) => r.kind === "deduction");

    const bonusMinor = bonus.reduce((sum, r) => sum + money.toMinor(r.amount || 0, currency), 0);
    const deductionMinor = deductions.reduce(
      (sum, r) => sum + money.toMinor(r.amount || 0, currency),
      0
    );

    const basicMinor = money.toMinor(slip.basic_amount || 0, currency);
    const overtimeMinor = money.toMinor(slip.overtime_amount || 0, currency);
    const tipMinor = money.toMinor(slip.tip_amount || 0, currency);
    const grossMinor = basicMinor + overtimeMinor + bonusMinor + tipMinor;
    const netMinor = grossMinor - deductionMinor;

    const nextBreakdown = [
      { code: "basic", label: "Basic", amount_minor: basicMinor },
      { code: "overtime", label: "Overtime", amount_minor: overtimeMinor },
      { code: "bonus", label: "Bonus", amount_minor: bonusMinor },
      { code: "tips", label: "Tips", amount_minor: tipMinor },
      { code: "deduction", label: "Deductions", amount_minor: -deductionMinor },
    ];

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
