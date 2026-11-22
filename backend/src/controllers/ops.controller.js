/**
 * Operations & health — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const ops = require("../services/ops.service");
const audit = require("../services/audit.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[ops]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * The tenant scope of the caller.
 * A super-admin has no tenant and therefore sees the platform wide view.
 * @param {object} req
 */
function scopeOf(req) {
  // Platform-wide scope is granted only to a verified superadmin principal:
  // it must carry the role claim AND have no tenant. A tenant-scoped token
  // that forges the role must never escape into an all-tenant view.
  if (req.user && req.user.role === "superadmin" && !req.user.tenant_id) return null;
  return req.user ? req.user.tenant_id : null;
}

/**
 * GET /api/v1/ops/health
 */
exports.health = handle(async (req, res) => {
  const data = await ops.getHealth(scopeOf(req));
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/ops/jobs
 */
exports.listJobs = handle(async (req, res) => {
  const data = await ops.listJobs({ limit: req.query.limit });
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/ops/jobs/:name/run
 */
exports.runJob = handle(async (req, res) => {
  const data = await ops.runJob(req.params.name);

  await audit.record(
    {
      action: "execute",
      entity: "job",
      entity_id: req.params.name,
      summary: `Job "${req.params.name}" executed on demand`,
      meta: data.result,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/ops/audit-logs
 * Platform wide for a super-admin, tenant scoped otherwise.
 */
exports.listAuditLogs = handle(async (req, res) => {
  const tenantId = scopeOf(req);
  const data = await ops.listAuditLogs(tenantId, {
    action: req.query.action,
    entity: req.query.entity,
    username: req.query.username,
    from: req.query.from,
    to: req.query.to,
    limit: req.query.limit,
    offset: req.query.offset,
  });

  return res.status(200).json({
    success: true,
    data: data.rows,
    pagination: { total: data.total, limit: data.limit, offset: data.offset, scope: data.scope },
  });
});

/**
 * GET /api/v1/ops/usage
 */
exports.usage = handle(async (req, res) => {
  const tenantId = scopeOf(req);
  const data = await ops.getUsage({ tenantId });
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/ops/metrics
 */
exports.metrics = handle(async (req, res) => {
  const data = await ops.getMetrics();
  return res.status(200).json({ success: true, data });
});
