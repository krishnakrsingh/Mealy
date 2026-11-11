/**
 * Gateway administration + payment method discounts.
 *
 *   GET    /api/v1/gateways                    the catalogue with the tenant status
 *   GET    /api/v1/gateways/credentials        the credentials of the tenant (masked)
 *   PUT    /api/v1/gateways/:gateway           store the credentials (encrypted)
 *   POST   /api/v1/gateways/:gateway/rotate    rotate the credentials
 *   POST   /api/v1/gateways/:gateway/test      test the credentials
 *   DELETE /api/v1/gateways/:gateway           delete the credentials
 *   POST   /api/v1/gateways/upi-qr             a dynamic UPI QR for an exact amount
 *
 *   /api/v1/gateways/payment-method-discounts the payment method discounts
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  validate,
  body,
  param,
  query,
  requiredString,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/gateway.controller");
const discountController = require("../controllers/payment_method_discount.controller");

const router = Router();

/** Administrative access to payment gateway secrets and configurations */
const gatewayAdminAuth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.GATEWAYS_MANAGE]),
];

/** Operational access (e.g. generating UPI QR for an order during checkout) */
const tillAuth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW]),
];

/* --- the payment method discounts (mounted first) ------------------------ */

const discountRouter = Router();
const discountReadAuth = tillAuth;
const discountWriteAuth = gatewayAdminAuth;

discountRouter.get(
  "/",
  ...discountReadAuth,
  validate([
    query("payment_method_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("is_active").optional({ values: "falsy" }).isIn(["0", "1"]),
  ]),
  discountController.list
);

discountRouter.post(
  "/",
  ...discountWriteAuth,
  validate([
    requiredString("name", { max: 150 }),
    body("payment_method_id").isInt({ min: 1 }),
    body("type").optional().isIn(["percentage", "fixed"]),
    body("value").isFloat({ min: 0 }),
    body("max_discount_amount").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("min_order_amount").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("tax_treatment")
      .optional()
      .isIn(["tax_before_discount", "tax_after_discount", "inclusive", "exclusive"]),
    body("stacking_mode").optional().isIn(["allow", "prevent", "highest_wins", "priority"]),
    body("priority").optional().isInt({ min: 0 }),
    body("is_active").optional().isBoolean(),
  ]),
  discountController.create
);

discountRouter.post(
  "/preview",
  ...discountReadAuth,
  validate([
    body("payment_method_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("total_minor").optional().isInt({ min: 0 }),
    body("lines").optional().isArray(),
  ]),
  discountController.preview
);

discountRouter.get(
  "/:id",
  ...discountReadAuth,
  validate([param("id").isInt({ min: 1 })]),
  discountController.get
);

discountRouter.patch(
  "/:id",
  ...discountWriteAuth,
  validate([
    param("id").isInt({ min: 1 }),
    body("name").optional().isString().isLength({ max: 150 }),
    body("type").optional().isIn(["percentage", "fixed"]),
    body("value").optional().isFloat({ min: 0 }),
    body("is_active").optional().isBoolean(),
  ]),
  discountController.update
);

discountRouter.delete(
  "/:id",
  ...discountWriteAuth,
  validate([param("id").isInt({ min: 1 })]),
  discountController.remove
);

router.use("/payment-method-discounts", discountRouter);

/* --- the gateways -------------------------------------------------------- */

router.get(
  "/",
  ...gatewayAdminAuth,
  controller.listGateways
);

router.get(
  "/credentials",
  ...gatewayAdminAuth,
  controller.listCredentials
);

router.post(
  "/upi-qr",
  ...tillAuth,
  validate([
    body("amount_minor").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("split_share_minor").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("invoice_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("payment_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("currency", { max: 10 }),
    optionalString("reference", { max: 191 }),
    optionalString("description", { max: 255 }),
  ]),
  controller.createUpiQr
);

router.put(
  "/:gateway",
  ...gatewayAdminAuth,
  validate([
    param("gateway").isString().isLength({ max: 50 }),
    body("credentials").isObject(),
    body("mode").optional().isIn(["sandbox", "live"]),
  ]),
  controller.saveCredentials
);

router.post(
  "/:gateway/rotate",
  ...gatewayAdminAuth,
  validate([
    param("gateway").isString().isLength({ max: 50 }),
    body("credentials").isObject(),
    body("mode").optional().isIn(["sandbox", "live"]),
  ]),
  controller.rotateCredentials
);

router.post(
  "/:gateway/test",
  ...gatewayAdminAuth,
  validate([param("gateway").isString().isLength({ max: 50 })]),
  controller.testConnection
);

router.delete(
  "/:gateway",
  ...gatewayAdminAuth,
  validate([param("gateway").isString().isLength({ max: 50 })]),
  controller.deleteCredentials
);

module.exports = router;
