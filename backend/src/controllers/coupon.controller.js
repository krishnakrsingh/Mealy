const {
  getCouponsDB,
  getCouponDB,
  saveCouponDB,
  deleteCouponDB,
  getCouponRedemptionsDB,
  validateCouponDB,
  redeemCouponDB,
} = require("../services/coupon.service");
const { AppError } = require("../utils/errors");

exports.getCoupons = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getCouponsDB(tenantId, {
      is_active: req.query.is_active,
      search: req.query.search,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getCoupon = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getCouponDB(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.createCoupon = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveCouponDB(tenantId, req.body);
    const data = await getCouponDB(tenantId, id);
    return res.status(201).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.updateCoupon = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveCouponDB(tenantId, { ...req.body, id: req.params.id });
    const data = await getCouponDB(tenantId, id);
    return res.status(200).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteCoupon = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteCouponDB(tenantId, req.params.id);
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getRedemptions = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const couponId = Number(req.query.coupon_id);
    const data = await getCouponRedemptionsDB(
      tenantId,
      Number.isFinite(couponId) && couponId > 0 ? couponId : null,
      req.query.limit
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Validate a coupon without consuming it.
 */
exports.validateCoupon = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { code, order_total_minor = 0, customer_phone = null, applied_coupon_ids = [] } =
      req.body || {};

    const result = await validateCouponDB(tenantId, code, {
      orderTotalMinor: Number(order_total_minor) || 0,
      customerPhone: customer_phone,
      appliedCouponIds: applied_coupon_ids,
    });

    if (!result.valid) {
      return res.status(200).json({
        success: true,
        data: { valid: false, code: result.code, message: result.message },
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        valid: true,
        coupon: {
          id: result.coupon.id,
          code: result.coupon.code,
          type: result.coupon.type,
          value: result.coupon.value,
          description: result.coupon.description,
        },
        discount_minor: result.discount_minor,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Redeem a coupon on an order.
 */
exports.redeemCoupon = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { code, order_id = null, invoice_id = null, customer_phone = null, order_total_minor = 0 } =
      req.body || {};

    const result = await redeemCouponDB(tenantId, code, {
      orderId: order_id ? Number(order_id) : null,
      invoiceId: invoice_id ? Number(invoice_id) : null,
      customerPhone: customer_phone,
      orderTotalMinor: Number(order_total_minor) || 0,
      username,
    });

    return res.status(201).json({
      success: true,
      data: {
        coupon_id: result.coupon.id,
        code: result.coupon.code,
        amount_minor: result.amount_minor,
        allocations: result.allocations,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
