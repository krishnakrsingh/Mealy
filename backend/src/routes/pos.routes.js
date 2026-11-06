const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const {
  getPOSInitData,
  createOrder,
  createOrderAndInvoice,
  createCheckout,
  voidOrder,
  voidOrderItem,
  getPOSQROrdersCount,
  getPOSQROrders,
  cancelAllQROrders,
  updatePOSQROrderStatus,
  addPrinterConfig,
  updatePrinterConfig,
  deletePrinterConfig,
} = require("../controllers/pos.controller");
const { validate, body, param } = require("../utils/validation");

const router = Router();

router.get(
  "/init",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  getPOSInitData
);
router.post(
  "/create-order",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  // Permissive: type-check the cart only when present; the controller's
  // own empty-cart 400 is preserved (no required-field 422 here).
  validate([
    body("cart").optional().isArray(),
  ]),
  createOrder
);
router.post(
  "/create-order-and-invoice",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  createOrderAndInvoice
);

/**
 * Authoritative checkout: prices, discounts, tax and payments are computed
 * on the server. Idempotent through `Idempotency-Key` / `client_request_id`.
 */
router.post(
  "/checkout",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  validate([
    body("cart").isArray({ min: 1 }),
    body("discount_ids").optional().isArray(),
    body("reason_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("payments").optional().isArray(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("table_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  createCheckout
);

router.post(
  "/void/order/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  validate([param("id").isInt({ min: 1 }), body("reason_id").isInt({ min: 1 })]),
  voidOrder
);

router.post(
  "/void/order-item/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  validate([param("id").isInt({ min: 1 }), body("reason_id").isInt({ min: 1 })]),
  voidOrderItem
);

router.get(
  "/qrorders/count",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  getPOSQROrdersCount
)

router.get(
  "/qrorders",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  getPOSQROrders
)

router.post(
  "/qrorders/update-status/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  updatePOSQROrderStatus
)

router.post(
  "/qrorders/cancel-all",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  cancelAllQROrders
)

// ─── Printer Config ───────────────────────────────────────

router.post(
  "/printers",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  addPrinterConfig
);

router.patch(
  "/printers/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  updatePrinterConfig
);

router.delete(
  "/printers/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.POS]),
  deletePrinterConfig
);

module.exports = router;
