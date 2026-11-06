/**
 * Payroll — HTTP layer.
 *
 * Pay profiles, payroll runs (draft → processing → completed → approved →
 * paid), the payslips with their manual adjustments, the tip pools and the
 * labour cost report.
 */

const { AppError } = require("../utils/errors");
const payrollService = require("../services/payroll.service");
const payProfileService = require("../services/pay_profile.service");
const tipDistributionService = require("../services/tip_distribution.service");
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
      console.error("[payroll]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/* -------------------------------------------------------------------------- */
/* Pay profiles                                                                */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/payroll/pay-profiles
 */
const listPayProfiles = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await payProfileService.listPayProfiles(tenantId, {
    includeInactive: req.query.includeInactive === "true",
    employee_id: req.query.employee_id,
    pay_type: req.query.pay_type,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/payroll/pay-profiles
 */
const createPayProfile = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const profile = await payProfileService.createPayProfile(tenantId, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: profile });
});

/**
 * PATCH /api/v1/payroll/pay-profiles/:id
 */
const updatePayProfile = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const profile = await payProfileService.updatePayProfile(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(200).json({ success: true, data: profile });
});

/**
 * DELETE /api/v1/payroll/pay-profiles/:id
 */
const deletePayProfile = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await payProfileService.deletePayProfile(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Payroll runs                                                                */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/payroll/runs
 */
const listRuns = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await payrollService.listPayrollRuns(tenantId, {
    status: req.query.status,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, data: result.rows, pagination: result.pagination });
});

/**
 * POST /api/v1/payroll/runs
 */
const createRun = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const run = await payrollService.createPayrollRun(
    tenantId,
    {
      period_start: req.body.period_start,
      period_end: req.body.period_end,
      outlet_id: req.body.outlet_id || null,
      notes: req.body.notes || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: run });
});

/**
 * GET /api/v1/payroll/runs/:id
 */
const getRun = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const run = await payrollService.getPayrollRun(tenantId, req.params.id);
  const slips = await payrollService.listPayrollSlips(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: { ...run, slips } });
});

/**
 * POST /api/v1/payroll/runs/:id/process
 */
const processRun = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await payrollService.processPayrollRun(tenantId, req.params.id, {
    username: req.user.username,
    role: req.user.role,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/payroll/runs/:id/approve
 */
const approveRun = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const run = await payrollService.approvePayrollRun(tenantId, req.params.id, {
    username: req.user.username,
    role: req.user.role,
  });
  return res.status(200).json({ success: true, data: run });
});

/**
 * POST /api/v1/payroll/runs/:id/pay
 */
const payRun = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const run = await payrollService.markPayrollRunPaid(tenantId, req.params.id, {
    username: req.user.username,
    role: req.user.role,
  });
  return res.status(200).json({ success: true, data: run });
});

/**
 * POST /api/v1/payroll/runs/:id/cancel
 */
const cancelRun = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const run = await payrollService.cancelPayrollRun(tenantId, req.params.id, {
    username: req.user.username,
    role: req.user.role,
  });
  return res.status(200).json({ success: true, data: run });
});

/**
 * GET /api/v1/payroll/slips/:id
 */
const getSlip = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const slip = await payrollService.getPayrollSlip(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: slip });
});

/**
 * POST /api/v1/payroll/slips/:id/adjustments
 */
const addAdjustment = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const slip = await payrollService.addPayrollAdjustment(
    tenantId,
    req.params.id,
    {
      kind: req.body.kind,
      amount: req.body.amount,
      note: req.body.note || null,
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: slip });
});

/* -------------------------------------------------------------------------- */
/* Tip distributions                                                           */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/payroll/tips
 */
const listTips = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await tipDistributionService.listTipDistributions(tenantId, {
    business_date: req.query.business_date,
    status: req.query.status,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({ success: true, data: result.rows, pagination: result.pagination });
});

/**
 * GET /api/v1/payroll/tips/:id
 */
const getTip = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const distribution = await tipDistributionService.getTipDistribution(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: distribution });
});

/**
 * POST /api/v1/payroll/tips
 */
const createTip = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const distribution = await tipDistributionService.createTipDistribution(
    tenantId,
    {
      business_date: req.body.business_date,
      shift_id: req.body.shift_id || null,
      pool_minor: req.body.pool_minor,
      allocations: req.body.allocations || [],
    },
    { username: req.user.username, role: req.user.role }
  );
  return res.status(201).json({ success: true, data: distribution });
});

/**
 * POST /api/v1/payroll/tips/:id/approve
 */
const approveTip = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const distribution = await tipDistributionService.approveTipDistribution(
    tenantId,
    req.params.id,
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: distribution });
});

/**
 * POST /api/v1/payroll/tips/:id/pay
 */
const payTip = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const distribution = await tipDistributionService.markTipDistributionPaid(
    tenantId,
    req.params.id,
    { username: req.user.username, role: req.user.role }
  );
  return res.status(200).json({ success: true, data: distribution });
});

/* -------------------------------------------------------------------------- */
/* Labour cost                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/payroll/labour-cost
 */
const labourCost = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const report = await labourReportService.getLabourCostReport(tenantId, {
    from: req.query.from,
    to: req.query.to,
    outlet_id: req.query.outlet_id,
    department_id: req.query.department_id,
  });
  return res.status(200).json({ success: true, data: report });
});

/**
 * GET /api/v1/payroll/labour-cost/export
 */
const exportLabourCost = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const from = req.query.from;
  const to = req.query.to;
  if (!from || !to) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "from and to are required");
  }

  const result = await labourReportService.exportLabourCostCsv(tenantId, {
    from,
    to,
    outlet_id: req.query.outlet_id,
    department_id: req.query.department_id,
    username: req.user.username,
  });

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
  return res.status(200).send(result.csv);
});

module.exports = {
  listPayProfiles,
  createPayProfile,
  updatePayProfile,
  deletePayProfile,
  listRuns,
  createRun,
  getRun,
  processRun,
  approveRun,
  payRun,
  cancelRun,
  getSlip,
  addAdjustment,
  listTips,
  getTip,
  createTip,
  approveTip,
  payTip,
  labourCost,
  exportLabourCost,
};
