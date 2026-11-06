/**
 * Per-tenant feature flags — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const featureFlagService = require("../services/featureflag.service");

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
      console.error("[feature-flags]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/feature-flags
 * The global catalogue with the tenant's overrides and effective values.
 */
exports.listFeatureFlags = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await featureFlagService.ensureFeatureFlagsSeeded();
  const flags = await featureFlagService.listTenantFeatureFlags(tenantId);
  return res.status(200).json({ success: true, data: flags });
});

/**
 * GET /api/v1/feature-flags/effective
 * Only the effective values — handy for a feature switch on the client.
 */
exports.listEffectiveFlags = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const flags = await featureFlagService.listTenantFeatureFlags(tenantId);
  const effective = {};
  for (const flag of flags) effective[flag.code] = flag.effective_enabled;
  return res.status(200).json({ success: true, data: effective });
});

/**
 * GET /api/v1/feature-flags/:code
 */
exports.getFeatureFlag = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const flags = await featureFlagService.listTenantFeatureFlags(tenantId);
  const flag = flags.find((f) => f.code === req.params.code);
  if (!flag) throw AppError.notFound("FEATURE_NOT_FOUND", "Feature flag not found");
  return res.status(200).json({ success: true, data: flag });
});

/**
 * PUT /api/v1/feature-flags/:code
 * Toggles a flag for the tenant and writes an audit row.
 */
exports.setFeatureFlag = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const code = String(req.params.code);
  const enabled =
    req.body?.enabled === true || req.body?.enabled === "true" || req.body?.enabled === 1;

  const flag = await featureFlagService.setTenantFeatureFlag(tenantId, code, enabled, {
    username: req.user.username,
    role: req.user.role,
    ip: req.ip,
    userAgent: req.get("user-agent"),
    source: req.body?.source || "manual",
  });

  return res.status(200).json({ success: true, data: flag });
});

/**
 * GET /api/v1/feature-flags/audit/list
 * The toggle history of the tenant.
 */
exports.listFeatureFlagAudit = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await featureFlagService.listFeatureFlagAudit(tenantId, {
    limit: req.query.limit,
    offset: req.query.offset,
    featureCode: req.query.featureCode,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/feature-flags/seed
 * Installs the platform feature catalogue.
 */
exports.seedFeatureFlags = handle(async (req, res) => {
  const count = await featureFlagService.seedFeatureFlags();
  return res.status(200).json({ success: true, data: { seeded: count } });
});
