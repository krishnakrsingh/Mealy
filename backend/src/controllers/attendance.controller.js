/**
 * Attendance — HTTP layer.
 *
 * Clock in / out, breaks, manual corrections, bulk clock in, the venue
 * clock-in QR secret and the legal timesheet export.
 */

const { AppError } = require("../utils/errors");
const attendanceService = require("../services/attendance.service");
const labourReportService = require("../services/labour_report.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[attendance]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/**
 * GET /api/v1/attendance
 */
const listAttendance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await attendanceService.listAttendance(tenantId, {
    from: req.query.from,
    to: req.query.to,
    employee_id: req.query.employee_id,
    outlet_id: req.query.outlet_id,
    status: req.query.status,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, data: result.rows, pagination: result.pagination });
});

/**
 * GET /api/v1/attendance/summary
 */
const attendanceSummary = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const summary = await attendanceService.attendanceSummary(tenantId, {
    from: req.query.from,
    to: req.query.to,
    employee_id: req.query.employee_id,
    outlet_id: req.query.outlet_id,
  });
  return res.status(200).json({ success: true, data: summary });
});

/**
 * GET /api/v1/attendance/export
 * The legal style monthly timesheet as CSV.
 */
const exportAttendance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const from = req.query.from;
  const to = req.query.to;
  if (!from || !to) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "from and to are required");
  }

  const result = await labourReportService.exportAttendanceCsv(tenantId, {
    from,
    to,
    employee_id: req.query.employee_id,
    outlet_id: req.query.outlet_id,
    username: req.user.username,
  });

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
  return res.status(200).send(result.csv);
});

/**
 * GET /api/v1/attendance/:id
 */
const getEntry = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await attendanceService.getAttendanceEntry(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: entry });
});

/**
 * POST /api/v1/attendance/clock-in
 */
const clockIn = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await attendanceService.clockIn(
    tenantId,
    {
      employee_id: req.body.employee_id || null,
      date: req.body.date || null,
      outlet_id: req.body.outlet_id || null,
      method: req.body.method || "app",
      notes: req.body.notes || null,
      ip: req.ip || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: entry });
});

/**
 * POST /api/v1/attendance/clock-out
 */
const clockOut = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await attendanceService.clockOut(
    tenantId,
    {
      employee_id: req.body.employee_id || null,
      date: req.body.date || null,
      notes: req.body.notes || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: entry });
});

/**
 * POST /api/v1/attendance/break/start
 */
const startBreak = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await attendanceService.startBreak(
    tenantId,
    {
      employee_id: req.body.employee_id || null,
      date: req.body.date || null,
      break_type: req.body.break_type || "meal",
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: result });
});

/**
 * POST /api/v1/attendance/break/end
 */
const endBreak = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await attendanceService.endBreak(
    tenantId,
    {
      employee_id: req.body.employee_id || null,
      date: req.body.date || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/attendance/bulk-clock-in
 */
const bulkClockIn = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await attendanceService.bulkClockIn(
    tenantId,
    {
      employee_ids: req.body.employee_ids || [],
      date: req.body.date || null,
      outlet_id: req.body.outlet_id || null,
      method: req.body.method || "app",
      notes: req.body.notes || null,
      ip: req.ip || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: result });
});

/**
 * PATCH /api/v1/attendance/:id
 * Manual correction with an audit trail.
 */
const correctEntry = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await attendanceService.correctAttendance(
    tenantId,
    req.params.id,
    {
      clock_in_at: req.body.clock_in_at,
      clock_out_at: req.body.clock_out_at,
      break_minutes: req.body.break_minutes,
      status: req.body.status,
      reason: req.body.reason,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: entry });
});

/**
 * GET /api/v1/attendance/qr/secret
 */
const listQrSecrets = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await attendanceService.listVenueSecrets(tenantId);
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/attendance/qr/secret
 * Generate (or rotate) the venue clock-in secret and a signed payload.
 */
const generateQrSecret = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await attendanceService.generateVenueSecret(
    tenantId,
    {
      outlet_id: req.body.outlet_id || null,
      label: req.body.label || null,
      ttl_seconds: req.body.ttl_seconds || 600,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: result });
});

/**
 * POST /api/v1/attendance/qr/secret/:id/revoke
 */
const revokeQrSecret = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await attendanceService.revokeVenueSecret(tenantId, req.params.id, {
    username: req.user.username,
    role: req.user.role,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/attendance/qr/clock-in
 * Clock in with a scanned venue QR code.
 */
const qrClockIn = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await attendanceService.clockInWithQr(
    tenantId,
    {
      qr_payload: req.body.qr_payload || req.body.payload,
      employee_id: req.body.employee_id || null,
      outlet_id: req.body.outlet_id || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: entry });
});

module.exports = {
  listAttendance,
  attendanceSummary,
  exportAttendance,
  getEntry,
  clockIn,
  clockOut,
  startBreak,
  endBreak,
  bulkClockIn,
  correctEntry,
  listQrSecrets,
  generateQrSecret,
  revokeQrSecret,
  qrClockIn,
};
