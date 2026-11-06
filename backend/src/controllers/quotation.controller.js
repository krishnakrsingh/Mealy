/**
 * Supplier quotations — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const quotationService = require("../services/quotation.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[quotations]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

exports.listQuotations = handle(async (req, res) => {
  const data = await quotationService.listQuotationsDB(req.user.tenant_id, req.query);
  return res.status(200).json({ success: true, data });
});

exports.getQuotation = handle(async (req, res) => {
  const data = await quotationService.getQuotationDB(req.user.tenant_id, Number(req.params.id));
  return res.status(200).json({ success: true, data });
});

exports.createQuotation = handle(async (req, res) => {
  const data = await quotationService.createQuotationDB(req.user.tenant_id, req.body);
  return res.status(201).json({ success: true, data });
});

exports.transitionQuotation = handle(async (req, res) => {
  const data = await quotationService.transitionQuotationDB(
    req.user.tenant_id,
    Number(req.params.id),
    req.body || {}
  );
  return res.status(200).json({ success: true, data });
});

exports.compare = handle(async (req, res) => {
  const data = await quotationService.compareQuotationsDB(req.user.tenant_id, req.body || {});
  return res.status(200).json({ success: true, data });
});
