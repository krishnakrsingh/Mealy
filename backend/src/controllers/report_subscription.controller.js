/**
 * Scheduled report subscriptions — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const subscriptions = require("../services/report_subscription.service");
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
      console.error("[report-subscriptions]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/report-subscriptions
 */
exports.listSubscriptions = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await subscriptions.listSubscriptions(tenantId);
  return res.status(200).json({ success: true, data });
});

/**
 * GET /api/v1/report-subscriptions/:id
 */
exports.getSubscription = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await subscriptions.getSubscription(tenantId, req.params.id);
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/report-subscriptions
 */
exports.createSubscription = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await subscriptions.createSubscription(tenantId, req.body || {});

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "report_subscription",
      entity_id: data.id,
      summary: `Report subscription for ${data.recipient_email} created`,
    },
    audit.contextFromRequest(req)
  );

  return res.status(201).json({ success: true, data });
});

/**
 * PUT /api/v1/report-subscriptions/:id
 */
exports.updateSubscription = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await subscriptions.updateSubscription(tenantId, req.params.id, req.body || {});
  return res.status(200).json({ success: true, data });
});

/**
 * DELETE /api/v1/report-subscriptions/:id
 */
exports.deleteSubscription = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await subscriptions.deleteSubscription(tenantId, req.params.id);
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/report-subscriptions/:id/send
 * Sends the digest immediately, ignoring the schedule.
 */
exports.sendNow = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const subscription = await subscriptions.getSubscription(tenantId, req.params.id);
  const report = await subscriptions.sendSubscriptionDigest(tenantId, subscription, new Date());
  return res.status(200).json({ success: true, data: report });
});
