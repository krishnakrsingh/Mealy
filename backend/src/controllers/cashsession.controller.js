const {
  openCashSessionDB,
  closeCashSessionDB,
  getCashSessionDB,
  listCashSessionsDB,
  getOpenCashSessionDB,
  addCashMovementDB,
} = require("../services/cashsession.service");
const { AppError } = require("../utils/errors");

exports.getCashSessions = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await listCashSessionsDB(tenantId, {
      status: req.query.status || null,
      outlet_id: req.query.outlet_id ? Number(req.query.outlet_id) : null,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getCashSession = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getCashSessionDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getOpenCashSession = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getOpenCashSessionDB(
      tenantId,
      req.query.mine === "1" ? req.user.username : null
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.openCashSession = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const {
      outlet_id = null,
      shift_id = null,
      opening_float = 0,
      balances = [],
      notes = null,
    } = req.body || {};

    const data = await openCashSessionDB(tenantId, {
      outlet_id: outlet_id ? Number(outlet_id) : null,
      shift_id: shift_id ? Number(shift_id) : null,
      opening_float: Number(opening_float) || 0,
      balances,
      username,
      notes,
    });

    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.closeCashSession = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { actual_amount = null, balances = [], variance_reason = null } = req.body || {};

    const result = await closeCashSessionDB(tenantId, Number(req.params.id), {
      actual_amount: actual_amount === null || actual_amount === undefined ? null : Number(actual_amount),
      balances,
      variance_reason,
      username,
    });

    return res.status(200).json({ success: true, data: result.session, recap: result.recap });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.addCashMovement = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { movement_type = "in", amount = 0, reason = null } = req.body || {};

    const data = await addCashMovementDB(tenantId, Number(req.params.id), {
      movement_type,
      amount: Number(amount) || 0,
      reason,
      username,
    });

    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
