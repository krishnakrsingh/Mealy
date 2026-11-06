const commission = require("../services/commission.service");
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

exports.listRates = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await commission.listRatesDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.createRate = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await commission.createRateDB(tenantId, req.body || {}, username);
  return res.status(201).json({ success: true, data: row });
});

exports.updateRate = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await commission.updateRateDB(tenantId, Number(req.params.id), req.body || {}, username);
  if (!row) throw AppError.notFound("RATE_NOT_FOUND", "Commission rate not found");
  return res.status(200).json({ success: true, data: row });
});

exports.calculate = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await commission.calculatePeriodDB(tenantId, req.body || {});
  return res.status(200).json({ success: true, data: result });
});

exports.listPayouts = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await commission.listPayoutsDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.createPayout = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await commission.createPayoutRunDB(tenantId, req.body || {}, username);
  return res.status(201).json({ success: true, data: row });
});

exports.approvePayout = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await commission.approvePayoutDB(tenantId, Number(req.params.id), username);
  return res.status(200).json({ success: true, data: row });
});

exports.payPayout = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await commission.payPayoutDB(tenantId, Number(req.params.id), req.body || {}, username);
  return res.status(200).json({ success: true, data: row });
});

exports.getReport = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const data = await commission.getReportDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data });
});
