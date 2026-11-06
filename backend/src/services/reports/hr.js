const {
  money,
  query,
  makeReport,
  getFilterCondition,
  getInvoiceTotals,
  getOrderTotals,
  getTopSellingItems,
  getPaymentRows,
  classifyMenuItem,
  recommendHeadcount,
  computeRetentionMetrics,
} = require("./shared");

const getLabourCostReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("ae.attendance_date", type, from, to);
  const labour = await query(conn, `
    SELECT
      DATE(ae.attendance_date) AS date,
      COUNT(DISTINCT ae.employee_id) AS employees,
      COALESCE(SUM(ae.worked_minutes), 0) AS worked_minutes,
      COALESCE(SUM(ae.overtime_minutes), 0) AS overtime_minutes,
      COALESCE(SUM((ae.worked_minutes / 60) * e.hourly_rate), 0) AS labour_cost,
      COALESCE(SUM((ae.overtime_minutes / 60) * e.hourly_rate * 1.5), 0) AS overtime_cost
    FROM attendance_entries ae
    INNER JOIN employees e ON e.id = ae.employee_id AND e.tenant_id = ae.tenant_id
    WHERE ae.tenant_id = ? AND ${filter}
    GROUP BY DATE(ae.attendance_date)
    ORDER BY date ASC
  `, [tenantId, ...params]);

  const revenueFilter = getFilterCondition("i.created_at", type, from, to);
  const revenueRows = await query(conn, `
    SELECT
      DATE(i.created_at) AS date,
      COALESCE(SUM(i.total), 0) AS revenue
    FROM invoices i
    WHERE i.tenant_id = ? AND ${revenueFilter.filter}
    GROUP BY DATE(i.created_at)
  `, [tenantId, ...revenueFilter.params]);

  const revenueByDate = new Map(revenueRows.map((row) => [String(row.date), money(row.revenue)]));

  const rows = labour.map((row) => {
    const revenue = revenueByDate.get(String(row.date)) || 0;
    const labourCost = money(row.labour_cost) + money(row.overtime_cost);
    return {
      ...row,
      revenue,
      labour_cost: labourCost,
      labour_cost_percent: revenue > 0 ? Number(((labourCost / revenue) * 100).toFixed(2)) : 0,
    };
  });

  const totalRevenue = rows.reduce((sum, row) => sum + money(row.revenue), 0);
  const totalLabour = rows.reduce((sum, row) => sum + money(row.labour_cost), 0);

  return makeReport({
    reportId: "labour-cost",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Labour Cost", value: totalLabour, type: "money" },
      { label: "Labour Cost %", value: totalRevenue > 0 ? Number(((totalLabour / totalRevenue) * 100).toFixed(2)) : 0, type: "number" },
      { label: "Revenue", value: totalRevenue, type: "money" },
      { label: "Hours Worked", value: Number((rows.reduce((sum, row) => sum + money(row.worked_minutes), 0) / 60).toFixed(2)), type: "number" },
    ],
    tables: [{
      title: "Labour Cost by Day",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "employees", label: "Employees", type: "number" },
        { key: "worked_minutes", label: "Worked (min)", type: "number" },
        { key: "overtime_minutes", label: "Overtime (min)", type: "number" },
        { key: "labour_cost", label: "Labour Cost", type: "money" },
        { key: "revenue", label: "Revenue", type: "money" },
        { key: "labour_cost_percent", label: "Labour %", type: "number" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Labour Cost by Day", data: rows }],
  });
};

/** Overtime hours and cost. */
const getOvertimeReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("ae.attendance_date", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(ae.attendance_date) AS date,
      e.id AS employee_id,
      COALESCE(e.full_name, e.username, 'Unknown') AS employee,
      COALESCE(e.employee_code, '-') AS employee_code,
      COALESCE(e.designation, '-') AS designation,
      COALESCE(SUM(ae.overtime_minutes), 0) AS overtime_minutes,
      COALESCE(SUM(ae.worked_minutes), 0) AS worked_minutes,
      COALESCE(SUM(ae.late_minutes), 0) AS late_minutes,
      COALESCE(SUM((ae.overtime_minutes / 60) * e.hourly_rate * 1.5), 0) AS overtime_cost
    FROM attendance_entries ae
    INNER JOIN employees e ON e.id = ae.employee_id AND e.tenant_id = ae.tenant_id
    WHERE ae.tenant_id = ? AND ae.overtime_minutes > 0 AND ${filter}
    GROUP BY DATE(ae.attendance_date), e.id, e.full_name, e.username, e.employee_code, e.designation
    ORDER BY date DESC, overtime_minutes DESC
  `, [tenantId, ...params]);

  const totalMinutes = rows.reduce((sum, row) => sum + money(row.overtime_minutes), 0);

  return makeReport({
    reportId: "overtime-report",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Overtime Hours", value: Number((totalMinutes / 60).toFixed(2)), type: "number" },
      { label: "Overtime Cost", value: rows.reduce((sum, row) => sum + money(row.overtime_cost), 0), type: "money" },
      { label: "Employees With Overtime", value: new Set(rows.map((row) => row.employee_id)).size, type: "number" },
      { label: "Late Minutes", value: rows.reduce((sum, row) => sum + money(row.late_minutes), 0), type: "number" },
    ],
    tables: [{
      title: "Overtime",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "employee", label: "Employee" },
        { key: "employee_code", label: "Code" },
        { key: "designation", label: "Designation" },
        { key: "worked_minutes", label: "Worked (min)", type: "number" },
        { key: "overtime_minutes", label: "Overtime (min)", type: "number" },
        { key: "late_minutes", label: "Late (min)", type: "number" },
        { key: "overtime_cost", label: "Overtime Cost", type: "money" },
      ],
      rows,
    }],
    charts: [{ type: "bar", title: "Overtime Cost", data: rows.slice(0, 20) }],
  });
};

/** Present / absent / late / leave counts. */
const getAttendanceSummaryReport = async (conn, type, from, to, tenantId, currency, store) => {
  const { filter, params } = getFilterCondition("ae.attendance_date", type, from, to);
  const rows = await query(conn, `
    SELECT
      DATE(ae.attendance_date) AS date,
      e.id AS employee_id,
      COALESCE(e.full_name, e.username, 'Unknown') AS employee,
      COALESCE(e.department_id, NULL) AS department_id,
      SUM(CASE WHEN ae.status = 'present' THEN 1 ELSE 0 END) AS present_days,
      SUM(CASE WHEN ae.status = 'absent' THEN 1 ELSE 0 END) AS absent_days,
      SUM(CASE WHEN ae.status = 'late' THEN 1 ELSE 0 END) AS late_days,
      SUM(CASE WHEN ae.status = 'leave' THEN 1 ELSE 0 END) AS leave_days,
      SUM(CASE WHEN ae.status = 'half_day' THEN 1 ELSE 0 END) AS half_day_days,
      SUM(CASE WHEN ae.status = 'week_off' OR ae.status = 'holiday' THEN 1 ELSE 0 END) AS off_days,
      COALESCE(SUM(ae.worked_minutes), 0) AS worked_minutes,
      COALESCE(SUM(ae.late_minutes), 0) AS late_minutes
    FROM attendance_entries ae
    INNER JOIN employees e ON e.id = ae.employee_id AND e.tenant_id = ae.tenant_id
    WHERE ae.tenant_id = ? AND ${filter}
    GROUP BY DATE(ae.attendance_date), e.id, e.full_name, e.username, e.department_id
    ORDER BY date DESC, employee ASC
  `, [tenantId, ...params]);

  const total = (key) => rows.reduce((sum, row) => sum + money(row[key]), 0);

  return makeReport({
    reportId: "attendance-summary",
    currency,
    store,
    type,
    from,
    to,
    summary: [
      { label: "Present Days", value: total("present_days"), type: "number" },
      { label: "Absent Days", value: total("absent_days"), type: "number" },
      { label: "Late Days", value: total("late_days"), type: "number" },
      { label: "Leave Days", value: total("leave_days"), type: "number" },
      { label: "Attendance Records", value: rows.length, type: "number" },
    ],
    tables: [{
      title: "Attendance Summary",
      columns: [
        { key: "date", label: "Date", type: "date" },
        { key: "employee", label: "Employee" },
        { key: "present_days", label: "Present", type: "number" },
        { key: "absent_days", label: "Absent", type: "number" },
        { key: "late_days", label: "Late", type: "number" },
        { key: "leave_days", label: "Leave", type: "number" },
        { key: "half_day_days", label: "Half Day", type: "number" },
        { key: "off_days", label: "Off", type: "number" },
        { key: "worked_minutes", label: "Worked (min)", type: "number" },
      ],
      rows,
    }],
  });
};

/** Popularity versus profitability matrix. */

module.exports = { getLabourCostReport, getOvertimeReport, getAttendanceSummaryReport };
