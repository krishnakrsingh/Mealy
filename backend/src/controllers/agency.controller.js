/**
 * Agency / sales-agent portal + the platform console metrics — HTTP layer.
 *
 * The route registry may only be extended with the approved mounts, so the
 * platform console endpoints (real MRR/ARR, tenant lifecycle) live under the
 * `/platform` prefix of this router.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const agencyService = require("../services/agency.service");
const superadminService = require("../services/superadmin.service");
const trialEnforcement = require("../services/trial_enforcement.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[agency]", error);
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
 * Require the platform administrator role.
 * @param {object} req
 */
function requirePlatformAdmin(req) {
  if (!isPlatformAdmin(req)) {
    throw AppError.forbidden("SUPER_ADMIN_REQUIRED", "This endpoint is reserved to the platform administrators");
  }
}

/**
 * GET /api/v1/agency
 * Every agent (super-admin only).
 */
exports.listAgents = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const result = await agencyService.listAgents({
    status: req.query.status,
    search: req.query.search,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, ...result });
});

/**
 * POST /api/v1/agency
 * Create an agent (super-admin only).
 */
exports.createAgent = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const body = req.body || {};
  const agent = await agencyService.createAgent({
    name: body.name,
    email: body.email,
    phone: body.phone,
    commissionPercent: body.commissionPercent,
    notes: body.notes,
    createdBy: req.user.username,
  });
  return res.status(201).json({ success: true, data: agent });
});

/**
 * GET /api/v1/agency/:id
 * One agent with its tenants (super-admin only).
 */
exports.getAgent = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const agent = await agencyService.getAgent(req.params.id);
  return res.status(200).json({ success: true, data: agent });
});

/**
 * PUT /api/v1/agency/:id
 * Update an agent (super-admin only).
 */
exports.updateAgent = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const body = req.body || {};
  const agent = await agencyService.updateAgent({
    agentId: req.params.id,
    name: body.name,
    email: body.email,
    phone: body.phone,
    status: body.status,
    commissionPercent: body.commissionPercent,
    notes: body.notes,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: agent });
});

/**
 * POST /api/v1/agency/:id/tenants
 * Assign (or reassign) tenants to an agent (super-admin only).
 */
exports.assignTenants = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const agent = await agencyService.assignTenants({
    agentId: req.params.id,
    tenantIds: req.body?.tenantIds,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: agent });
});

/**
 * DELETE /api/v1/agency/:id/tenants/:tenantId
 * Remove a tenant from an agent (super-admin only).
 */
exports.unassignTenant = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const agent = await agencyService.unassignTenant({
    agentId: req.params.id,
    tenantId: req.params.tenantId,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: agent });
});

/**
 * GET /api/v1/agency/:id/dashboard
 * The dashboard of an agent (super-admin only).
 */
exports.getAgentDashboard = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const dashboard = await agencyService.getAgentDashboard(req.params.id);
  return res.status(200).json({ success: true, data: dashboard });
});

/* -------------------------------------------------------------------------- */
/* Platform console                                                             */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/agency/platform/mrr
 * The REAL MRR / ARR of the platform (super-admin only).
 */
exports.getRevenueMetrics = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const metrics = await superadminService.getRevenueMetricsDB();
  return res.status(200).json({ success: true, data: metrics });
});

/**
 * GET /api/v1/agency/platform/tenants/:id
 * The lifecycle of a tenant (super-admin only).
 */
exports.getTenantLifecycle = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const lifecycle = await superadminService.getTenantLifecycleDB(req.params.id);
  if (!lifecycle) throw AppError.notFound("TENANT_NOT_FOUND", "The tenant was not found");
  return res.status(200).json({ success: true, data: lifecycle });
});

/**
 * POST /api/v1/agency/platform/tenants/:id/lock
 * Lock a tenant (super-admin only).
 */
exports.lockTenant = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const lock = await trialEnforcement.lockTenant({
    tenantId: req.params.id,
    reason: req.body?.reason || trialEnforcement.LOCK_REASONS.ADMIN_LOCKED,
    notify: Boolean(req.body?.notify),
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: lock });
});

/**
 * POST /api/v1/agency/platform/tenants/:id/unlock
 * Unlock a tenant (super-admin only).
 */
exports.unlockTenant = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const lock = await trialEnforcement.unlockTenant({
    tenantId: req.params.id,
    actor: req.user.username,
  });
  return res.status(200).json({ success: true, data: lock });
});

/**
 * POST /api/v1/agency/platform/trials/enforce
 * Run the trial enforcement now (super-admin only).
 */
exports.enforceTrials = handle(async (req, res) => {
  requirePlatformAdmin(req);
  const result = await trialEnforcement.enforceTrials({ dryRun: Boolean(req.body?.dryRun) });
  return res.status(200).json({ success: true, data: result });
});
