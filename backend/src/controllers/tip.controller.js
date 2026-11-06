const {
  addTipDB,
  getInvoiceTipsDB,
  getTipDistributionsDB,
  createTipDistributionDB,
  approveTipDistributionDB,
  markTipDistributionPaidDB,
} = require("../services/tip.service");
const { AppError } = require("../utils/errors");

exports.getInvoiceTips = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getInvoiceTipsDB(tenantId, Number(req.params.invoiceId));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.addTip = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { type = "amount", value = 0, payment_id = null, tendered_minor = null } = req.body || {};

    const result = await addTipDB(tenantId, Number(req.params.invoiceId), {
      type,
      value,
      payment_id: payment_id ? Number(payment_id) : null,
      tendered_minor,
      username,
    });

    return res.status(201).json({
      success: true,
      data: {
        tip: result.tip,
        invoice_total_minor: result.invoice_total_minor,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getTipDistributions = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getTipDistributionsDB(tenantId, {
      business_date: req.query.business_date || null,
      status: req.query.status || null,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.createTipDistribution = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const {
      business_date,
      shift_id = null,
      pool_minor = 0,
      allocations = [],
    } = req.body || {};

    const result = await createTipDistributionDB(tenantId, {
      business_date,
      shift_id,
      pool_minor,
      allocations,
      username,
    });

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.approveTipDistribution = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await approveTipDistributionDB(tenantId, Number(req.params.id), {
      username: req.user.username,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.markTipDistributionPaid = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await markTipDistributionPaidDB(tenantId, Number(req.params.id), {
      username: req.user.username,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
