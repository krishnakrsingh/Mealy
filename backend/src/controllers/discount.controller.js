const {
  getDiscountsDB,
  getDiscountDB,
  saveDiscountDB,
  deleteDiscountDB,
  getDiscountReasonsDB,
  saveDiscountReasonDB,
  deleteDiscountReasonDB,
  getOrderDiscountsDB,
  applyDiscountsToOrderDB,
  removeOrderDiscountDB,
} = require("../services/discount.service");
const {
  getVoidReasonsDB,
  saveVoidReasonDB,
  deleteVoidReasonDB,
} = require("../services/void.service");
const { AppError } = require("../utils/errors");
const logger = require("../utils/logger");
const permissionService = require("../services/permission.service");

exports.getDiscounts = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getDiscountsDB(tenantId, {
      is_active: req.query.is_active,
      type: req.query.type,
      scope: req.query.scope,
      application: req.query.application,
      search: req.query.search,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getDiscount = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getDiscountDB(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.createDiscount = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const id = await saveDiscountDB(tenantId, req.body, username);
    const data = await getDiscountDB(tenantId, id);
    return res.status(201).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.updateDiscount = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const id = await saveDiscountDB(tenantId, { ...req.body, id: req.params.id }, username);
    const data = await getDiscountDB(tenantId, id);
    return res.status(200).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteDiscount = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteDiscountDB(tenantId, req.params.id);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- reasons ---------------------------------------------------------- */

exports.getDiscountReasons = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getDiscountReasonsDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.createDiscountReason = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveDiscountReasonDB(tenantId, req.body);
    return res.status(201).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.updateDiscountReason = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveDiscountReasonDB(tenantId, { ...req.body, id: req.params.id });
    return res.status(200).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteDiscountReason = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteDiscountReasonDB(tenantId, req.params.id);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- void reasons ----------------------------------------------------- */

exports.getVoidReasons = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getVoidReasonsDB(tenantId, req.query.applies_to || null);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.createVoidReason = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveVoidReasonDB(tenantId, req.body);
    return res.status(201).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.updateVoidReason = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveVoidReasonDB(tenantId, { ...req.body, id: req.params.id });
    return res.status(200).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteVoidReason = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteVoidReasonDB(tenantId, req.params.id);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- apply to an order ------------------------------------------------ */

exports.getOrderDiscounts = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getOrderDiscountsDB(tenantId, req.params.orderId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.applyDiscounts = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { discount_ids = [], coupon_ids = [], reason_id = null, customer_segment = null } =
      req.body || {};

    const isManager = await permissionService.userHasPermission(username, tenantId, "pos.discount.override");

    const result = await applyDiscountsToOrderDB(tenantId, req.params.orderId, {
      discount_ids,
      coupon_ids,
      reason_id,
      is_manager: isManager,
      username,
      customer_segment,
    });

    return res.status(200).json({
      success: true,
      data: {
        applied: result.persisted,
        rejected: result.evaluation.rejected,
        totals: result.evaluation.totals,
        needs_approval: result.evaluation.needs_approval,
        approver_required: result.evaluation.approver_required,
        stacking_mode: result.evaluation.stacking_mode,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.removeOrderDiscount = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    await removeOrderDiscountDB(tenantId, req.params.id, username);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("discount controller error", {
      rid: req?.requestId || null,
      message: error?.message,
      code: error?.code,
    });
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
