/**
 * Onboarding setup wizard — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const wizardService = require("../services/setup_wizard.service");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[setup-wizard]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/setup-wizard
 * The state of the wizard of the tenant (including the step definitions).
 */
exports.getState = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const state = await wizardService.getState(tenantId);
  return res.status(200).json({ success: true, data: state });
});

/**
 * POST /api/v1/setup-wizard/steps/:step
 * Save a step and move on. The step is validated before it is stored.
 */
exports.saveStep = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const step = req.params.step;
  const data = req.body?.data === undefined ? req.body : req.body.data;

  const state = await wizardService.saveStep({
    tenantId,
    step,
    data,
    actor: req.user.username,
  });

  return res.status(200).json({ success: true, data: state });
});

/**
 * GET /api/v1/setup-wizard/steps/:step/validate
 * Validate a step without storing it.
 */
exports.validateStep = handle(async (req, res) => {
  const step = req.params.step;
  const data = req.body?.data === undefined ? req.body : req.body.data;
  const result = wizardService.validateStep(step, data);
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/setup-wizard/goto/:step
 * Jump to a step (resume the wizard).
 */
exports.goToStep = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const state = await wizardService.goToStep({ tenantId, step: req.params.step });
  return res.status(200).json({ success: true, data: state });
});

/**
 * POST /api/v1/setup-wizard/complete
 * Apply the wizard and build the tenant.
 */
exports.complete = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const summary = await wizardService.complete({ tenantId, actor: req.user.username });
  return res.status(200).json({ success: true, data: summary });
});

/**
 * DELETE /api/v1/setup-wizard
 * Reset the wizard.
 */
exports.reset = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const state = await wizardService.reset({ tenantId, actor: req.user.username });
  return res.status(200).json({ success: true, data: state });
});
