const deposit = require("../services/deposit.service");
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
  const rows = await deposit.listDepositsDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.create = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await deposit.createDepositDB(tenantId, req.body || {}, username);
  return res.status(201).json({ success: true, data: row });
});

exports.refund = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await deposit.refundDepositDB(tenantId, Number(req.params.id), req.body || {}, username);
  return res.status(200).json({ success: true, data: row });
});

exports.reconcile = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const data = await deposit.reconcileOrderDepositsDB(
    tenantId,
    Number(req.params.orderId),
    req.body?.paid_minor ?? null,
    username
  );
  return res.status(200).json({ success: true, data });
});
