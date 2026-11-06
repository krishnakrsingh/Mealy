/**
 * Integrations — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const integrations = require("../services/integration.service");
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
      console.error("[integrations]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/integrations
 * The registry merged with the state of the tenant.
 */
exports.listIntegrations = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.listIntegrations(tenantId);
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/integrations/status
 */
exports.getStatus = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.getStatus(tenantId);
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/integrations/:providerId
 */
exports.getIntegration = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.getIntegration(tenantId, req.params.providerId);
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/integrations/:providerId/enable
 */
exports.enableIntegration = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const body = req.body || {};

  const data = await integrations.enableIntegration(tenantId, req.params.providerId, {
    config: body.config,
    secrets: body.secrets,
  });

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "integration",
      entity_id: data.id,
      summary: `Integration "${data.name}" enabled`,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/integrations/:providerId/disable
 */
exports.disableIntegration = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.disableIntegration(tenantId, req.params.providerId);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "integration",
      entity_id: data.id,
      summary: `Integration "${data.name}" disabled`,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data });
});

/**
 * PUT /api/v1/integrations/:providerId/config
 */
exports.updateConfig = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.updateConfig(
    tenantId,
    req.params.providerId,
    (req.body || {}).config || {}
  );
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/integrations/:providerId/run
 */
exports.runIntegration = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.runIntegration(tenantId, req.params.providerId, req.body || {});
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/integrations/:providerId/runs
 */
exports.listRuns = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await integrations.listRuns(tenantId, req.params.providerId, req.query.limit);
  return res.status(200).json({ success: true, data });
});
