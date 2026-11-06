/**
 * Per-user dashboard layouts — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const dashboardLayoutService = require("../services/dashboard_layout.service");

function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[dashboard-layout]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/dashboard-layout
 * The saved layout of the signed-in user (or the default).
 */
exports.get = handle(async (req, res) => {
  const data = await dashboardLayoutService.getLayoutDB(
    req.user.tenant_id,
    req.user.username
  );
  return res.status(200).json({ success: true, data });
});

/**
 * PUT /api/v1/dashboard-layout
 * Save the layout of the signed-in user.
 */
exports.save = handle(async (req, res) => {
  const data = await dashboardLayoutService.saveLayoutDB(
    req.user.tenant_id,
    req.user.username,
    req.body?.layout
  );
  return res.status(200).json({ success: true, data });
});

/**
 * DELETE /api/v1/dashboard-layout
 * Reset the layout of the signed-in user to the default.
 */
exports.reset = handle(async (req, res) => {
  const data = await dashboardLayoutService.resetLayoutDB(
    req.user.tenant_id,
    req.user.username
  );
  return res.status(200).json({ success: true, data });
});
