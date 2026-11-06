const {
  getDaySummaryDB,
  closeBusinessDayDB,
  getBusinessDayStatusDB,
} = require("../services/dayclose.service");
const { getBusinessDate } = require("../services/business_day.service");
const { AppError } = require("../utils/errors");

/**
 * Resolve the business date of "now" for the tenant / outlet.
 */
exports.getBusinessDate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : null;
    const at = req.query.at ? new Date(req.query.at) : new Date();
    const data = await getBusinessDate(tenantId, outletId, at);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The Z-report preview of a business day.
 */
exports.getDayClosePreview = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : null;

    let businessDate = req.query.business_date || null;
    if (!businessDate) {
      const resolved = await getBusinessDate(tenantId, outletId, new Date());
      businessDate = resolved.business_date;
    }

    const summary = await getDaySummaryDB(tenantId, {
      outlet_id: outletId,
      business_date: businessDate,
    });
    const status = await getBusinessDayStatusDB(tenantId, {
      outlet_id: outletId,
      business_date: businessDate,
    });

    return res.status(200).json({ success: true, data: { summary, status } });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Close the business day.
 */
exports.closeBusinessDay = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const {
      outlet_id = null,
      business_date = null,
      actual_cash = null,
      variance_reason = null,
    } = req.body || {};

    const result = await closeBusinessDayDB(tenantId, {
      outlet_id: outlet_id ? Number(outlet_id) : null,
      business_date,
      actual_cash,
      variance_reason,
      username,
    });

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getBusinessDayStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : null;

    let businessDate = req.query.business_date || null;
    if (!businessDate) {
      const resolved = await getBusinessDate(tenantId, outletId, new Date());
      businessDate = resolved.business_date;
    }

    const data = await getBusinessDayStatusDB(tenantId, {
      outlet_id: outletId,
      business_date: businessDate,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
