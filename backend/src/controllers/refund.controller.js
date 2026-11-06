const {
  requestRefundDB,
  approveRefundDB,
  rejectRefundDB,
  completeRefundDB,
  getRefundsDB,
  getRefundDB,
} = require("../services/refund.service");
const { AppError } = require("../utils/errors");

exports.getRefunds = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getRefundsDB(tenantId, {
      status: req.query.status || null,
      payment_id: req.query.payment_id ? Number(req.query.payment_id) : null,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getRefund = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getRefundDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.requestRefund = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { amount_minor = null, reason = null, client_request_id = null } = req.body || {};

    const result = await requestRefundDB(tenantId, Number(req.params.paymentId), {
      amount_minor,
      reason,
      username,
      client_request_id:
        client_request_id || req.get("Idempotency-Key") || null,
    });

    return res.status(result.idempotent ? 200 : 201).json({
      success: true,
      idempotent: result.idempotent,
      data: result.refund,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.approveRefund = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await approveRefundDB(tenantId, Number(req.params.id), { username });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.rejectRefund = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await rejectRefundDB(tenantId, Number(req.params.id), {
      username,
      reason: req.body?.reason || null,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.completeRefund = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const result = await completeRefundDB(tenantId, Number(req.params.id), { username });
    return res.status(200).json({
      success: true,
      idempotent: result.idempotent,
      data: {
        refund: result.refund,
        credit_note_id: result.credit_note_id || null,
        stock_restored: result.movements ? result.movements.length : 0,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
