/**
 * Client error telemetry + bug reports + security alerts — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const clientErrorService = require("../services/client_error.service");
const anomalyService = require("../services/security_anomaly.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[client-errors]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * Whether the caller is a platform administrator.
 * @param {object} req
 */
function isPlatformAdmin(req) {
  return req.user?.role === "superadmin";
}

/**
 * POST /api/v1/client-errors
 * Report a client error. The front-end error boundary posts here.
 */
exports.reportError = handle(async (req, res) => {
  const body = req.body || {};
  const result = await clientErrorService.recordError({
    tenantId: req.user.tenant_id || null,
    username: req.user.username || null,
    message: body.message,
    stack: body.stack,
    route: body.route,
    component: body.component,
    level: body.level || "error",
    userAgent: req.get?.("user-agent") || null,
  });
  return res.status(201).json({ success: true, data: result });
});

/**
 * GET /api/v1/client-errors
 * The client errors (of the tenant, or platform wide for a super-admin).
 */
exports.listErrors = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) && req.query.all === "true" ? null : req.user.tenant_id;
  const result = await clientErrorService.listErrors(tenantId, {
    level: req.query.level,
    route: req.query.route,
    username: req.query.username,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, ...result });
});

/**
 * GET /api/v1/client-errors/routes
 * The routes that produced the most errors.
 */
exports.listRoutes = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) && req.query.all === "true" ? null : req.user.tenant_id;
  const rows = await clientErrorService.listErrorRoutes(tenantId);
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/client-errors/bug-reports
 * File a bug report. The description can be rewritten by the AI provider.
 */
exports.createBugReport = handle(async (req, res) => {
  const body = req.body || {};
  const report = await clientErrorService.createBugReport({
    tenantId: req.user.tenant_id || null,
    username: req.user.username || null,
    title: body.title,
    description: body.description,
    screenshotPath: body.screenshotPath,
    route: body.route,
    useAI: Boolean(body.useAI),
  });
  return res.status(201).json({ success: true, data: report });
});

/**
 * GET /api/v1/client-errors/bug-reports
 */
exports.listBugReports = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) && req.query.all === "true" ? null : req.user.tenant_id;
  const result = await clientErrorService.listBugReports(tenantId, {
    status: req.query.status,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, ...result });
});

/**
 * PATCH /api/v1/client-errors/bug-reports/:id
 * Update the status of a bug report (super-admin only).
 */
exports.setBugReportStatus = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const report = await clientErrorService.setBugReportStatus({
    id: req.params.id,
    status: req.body?.status,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: report });
});

/* -------------------------------------------------------------------------- */
/* Security alerts                                                              */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/client-errors/security-alerts
 * The security alerts (of the tenant, or platform wide for a super-admin).
 */
exports.listAlerts = handle(async (req, res) => {
  const tenantId = isPlatformAdmin(req) && req.query.all === "true" ? null : req.user.tenant_id;
  const result = await anomalyService.listAlerts(tenantId, {
    status: req.query.status,
    ruleCode: req.query.ruleCode,
    severity: req.query.severity,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, ...result });
});

/**
 * PATCH /api/v1/client-errors/security-alerts/:id
 * Change the status of an alert (super-admin only).
 */
exports.setAlertStatus = handle(async (req, res) => {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
  const result = await anomalyService.setAlertStatus(req.params.id, req.body?.status, req.user.username);
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/client-errors/security-alerts/scan
 * Run the anomaly rules over the events of the tenant now.
 */
exports.scanAlerts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const { alerts } = await anomalyService.scanTenant(tenantId, { sinceDays: req.body?.sinceDays });
  const written = await anomalyService.recordAlerts(tenantId, alerts);
  return res.status(200).json({ success: true, data: { detected: alerts.length, written } });
});
