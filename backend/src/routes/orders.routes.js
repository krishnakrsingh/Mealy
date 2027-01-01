const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  getOrders,
  getOrdersInit,
  updateKitchenOrderItemStatus,
  cancelKitchenOrder,
  completeKitchenOrder,
  getOrdersPaymentSummary,
  payAndCompleteKitchenOrder,
  getInvoiceIdFromOrderId,
} = require("../controllers/orders.controller");
const { validate, body, param } = require("../utils/validation");

const router = Router();

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]),
  getOrders
);
router.get(
  "/init",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]),
  getOrdersInit
);

router.post(
  "/update-status/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([
    PERMISSIONS.POS_ACCESS,
    PERMISSIONS.ORDERS_UPDATE,
  ]),
  // Permissive: param id follows the void-route precedent; status is
  // type-checked only when present so the controller's 400 is preserved.
  validate([
    param("id").isInt({ min: 1 }),
    body("status").optional().isString(),
  ]),
  updateKitchenOrderItemStatus
);
router.post(
  "/cancel",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([
    PERMISSIONS.POS_ORDER_CANCEL,
    PERMISSIONS.ORDERS_CANCEL,
  ]),
  cancelKitchenOrder
);
router.post(
  "/complete",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([
    PERMISSIONS.POS_ORDER_CREATE,
    PERMISSIONS.ORDERS_UPDATE,
  ]),
  // Permissive: orderIds type-checked only when present; the controller's
  // empty/missing 400 `invalid_request` is preserved.
  validate([
    body("orderIds").optional().isArray(),
  ]),
  completeKitchenOrder
);

router.post(
  "/complete-order-payment-summary",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  // RBAC-READ-ONLY-POST: computes payment summary without mutating state
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]),
  getOrdersPaymentSummary
);
router.post(
  "/complete-and-pay-order",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ORDER_CREATE, PERMISSIONS.ORDERS_UPDATE]),
  payAndCompleteKitchenOrder
);

router.post(
  "/get-invoice-id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  // RBAC-READ-ONLY-POST: looks up invoice ID for an order without mutating state
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW]),
  getInvoiceIdFromOrderId
);

module.exports = router;
