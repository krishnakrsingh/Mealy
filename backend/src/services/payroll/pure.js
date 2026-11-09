"use strict";
/**
 * Pure payroll helpers (no DB access).
 * Moved verbatim from ../payroll.service.js (Facade split).
 * No logic change.
 *
 * Contains: status constants, payslip calculation, slip totals,
 * fallback pay-profile derivation, slip/run shaping, and the pure
 * date-math + status guards used by the DB operations.
 */
const { AppError } = require("../../utils/errors");
const money = require("../../utils/money");

const RUN_STATUSES = Object.freeze(["draft", "processing", "completed", "cancelled"]);
const SLIP_STATUSES = Object.freeze(["draft", "approved", "paid"]);
const ADJUSTMENT_KINDS = Object.freeze(["bonus", "deduction"]);

/** The attendance statuses that count as a paid day. */
const PAID_DAY_STATUSES = Object.freeze(["present", "late", "half_day"]);

/* ========================================================================== */
/* Payslip calculation                                                         */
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

/* ========================================================================== */
/* Date math + status guards (pure)                                            */
/* ========================================================================== */

/**
 * Validate the period of a payroll run. Pure date math — throws on bad input.
 * @param {object} payload { period_start, period_end }
 * @returns {{ periodStart: string, periodEnd: string }}
 */
function validatePayrollPeriod(payload = {}) {
  const periodStart = String(payload.period_start || "").trim();
  const periodEnd = String(payload.period_end || "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd)) {
    throw AppError.badRequest("INVALID_DATE", "period_start and period_end must be ISO dates");
  }
  if (periodEnd < periodStart) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "period_end cannot be before period_start");
  }
  return { periodStart, periodEnd };
}

/**
 * A run can be processed only while it is a draft or already processing.
 * @param {string} status
 */
function assertRunProcessable(status) {
  if (!["draft", "processing"].includes(status)) {
    throw AppError.conflict(
      "PAYROLL_RUN_NOT_PROCESSABLE",
      `A ${status} payroll run cannot be processed`
    );
  }
}

/**
 * A run can be approved only after processing has completed it.
 * @param {string} status
 */
function assertRunApprovable(status) {
  if (status !== "completed") {
    throw AppError.conflict(
      "PAYROLL_RUN_NOT_COMPLETED",
      "Only a processed payroll run can be approved"
    );
  }
}

/**
 * A processed (completed) run is locked: it cannot be cancelled.
 * @param {string} status
 */
function assertRunCancellable(status) {
  if (status === "paid" || status === "completed") {
    throw AppError.conflict("PAYROLL_RUN_LOCKED", "A processed payroll run cannot be cancelled");
  }
}

/**
 * Validate one manual adjustment payload (kind + amount).
 * @param {object} payload { kind, amount }
 * @returns {{ kind: string, amountMajor: number }}
 */
function validateAdjustment(payload = {}) {
  const kind = String(payload.kind || "bonus").toLowerCase();
  if (!ADJUSTMENT_KINDS.includes(kind)) {
    throw AppError.badRequest("INVALID_ADJUSTMENT_KIND", "kind must be bonus or deduction");
  }
  const amountMajor = Number(payload.amount);
  if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The adjustment amount must be greater than zero");
  }
  return { kind, amountMajor };
}

/**
 * Recompute the bonus/deduction/gross/net minors of a slip after an
 * adjustment. Pure: rows are `{ kind, amount }` adjustment rows.
 * @param {Array} adjustmentRows
 * @param {object} slip the persisted slip row (basic/overtime/tip amounts)
 * @param {string} currency
 * @returns {object}
 */
function computeAdjustmentTotals(adjustmentRows = [], slip = {}, currency = "INR") {
  const bonus = (adjustmentRows || []).filter((r) => r.kind === "bonus");
  const deductions = (adjustmentRows || []).filter((r) => r.kind === "deduction");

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

  const breakdown = [
    { code: "basic", label: "Basic", amount_minor: basicMinor },
    { code: "overtime", label: "Overtime", amount_minor: overtimeMinor },
    { code: "bonus", label: "Bonus", amount_minor: bonusMinor },
    { code: "tips", label: "Tips", amount_minor: tipMinor },
    { code: "deduction", label: "Deductions", amount_minor: -deductionMinor },
  ];

  return { bonusMinor, deductionMinor, grossMinor, netMinor, breakdown };
}

module.exports = {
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
};
