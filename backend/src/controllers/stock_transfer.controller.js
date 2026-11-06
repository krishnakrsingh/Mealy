/**
 * Stock transfers between locations — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const transferService = require("../services/stock_transfer.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[stock-transfers]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/stock-transfers
 */
exports.listTransfers = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfers = await transferService.listTransfersDB(tenantId, {
    status: req.query.status,
    locationId: req.query.locationId,
  });
  return res.status(200).json({ success: true, data: transfers });
});

/**
 * GET /api/v1/stock-transfers/:id
 */
exports.getTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfer = await transferService.getTransferDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: transfer });
});

/**
 * POST /api/v1/stock-transfers
 */
exports.createTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfer = await transferService.createTransferDB(tenantId, req.body, req.user.username);
  return res.status(201).json({ success: true, data: transfer });
});

/**
 * PUT /api/v1/stock-transfers/:id
 */
exports.updateTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfer = await transferService.updateTransferDB(tenantId, req.params.id, req.body);
  return res.status(200).json({ success: true, data: transfer });
});

/**
 * DELETE /api/v1/stock-transfers/:id
 */
exports.deleteTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await transferService.deleteTransferDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, message: "Stock transfer deleted" });
});

/**
 * POST /api/v1/stock-transfers/:id/dispatch — draft -> in_transit.
 */
exports.dispatchTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfer = await transferService.dispatchTransferDB(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: transfer });
});

/**
 * POST /api/v1/stock-transfers/:id/complete — in_transit -> completed.
 */
exports.completeTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfer = await transferService.completeTransferDB(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: transfer });
});

/**
 * POST /api/v1/stock-transfers/:id/cancel
 */
exports.cancelTransfer = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const transfer = await transferService.cancelTransferDB(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: transfer });
});
