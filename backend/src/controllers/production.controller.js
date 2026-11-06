/**
 * Production batches — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const productionService = require("../services/production.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[production]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

exports.listBatches = handle(async (req, res) => {
  const result = await productionService.listProductionBatchesDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, ...result });
});

exports.getBatch = handle(async (req, res) => {
  const data = await productionService.getProductionBatchDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createBatch = handle(async (req, res) => {
  const data = await productionService.createProductionBatchDB(
    req.user.tenant_id,
    req.body,
    req.user?.username || null
  );
  return res.status(201).json({ success: true, data });
});

exports.completeBatch = handle(async (req, res) => {
  const data = await productionService.completeProductionBatchDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {},
    req.user?.username || null
  );
  return res.status(200).json({ success: true, data });
});

exports.yieldVariance = handle(async (req, res) => {
  const data = await productionService.getYieldVarianceReportDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});
