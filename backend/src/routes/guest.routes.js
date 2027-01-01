const { Router } = require("express");
const { rateLimit } = require("express-rate-limit");
const { validate, body, param } = require("../utils/validation");
const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const controller = require("../controllers/guest.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Limiters                                                                    */
/* -------------------------------------------------------------------------- */

const baseLimiterOptions = {
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
};

const guestReadLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, ...baseLimiterOptions });
const guestWriteLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, ...baseLimiterOptions });
const guestOrderLimiter = rateLimit({ windowMs: 60 * 1000, max: 10, ...baseLimiterOptions });
const pinLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, ...baseLimiterOptions });
const webhookLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, ...baseLimiterOptions });

/* -------------------------------------------------------------------------- */
/* Validators                                                                  */
/* -------------------------------------------------------------------------- */

const cartItems = body().custom((value) => {
  const source = value && typeof value === "object" ? value : {};
  const items = Array.isArray(source.items)
    ? source.items
    : Array.isArray(source.cartItems)
      ? source.cartItems
      : null;

  if (!items) {
    throw new Error("items must be an array of 1 to 60 cart lines");
  }
  if (items.length < 1 || items.length > 60) {
    throw new Error("items must contain 1 to 60 cart lines");
  }

  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("every cart item must be an object");
    }
    const id = Number(item.item_id ?? item.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error("every cart item needs a numeric item_id");
    }
    const quantity = Number(item.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new Error("quantity must be an integer between 1 and 50");
    }
  }
  return true;
});

const pinValidator = body("pin")
  .isString()
  .matches(/^\d{4}$/)
  .withMessage("must be exactly 4 digits");

/* -------------------------------------------------------------------------- */
/* Public guest API                                                            */
/* -------------------------------------------------------------------------- */

// --- sessions + cart ---
router.post("/sessions", guestWriteLimiter, controller.createSession);
router.get("/sessions/:token", guestReadLimiter, controller.getSession);
router.put("/sessions/:token/cart", guestWriteLimiter, controller.saveCart);
router.post("/quote", guestWriteLimiter, validate([cartItems]), controller.quoteCart);

// --- tables ---
router.get(
  "/tables/:tableId/status",
  guestReadLimiter,
  validate([param("tableId").isInt({ min: 1 })]),
  controller.getTableStatus
);
router.post(
  "/tables/:tableId/pin/verify",
  pinLimiter,
  validate([param("tableId").isInt({ min: 1 }), pinValidator]),
  controller.verifyTablePin
);

// --- orders ---
router.get("/orders", guestReadLimiter, controller.listOrders);
router.get("/orders/:orderId", guestReadLimiter, controller.getOrder);
router.patch("/orders/:orderId", guestOrderLimiter, validate([cartItems]), controller.updateOrder);
router.post("/orders/:orderId/cancel", guestOrderLimiter, controller.cancelOrder);

// --- call waiter ---
router.post("/call-waiter", guestOrderLimiter, controller.callWaiter);

// --- holds ---
router.post("/holds", guestWriteLimiter, controller.holdOrder);
router.get("/holds", guestReadLimiter, controller.listHolds);
router.post("/holds/:id/restore", guestWriteLimiter, controller.restoreHold);

// --- self order checkout ---
router.post("/checkout", guestOrderLimiter, validate([cartItems]), controller.createCheckout);
router.get("/checkout/:token", guestReadLimiter, controller.getCheckout);
router.post("/checkout/:token/confirm", guestOrderLimiter, controller.confirmCheckout);

// --- provider webhooks (signature verified) ---
router.post("/webhooks/:gateway/:qrcode", webhookLimiter, controller.paymentWebhook);
router.post("/webhooks/:gateway", webhookLimiter, controller.paymentWebhook);

/* -------------------------------------------------------------------------- */
/* Staff API — authentication required                                         */
/* -------------------------------------------------------------------------- */

const staff = [isLoggedIn, isAuthenticated, isSubscriptionActive];

// --- table management ---
router.post(
  "/tables/:tableId/qr",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.POS_TABLE_MANAGE]),
  controller.generateTableQr
);

router.post(
  "/tables/:tableId/qr/rotate",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.POS_TABLE_MANAGE]),
  controller.rotateTableQr
);

router.post(
  "/tables/:tableId/pin",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.POS_TABLE_MANAGE]),
  validate([
    pinValidator,
    body("ttl_minutes").optional().isInt({ min: 0, max: 10080 }),
  ]),
  controller.setTablePin
);

router.delete(
  "/tables/:tableId/pin",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.POS_TABLE_MANAGE]),
  controller.clearTablePin
);

router.post(
  "/tables/:tableId/activate",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.POS_TABLE_MANAGE]),
  controller.activateTable
);

router.post(
  "/tables/:tableId/close",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.POS_TABLE_MANAGE]),
  controller.closeTable
);

// --- guest menu branding ---
router.put(
  "/menu-settings",
  ...staff,
  authorize([PERMISSIONS.SETTINGS_STORE, PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("primary_color").optional().isString().isLength({ max: 20 }),
    body("theme_mode").optional().isIn(["light", "dark", "system"]),
    body("welcome_text").optional().isString().isLength({ max: 500 }),
    body("show_prices").optional().isBoolean(),
    body("prices_include_tax").optional().isBoolean(),
    body("show_categories").optional().isBoolean(),
    body("allow_call_waiter").optional().isBoolean(),
    body("allow_self_checkout").optional().isBoolean(),
  ]),
  controller.updateMenuSettings
);

// --- guest order status ---
router.patch(
  "/orders/:orderId/status",
  ...staff,
  authorize([PERMISSIONS.ORDERS_UPDATE, PERMISSIONS.KITCHEN_KOT_UPDATE]),
  validate([
    body("status").isIn(["received", "preparing", "ready", "served", "cancelled"]),
    body("reason").optional().isString().isLength({ max: 500 }),
  ]),
  controller.setOrderStatus
);

// --- checkout recovery ("paid but not in POS") ---
router.post(
  "/checkouts/:token/retry",
  ...staff,
  authorize([PERMISSIONS.ORDERS_UPDATE, PERMISSIONS.BILLING_INVOICES_MANAGE]),
  controller.retryCheckout
);

router.post(
  "/checkouts/:token/settle",
  ...staff,
  authorize([PERMISSIONS.ORDERS_UPDATE, PERMISSIONS.BILLING_INVOICES_MANAGE]),
  controller.settleCheckout
);

module.exports = router;
