/**
 * Labour cost reporting.
 *
 * Answers the questions an owner asks at the end of the month: how much did
 * the team cost, how much of the revenue went to labour, how many hours were
 * worked, how many days were late and what did every department cost.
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

let _payroll = null;
function payroll() {
  if (!_payroll) _payroll = require("./payroll.service");
  return _payroll;
}

let _attendance = null;
function attendance() {
  if (!_attendance) _attendance = require("./attendance.service");
  return _attendance;
}

/* ========================================================================== */
/* Pure helpers                                                                */
/* ========================================================================== */

/**
 * Escape one CSV cell.
 * @param {*} value
 * @returns {string}
 */
function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Build a CSV document from rows and columns.
 *
 * @param {Array} rows
 * @param {Array} columns [{ key, label }]
 * @returns {string}
 */
function toCsv(rows = [], columns = []) {
  const header = columns.map((column) => escapeCsvCell(column.label || column.key)).join(",");
  const body = rows.map((row) =>
    columns.map((column) => escapeCsvCell(row[column.key])).join(",")
  );
  return [header, ...body].join("\n");
}

/**
 * The percentage of `part` in `total`, rounded to two decimals.
 * @param {number} part
 * @param {number} total
 * @returns {number}
 */
function percentageOf(part, total) {
  const amount = Number(part) || 0;
  const base = Number(total) || 0;
  if (!base) return 0;
  return Math.round((amount / base) * 10000) / 100;
}

/**
 * The first and the last day of a month.
 * @param {number} year
 * @param {number} month 1..12
 * @returns {{from: string, to: string}}
 */
function monthRange(year, month) {
  const y = Number(year);
  const m = Number(month);
  const lastDay = new Date(y, m, 0).getDate();
  const pad = (value) => String(value).padStart(2, "0");
  return {
    from: `${y}-${pad(m)}-01`,
    to: `${y}-${pad(m)}-${pad(lastDay)}`,
  };
}

/**
 * The number of working days of a period (Sunday is the weekly off, which
 * matches the 26 working days per month assumption of the pay profiles).
 * @param {string} from `YYYY-MM-DD`
 * @param {string} to `YYYY-MM-DD`
 * @returns {number}
 */
function workingDaysInPeriod(from, to) {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  let count = 0;
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    if (cursor.getDay() !== 0) count += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

/* ========================================================================== */
/* Report                                                                      */
/* ========================================================================== */

/**
 * The labour cost report of a period.
 *
 * @param {number} tenantId
 * @param {object} filters { from, to, outlet_id, department_id }
 */
async function getLabourCostReport(tenantId, filters = {}) {
  const { query } = db();

  const from = filters.from || null;
  const to = filters.to || null;
  if (!from || !to) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "from and to are required");
  }

  const where = ["e.tenant_id = ?", "e.status NOT IN ('terminated','resigned')"];
  const params = [tenantId];
  if (filters.department_id) {
    where.push("e.department_id = ?");
    params.push(filters.department_id);
  }
  if (filters.outlet_id) {
    where.push("(e.outlet_id = ? OR e.outlet_id IS NULL)");
    params.push(filters.outlet_id);
  }

  const employees = await query(
    `SELECT e.id, e.full_name, e.employee_code, e.department_id, e.outlet_id, e.username,
            e.employment_type, e.hourly_rate, e.monthly_salary, e.status,
            d.name AS department_name
       FROM employees e
       LEFT JOIN departments d ON d.id = e.department_id AND d.tenant_id = e.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.full_name ASC`,
    params
  );

  const attendanceRows = await query(
    `SELECT employee_id,
            COALESCE(SUM(worked_minutes), 0) AS worked_minutes,
            COALESCE(SUM(overtime_minutes), 0) AS overtime_minutes,
            COALESCE(SUM(late_minutes), 0) AS late_minutes,
            COUNT(DISTINCT CASE WHEN status IN ('present','late','half_day') THEN attendance_date END) AS pay_days,
            COUNT(DISTINCT CASE WHEN status = 'late' THEN attendance_date END) AS late_days,
            COUNT(DISTINCT CASE WHEN status = 'absent' THEN attendance_date END) AS absent_days,
            COUNT(DISTINCT CASE WHEN status = 'leave' THEN attendance_date END) AS leave_days
       FROM attendance_entries
      WHERE tenant_id = ? AND attendance_date BETWEEN ? AND ?
      GROUP BY employee_id`,
    [tenantId, from, to]
  );

  const shiftRows = await query(
    `SELECT employee_id, COUNT(*) AS shift_count
       FROM employee_shifts
      WHERE tenant_id = ? AND shift_date BETWEEN ? AND ?
      GROUP BY employee_id`,
    [tenantId, from, to]
  );

  const tipRows = await query(
    `SELECT tde.employee_id, COALESCE(SUM(tde.amount), 0) AS tip_total
       FROM tip_distribution_entries tde
       JOIN tip_distributions td
         ON td.id = tde.tip_distribution_id AND td.tenant_id = tde.tenant_id
      WHERE tde.tenant_id = ? AND td.business_date BETWEEN ? AND ?
        AND td.status IN ('approved', 'paid')
      GROUP BY tde.employee_id`,
    [tenantId, from, to]
  );

  const revenueRows = await query(
    `SELECT COALESCE(SUM(inv.total), 0) AS revenue
       FROM invoices inv
       JOIN orders o ON o.invoice_id = inv.id AND o.tenant_id = inv.tenant_id
      WHERE inv.tenant_id = ? AND o.tenant_id = ?
        AND o.status <> 'cancelled' AND o.payment_status = 'paid'
        AND COALESCE(o.business_date, DATE(o.date)) BETWEEN ? AND ?`,
    [tenantId, tenantId, from, to]
  );

  const profileRows = await query(
    `SELECT * FROM pay_profiles WHERE tenant_id = ? AND is_active = 1 ORDER BY id ASC`,
    [tenantId]
  );
  const profiles = profileRows || [];
  const defaultProfile = profiles.find((profile) => profile.employee_id === null) || null;
  const profileByEmployee = new Map();
  for (const profile of profiles) {
    if (profile.employee_id !== null && !profileByEmployee.has(Number(profile.employee_id))) {
      profileByEmployee.set(Number(profile.employee_id), profile);
    }
  }

  const attendanceBy = new Map(attendanceRows.map((row) => [Number(row.employee_id), row]));
  const shiftsBy = new Map(shiftRows.map((row) => [Number(row.employee_id), row]));
  const tipsBy = new Map(tipRows.map((row) => [Number(row.employee_id), row]));

  const currency = await payroll().resolveCurrency(tenantId, filters.outlet_id || null);
  const workingDays = workingDaysInPeriod(from, to);

  const rows = [];
  let labourCostMinor = 0;
  let overtimeCostMinor = 0;
  let tipMinor = 0;
  let workedMinutes = 0;
  let overtimeMinutes = 0;
  let payDays = 0;
  let lateDays = 0;
  let absentDays = 0;
  let leaveDays = 0;

  const departments = new Map();

  for (const employee of employees) {
    const attendance = attendanceBy.get(Number(employee.id));
    const empWorkedMinutes = Number(attendance?.worked_minutes || 0);
    const empOvertimeMinutes = Number(attendance?.overtime_minutes || 0);
    const empPayDays = Number(attendance?.pay_days || 0);
    const shiftCount = Number(shiftsBy.get(Number(employee.id))?.shift_count || 0);
    const empTipMinor = money.toMinor(tipsBy.get(Number(employee.id))?.tip_total || 0, currency);

    const profile =
      profileByEmployee.get(Number(employee.id)) ||
      defaultProfile ||
      payroll().buildFallbackProfile(employee);

    let computed = {
      basic_minor: 0,
      overtime_minor: 0,
      gross_minor: 0,
      net_minor: 0,
      breakdown: [],
    };
    if (profile) {
      computed = payroll().computePayrollSlip({
        profile,
        workedMinutes: empWorkedMinutes,
        overtimeMinutes: empOvertimeMinutes,
        payDays: empPayDays,
        shiftCount,
        tipMinor: empTipMinor,
        currency,
      });
    }

    const totalCostMinor = computed.basic_minor + computed.overtime_minor;

    labourCostMinor += computed.basic_minor;
    overtimeCostMinor += computed.overtime_minor;
    tipMinor += empTipMinor;
    workedMinutes += empWorkedMinutes;
    overtimeMinutes += empOvertimeMinutes;
    payDays += empPayDays;
    lateDays += Number(attendance?.late_days || 0);
    absentDays += Number(attendance?.absent_days || 0);
    leaveDays += Number(attendance?.leave_days || 0);

    const departmentKey = employee.department_id ? Number(employee.department_id) : 0;
    if (!departments.has(departmentKey)) {
      departments.set(departmentKey, {
        department_id: employee.department_id || null,
        department_name: employee.department_name || "Unassigned",
        employees: 0,
        labour_cost_minor: 0,
        overtime_cost_minor: 0,
        tip_minor: 0,
        worked_minutes: 0,
        overtime_minutes: 0,
      });
    }
    const department = departments.get(departmentKey);
    department.employees += 1;
    department.labour_cost_minor += computed.basic_minor;
    department.overtime_cost_minor += computed.overtime_minor;
    department.tip_minor += empTipMinor;
    department.worked_minutes += empWorkedMinutes;
    department.overtime_minutes += empOvertimeMinutes;

    rows.push({
      employee_id: employee.id,
      employee_name: employee.full_name,
      employee_code: employee.employee_code || "",
      department_id: employee.department_id || null,
      department_name: employee.department_name || "Unassigned",
      employment_type: employee.employment_type,
      pay_type: computed.pay_type || (profile ? profile.pay_type : null),
      worked_minutes: empWorkedMinutes,
      overtime_minutes: empOvertimeMinutes,
      pay_days: empPayDays,
      shift_count: shiftCount,
      late_days: Number(attendance?.late_days || 0),
      absent_days: Number(attendance?.absent_days || 0),
      leave_days: Number(attendance?.leave_days || 0),
      basic_minor: computed.basic_minor,
      overtime_minor: computed.overtime_minor,
      tip_minor: empTipMinor,
      labour_cost_minor: totalCostMinor,
      labour_cost_formatted: money.format(totalCostMinor, currency),
    });
  }

  const revenueMinor = money.toMinor(revenueRows[0]?.revenue || 0, currency);
  const totalCostMinor = labourCostMinor + overtimeCostMinor;

  const byDepartment = [...departments.values()]
    .map((department) => ({
      ...department,
      labour_cost_formatted: money.format(department.labour_cost_minor, currency),
      total_cost_minor: department.labour_cost_minor + department.overtime_cost_minor,
    }))
    .sort((a, b) => b.total_cost_minor - a.total_cost_minor);

  return {
    period: { from, to, working_days: workingDays },
    currency,
    totals: {
      employee_count: rows.length,
      labour_cost_minor: labourCostMinor,
      overtime_cost_minor: overtimeCostMinor,
      tip_minor: tipMinor,
      total_cost_minor: totalCostMinor,
      total_cost_formatted: money.format(totalCostMinor, currency),
      revenue_minor: revenueMinor,
      revenue_formatted: money.format(revenueMinor, currency),
      labour_cost_percent: percentageOf(totalCostMinor, revenueMinor),
      worked_minutes: workedMinutes,
      overtime_minutes: overtimeMinutes,
      pay_days: payDays,
      late_days: lateDays,
      absent_days: absentDays,
      leave_days: leaveDays,
    },
    by_department: byDepartment,
    employees: rows,
  };
}

/**
 * The CSV export of the labour cost report.
 * @param {number} tenantId
 * @param {object} filters
 */
async function exportLabourCostCsv(tenantId, filters = {}) {
  const report = await getLabourCostReport(tenantId, filters);
  const rows = report.employees.map((employee) => ({
    employee_code: employee.employee_code,
    employee_name: employee.employee_name,
    department: employee.department_name,
    pay_type: employee.pay_type || "",
    worked_hours: (employee.worked_minutes / 60).toFixed(2),
    overtime_hours: (employee.overtime_minutes / 60).toFixed(2),
    pay_days: employee.pay_days,
    late_days: employee.late_days,
    absent_days: employee.absent_days,
    leave_days: employee.leave_days,
    basic_amount: money.toMajor(employee.basic_minor, report.currency).toFixed(2),
    overtime_amount: money.toMajor(employee.overtime_minor, report.currency).toFixed(2),
    tips_amount: money.toMajor(employee.tip_minor, report.currency).toFixed(2),
    labour_cost: money.toMajor(employee.labour_cost_minor, report.currency).toFixed(2),
  }));

  const csv = toCsv(rows, [
    { key: "employee_code", label: "Employee code" },
    { key: "employee_name", label: "Employee" },
    { key: "department", label: "Department" },
    { key: "pay_type", label: "Pay type" },
    { key: "worked_hours", label: "Worked hours" },
    { key: "overtime_hours", label: "Overtime hours" },
    { key: "pay_days", label: "Pay days" },
    { key: "late_days", label: "Late days" },
    { key: "absent_days", label: "Absent days" },
    { key: "leave_days", label: "Leave days" },
    { key: "basic_amount", label: "Basic" },
    { key: "overtime_amount", label: "Overtime" },
    { key: "tips_amount", label: "Tips" },
    { key: "labour_cost", label: "Labour cost" },
  ]);

  await auditSafe(
    {
      action: audit().ACTIONS.EXPORT,
      entity: "labour_cost",
      summary: `Labour cost exported for ${filters.from} → ${filters.to}`,
    },
    { tenant_id: tenantId, username: filters.username }
  );

  return { csv, filename: `labour-cost-${filters.from}_${filters.to}.csv`, report };
}

/**
 * The CSV export of the attendance timesheet.
 * @param {number} tenantId
 * @param {object} filters
 */
async function exportAttendanceCsv(tenantId, filters = {}) {
  const rows = await attendance().timesheetRows(tenantId, filters);
  const csv = toCsv(
    rows.map((row) => ({
      ...row,
      clock_in: row.clock_in ? String(row.clock_in).slice(0, 16).replace("T", " ") : "",
      clock_out: row.clock_out ? String(row.clock_out).slice(0, 16).replace("T", " ") : "",
    })),
    [
      { key: "date", label: "Date" },
      { key: "employee_code", label: "Employee code" },
      { key: "employee_name", label: "Employee" },
      { key: "department", label: "Department" },
      { key: "scheduled_start", label: "Scheduled start" },
      { key: "scheduled_end", label: "Scheduled end" },
      { key: "clock_in", label: "Clock in" },
      { key: "clock_out", label: "Clock out" },
      { key: "break_minutes", label: "Break (min)" },
      { key: "worked_minutes", label: "Worked (min)" },
      { key: "net_hours", label: "Net hours" },
      { key: "overtime_minutes", label: "Overtime (min)" },
      { key: "late_minutes", label: "Late (min)" },
      { key: "early_leave_minutes", label: "Early leave (min)" },
      { key: "status", label: "Status" },
      { key: "clock_in_method", label: "Method" },
    ]
  );

  await auditSafe(
    {
      action: audit().ACTIONS.EXPORT,
      entity: "attendance",
      summary: `Attendance timesheet exported for ${filters.from} → ${filters.to}`,
    },
    { tenant_id: tenantId, username: filters.username }
  );

  return { csv, filename: `attendance-${filters.from}_${filters.to}.csv`, rows };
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
  // pure
  escapeCsvCell,
  toCsv,
  percentageOf,
  monthRange,
  workingDaysInPeriod,
  // db
  getLabourCostReport,
  exportLabourCostCsv,
  exportAttendanceCsv,
};
