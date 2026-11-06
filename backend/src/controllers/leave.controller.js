/**
 * Leave — HTTP layer.
 *
 * Leave types, leave requests (request → approve / reject / cancel), leave
 * balances and the leave ledger.
 */

const { AppError } = require("../utils/errors");
const leaveService = require("../services/leave.service");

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
      console.error("[leave]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Leave types                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/leave/types
 */
const listTypes = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await leaveService.listLeaveTypes(tenantId, {
    includeInactive: req.query.includeInactive === "true",
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/leave/types
 */
const createType = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const leaveType = await leaveService.createLeaveType(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: leaveType });
});

/**
 * PATCH /api/v1/leave/types/:id
 */
const updateType = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const leaveType = await leaveService.updateLeaveType(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: leaveType });
});

/**
 * DELETE /api/v1/leave/types/:id
 */
const deleteType = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await leaveService.deleteLeaveType(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Leave requests                                                              */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/leave/requests
 */
const listRequests = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await leaveService.listLeaveRequests(tenantId, {
    status: req.query.status,
    employee_id: req.query.employee_id,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, data: result.rows, pagination: result.pagination });
});

/**
 * GET /api/v1/leave/requests/:id
 */
const getRequest = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const request = await leaveService.getLeaveRequest(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: request });
});

/**
 * POST /api/v1/leave/requests
 */
const createRequest = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const request = await leaveService.createLeaveRequest(
    tenantId,
    {
      employee_id: req.body.employee_id,
      leave_type_id: req.body.leave_type_id,
      from_date: req.body.from_date,
      to_date: req.body.to_date,
      reason: req.body.reason,
      half_day: req.body.half_day === true,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: request });
});

/**
 * POST /api/v1/leave/requests/:id/approve
 */
const approveRequest = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const request = await leaveService.approveLeaveRequest(
    tenantId,
    req.params.id,
    { note: req.body.note || null },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: request });
});

/**
 * POST /api/v1/leave/requests/:id/reject
 */
const rejectRequest = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const request = await leaveService.rejectLeaveRequest(
    tenantId,
    req.params.id,
    { note: req.body.note || null },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: request });
});

/**
 * POST /api/v1/leave/requests/:id/cancel
 */
const cancelRequest = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const request = await leaveService.cancelLeaveRequest(
    tenantId,
    req.params.id,
    { note: req.body.note || null },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: request });
});

/* -------------------------------------------------------------------------- */
/* Balances and ledger                                                         */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/leave/balances
 */
const listBalances = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await leaveService.listLeaveBalances(tenantId, {
    employee_id: req.query.employee_id,
    year: req.query.year,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/leave/balances
 */
const setBalance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const balance = await leaveService.setLeaveBalance(
    tenantId,
    {
      employee_id: req.body.employee_id,
      leave_type_id: req.body.leave_type_id,
      year: req.body.year,
      entitled: req.body.entitled,
      carried_forward: req.body.carried_forward,
      note: req.body.note || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: balance });
});

/**
 * GET /api/v1/leave/ledger
 */
const listLedger = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await leaveService.listLeaveLedger(tenantId, {
    employee_id: req.query.employee_id,
    year: req.query.year,
    leave_type_id: req.query.leave_type_id,
    limit: req.query.limit,
  });
  return res.status(200).json({ success: true, data: rows });
});

module.exports = {
  listTypes,
  createType,
  updateType,
  deleteType,
  listRequests,
  getRequest,
  createRequest,
  approveRequest,
  rejectRequest,
  cancelRequest,
  listBalances,
  setBalance,
  listLedger,
};
