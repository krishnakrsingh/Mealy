/**
 * Inventory cost-change controller (feature 5.23).
 */

const service = require("../services/cost_change.service");
const { AppError } = require("../utils/errors");

function wrap(fn) {
  return async (req, res) => {
    try {
      return await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error(error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

exports.list = wrap(async (req, res) => {
  const rows = await service.listCostChangesDB(req.user.tenant_id, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.summary = wrap(async (req, res) => {
  const rows = await service.costChangeSummaryDB(
    req.user.tenant_id,
    req.query.from || null,
    req.query.to || null
  );
  return res.status(200).json({ success: true, data: rows });
});

exports.history = wrap(async (req, res) => {
  const rows = await service.itemCostHistoryDB(req.user.tenant_id, req.params.itemId);
  return res.status(200).json({ success: true, data: rows });
});

exports.record = wrap(async (req, res) => {
  const row = await service.recordCostChangeDB(req.user.tenant_id, req.body || {}, req.user.username);
  return res.status(201).json({ success: true, data: row });
});
