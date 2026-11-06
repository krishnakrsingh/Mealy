/**
 * Campaigns — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const campaigns = require("../services/campaign.service");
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
      console.error("[campaigns]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/campaigns
 */
exports.listCampaigns = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await campaigns.listCampaigns(tenantId, {
    status: req.query.status,
    channel: req.query.channel,
    page: req.query.page,
    perPage: req.query.perPage,
  });

  return res.status(200).json({
    success: true,
    data: result.data,
    pagination: { page: result.page, perPage: result.perPage, total: result.total },
  });
});

/**
 * GET /api/v1/campaigns/:id
 */
exports.getCampaign = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await campaigns.getCampaign(tenantId, req.params.id);
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/campaigns
 */
exports.createCampaign = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await campaigns.createCampaign(tenantId, req.body || {}, req.user.username);

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "campaign",
      entity_id: data.id,
      summary: `Campaign "${data.name}" created`,
      meta: { channel: data.channel, audience: data.audience },
    },
    audit.contextFromRequest(req)
  );

  return res.status(201).json({ success: true, data });
});

/**
 * PUT /api/v1/campaigns/:id
 */
exports.updateCampaign = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await campaigns.updateCampaign(tenantId, req.params.id, req.body || {});

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "campaign",
      entity_id: data.id,
      summary: `Campaign "${data.name}" updated`,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data });
});

/**
 * DELETE /api/v1/campaigns/:id
 */
exports.deleteCampaign = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await campaigns.deleteCampaign(tenantId, req.params.id);

  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "campaign",
      entity_id: req.params.id,
      summary: "Campaign deleted",
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/campaigns/:id/send
 * Builds the audience and dispatches the campaign.
 */
exports.sendCampaign = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const dryRun = String((req.body || {}).dryRun) === "true";

  const report = await campaigns.sendCampaign(tenantId, req.params.id, { dryRun });

  await audit.record(
    {
      action: audit.ACTIONS.EXPORT,
      entity: "campaign",
      entity_id: req.params.id,
      summary: `Campaign sent to ${report.sent} recipients (${report.skipped} skipped)`,
      meta: { ...report, deliveries: undefined },
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: report });
});

/**
 * GET /api/v1/campaigns/:id/recipients
 */
exports.getRecipients = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await campaigns.getCampaignRecipients(tenantId, req.params.id);
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/campaigns/:id/cancel
 */
exports.cancelCampaign = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await campaigns.cancelCampaign(tenantId, req.params.id);
  return res.status(200).json({ success: true, data });
});
