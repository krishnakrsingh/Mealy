/**
 * Payment method discounts (9.10).
 *
 * A discount that is attached to a payment method — "5% off when the guest
 * pays with UPI".
 */

const { AppError } = require("../utils/errors");
const audit = require("../services/audit.service");
const service = require("../services/payment_method_discount.service");

/**
 * List the payment method discounts of the tenant.
 */
exports.list = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const rows = await service.listPaymentMethodDiscountsDB(tenantId, {
      payment_method_id: req.query.payment_method_id,
      is_active: req.query.is_active,
    });
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Read one payment method discount.
 */
exports.get = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await service.getPaymentMethodDiscountDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Create a payment method discount.
 */
exports.create = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await service.createPaymentMethodDiscountDB(tenantId, {
      ...req.body,
      created_by: req.user?.username || null,
    });

    await audit.record(
      {
        action: audit.ACTIONS.DISCOUNT,
        entity: "payment_method_discount",
        entity_id: id,
        summary: `Payment method discount created`,
        after: { payment_method_id: req.body?.payment_method_id, type: req.body?.type, value: req.body?.value },
      },
      audit.contextFromRequest(req)
    );

    const row = await service.getPaymentMethodDiscountDB(tenantId, id);
    return res.status(201).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update a payment method discount.
 */
exports.update = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const row = await service.updatePaymentMethodDiscountDB(tenantId, id, req.body || {});

    await audit.record(
      {
        action: audit.ACTIONS.DISCOUNT,
        entity: "payment_method_discount",
        entity_id: id,
        summary: `Payment method discount updated`,
        after: { type: row.type, value: row.value, is_active: row.is_active },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete a payment method discount.
 */
exports.remove = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const result = await service.deletePaymentMethodDiscountDB(tenantId, id);

    await audit.record(
      {
        action: audit.ACTIONS.DISCOUNT,
        entity: "payment_method_discount",
        entity_id: id,
        summary: `Payment method discount deleted`,
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Preview the discount that a payment method would give.
 */
exports.preview = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { lines = [], payment_method_id = null, total_minor = 0 } = req.body || {};

    const evaluation = await service.evaluatePaymentMethodDiscountsDB(tenantId, {
      lines: Array.isArray(lines) && lines.length ? lines : [
        { id: "line_0", quantity: 1, unit_price_minor: Number(total_minor) || 0 },
      ],
      paymentMethodId: payment_method_id,
    });

    return res.status(200).json({
      success: true,
      data: {
        applied: evaluation.applied,
        rejected: evaluation.rejected,
        totals: evaluation.totals,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
