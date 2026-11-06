/**
 * Requisitions (stock + purchase) — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const requisitionService = require("../services/requisition.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[requisitions]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/* stock requisitions */

exports.listStock = handle(async (req, res) => {
  const data = await requisitionService.listStockRequisitionsDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getStock = handle(async (req, res) => {
  const data = await requisitionService.getStockRequisitionDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createStock = handle(async (req, res) => {
  const data = await requisitionService.createStockRequisitionDB(
    req.user.tenant_id,
    req.body,
    req.user?.username || null
  );
  return res.status(201).json({ success: true, data });
});

exports.transitionStock = handle(async (req, res) => {
  const data = await requisitionService.transitionStockRequisitionDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {},
    req.user?.username || null
  );
  return res.status(200).json({ success: true, data });
});

exports.fulfilStock = handle(async (req, res) => {
  const data = await requisitionService.fulfilStockRequisitionDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {},
    req.user?.username || null
  );
  return res.status(200).json({ success: true, data });
});

/* purchase requisitions */

exports.listPurchase = handle(async (req, res) => {
  const data = await requisitionService.listPurchaseRequisitionsDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getPurchase = handle(async (req, res) => {
  const data = await requisitionService.getPurchaseRequisitionDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createPurchase = handle(async (req, res) => {
  const data = await requisitionService.createPurchaseRequisitionDB(
    req.user.tenant_id,
    req.body,
    req.user?.username || null
  );
  return res.status(201).json({ success: true, data });
});

exports.transitionPurchase = handle(async (req, res) => {
  const data = await requisitionService.transitionPurchaseRequisitionDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {},
    req.user?.username || null
  );
  return res.status(200).json({ success: true, data });
});
