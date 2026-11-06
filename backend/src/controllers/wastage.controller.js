/**
 * Wastage — reasons, entries and the analysis report — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const wastageService = require("../services/wastage.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[wastage]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/inventory/procurement/wastage/reasons
 */
exports.listReasons = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const reasons = await wastageService.listWastageReasonsDB(tenantId, {
    includeInactive: req.query.includeInactive === "true" || req.query.includeInactive === "1",
  });
  return res.status(200).json({ success: true, data: reasons });
});

/**
 * POST /api/v1/inventory/procurement/wastage/reasons
 */
exports.createReason = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const reason = await wastageService.createWastageReasonDB(tenantId, req.body);
  return res.status(201).json({ success: true, data: reason });
});

/**
 * PUT /api/v1/inventory/procurement/wastage/reasons/:id
 */
exports.updateReason = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const reason = await wastageService.updateWastageReasonDB(tenantId, req.params.id, req.body);
  return res.status(200).json({ success: true, data: reason });
});

/**
 * DELETE /api/v1/inventory/procurement/wastage/reasons/:id
 */
exports.deleteReason = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await wastageService.deleteWastageReasonDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, message: "Wastage reason deactivated" });
});

/**
 * GET /api/v1/inventory/procurement/wastage
 */
exports.listEntries = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entries = await wastageService.listWastageEntriesDB(tenantId, {
    itemId: req.query.itemId,
    reasonId: req.query.reasonId,
    status: req.query.status,
    from: req.query.from,
    to: req.query.to,
  });
  return res.status(200).json({ success: true, data: entries });
});

/**
 * POST /api/v1/inventory/procurement/wastage
 */
exports.recordWastage = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await wastageService.recordWastageDB(tenantId, req.body, req.user.username);
  return res.status(201).json({ success: true, data: entry });
});

/**
 * GET /api/v1/inventory/procurement/wastage/analysis
 */
exports.getAnalysis = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const analysis = await wastageService.getWastageAnalysisDB(tenantId, {
    from: req.query.from,
    to: req.query.to,
    itemId: req.query.itemId,
  });
  return res.status(200).json({ success: true, data: analysis });
});

/**
 * POST /api/v1/inventory/procurement/wastage/:id/approve
 */
exports.approveWastage = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await wastageService.approveWastageDB(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: entry });
});

/**
 * POST /api/v1/inventory/procurement/wastage/:id/reject
 */
exports.rejectWastage = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const entry = await wastageService.rejectWastageDB(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: entry });
});
