const cover = require("../services/cover.service");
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
  const tenantId = req.user.tenant_id;
  const rows = await cover.listCoversDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.getByCode = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const row = await cover.getCoverByCodeDB(tenantId, req.params.code);
  return res.status(200).json({ success: true, data: row });
});

exports.sell = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await cover.sellCoverDB(tenantId, req.body || {}, username);
  return res.status(201).json({ success: true, data: row });
});

exports.redeem = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await cover.redeemCoverDB(tenantId, req.body || {}, username);
  return res.status(200).json({ success: true, data: row });
});

exports.takings = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await cover.takingsSummaryDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data });
});

exports.lapse = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await cover.lapseCoversDB(tenantId, { dryRun: req.body?.dry_run === true });
  return res.status(200).json({ success: true, data });
});
