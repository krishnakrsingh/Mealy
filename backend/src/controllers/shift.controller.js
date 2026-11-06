const {
  openShiftDB,
  closeShiftDB,
  getShiftDB,
  listShiftsDB,
  getOpenShiftDB,
} = require("../services/shift.service");
const { AppError } = require("../utils/errors");

exports.getShifts = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await listShiftsDB(tenantId, {
      status: req.query.status || null,
      username: req.query.username || null,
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

exports.getShift = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getShiftDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getOpenShift = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getOpenShiftDB(tenantId, req.user.username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.openShift = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { outlet_id = null, opening_float = 0, shift_date = null, notes = null } = req.body || {};

    const data = await openShiftDB(tenantId, {
      outlet_id: outlet_id ? Number(outlet_id) : null,
      opening_float: Number(opening_float) || 0,
      shift_date,
      notes,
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

exports.closeShift = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { actual_cash = null, variance_reason = null, notes = null } = req.body || {};

    const result = await closeShiftDB(tenantId, Number(req.params.id), {
      actual_cash: actual_cash === null || actual_cash === undefined ? null : Number(actual_cash),
      variance_reason,
      notes,
      username,
    });

    return res.status(200).json({
      success: true,
      data: result.shift,
      overtime_minutes: result.overtime_minutes,
      expected_cash: result.expected_cash,
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
