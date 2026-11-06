/**
 * Central kitchen / franchise distribution — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const centralKitchenService = require("../services/central_kitchen.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[central-kitchen]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

exports.listBatches = handle(async (req, res) => {
  const data = await centralKitchenService.listCentralBatchesDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getBatch = handle(async (req, res) => {
  const data = await centralKitchenService.getCentralBatchDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createBatch = handle(async (req, res) => {
  const data = await centralKitchenService.createCentralBatchDB(
    req.user.tenant_id,
    req.body,
    req.user?.username || null
  );
  return res.status(201).json({ success: true, data });
});

exports.transitionBatch = handle(async (req, res) => {
  const data = await centralKitchenService.transitionCentralBatchDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {},
    req.user?.username || null
  );
  return res.status(200).json({ success: true, data });
});

exports.dispatchBatch = handle(async (req, res) => {
  const data = await centralKitchenService.dispatchCentralBatchDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {},
    req.user?.username || null
  );
  return res.status(200).json({ success: true, data });
});

exports.listDispatches = handle(async (req, res) => {
  const data = await centralKitchenService.listCentralDispatchesDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getDispatch = handle(async (req, res) => {
  const data = await centralKitchenService.getCentralDispatchDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.receiveDispatch = handle(async (req, res) => {
  const data = await centralKitchenService.receiveCentralDispatchDB(
    req.user.tenant_id,
    Number(req.params.id),
    {
      ...req.body,
      received_by: req.user?.username || null,
    }
  );
  return res.status(200).json({ success: true, data });
});
