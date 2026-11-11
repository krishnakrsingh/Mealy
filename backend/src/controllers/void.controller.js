const { voidOrderItemDB, voidOrderDB } = require("../services/void.service");
const { AppError } = require("../utils/errors");
const permissionService = require("../services/permission.service");

/**
 * Void a single order item. A reason is always required.
 */
exports.voidOrderItem = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { reason_id, note = null } = req.body || {};
    const isManager = await permissionService.userHasPermission(username, tenantId, "orders.void");

    const result = await voidOrderItemDB(tenantId, Number(req.params.orderItemId), {
      reason_id: reason_id ? Number(reason_id) : null,
      username,
      is_manager: isManager,
      note,
    });

    return res.status(200).json({
      success: true,
      data: {
        order_item_id: result.item.id,
        order_id: result.item.order_id,
        reason: result.reason.reason,
        stock_restored: result.movements.length,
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
 * Void a whole order. A reason is always required.
 */
exports.voidOrder = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const { reason_id, note = null } = req.body || {};
    const isManager = await permissionService.userHasPermission(username, tenantId, "orders.void");

    const result = await voidOrderDB(tenantId, Number(req.params.orderId), {
      reason_id: reason_id ? Number(reason_id) : null,
      username,
      is_manager: isManager,
      note,
    });

    return res.status(200).json({
      success: true,
      data: {
        order_id: result.order.id,
        reason: result.reason.reason,
        items_voided: result.items,
        stock_restored: result.movements.length,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
