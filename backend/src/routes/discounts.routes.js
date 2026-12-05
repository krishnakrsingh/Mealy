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
  percentage,
  bool,
} = require("../utils/validation");
const controller = require("../controllers/discount.controller");

const router = Router();

// Reading an order's discounts and applying a discount at the till are two
// different privileges. Program management requires the management code; a
// settings viewer must not be able to create/delete discount programs.
const readAuth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize.any([PERMISSIONS.BILLING_DISCOUNTS_MANAGE, PERMISSIONS.POS_DISCOUNT_APPLY])];
const manageAuth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.BILLING_DISCOUNTS_MANAGE])];
const applyAuth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_DISCOUNT_APPLY])];

/* --- discount reasons (must come before /:id) ------------------------- */

router.get(
  "/reasons",
  ...readAuth,
  controller.getDiscountReasons
);

router.post(
  "/reasons",
  ...manageAuth,
  validate([
    requiredString("reason", { max: 255 }),
    optionalString("requires_manager"),
  ]),
  controller.createDiscountReason
);

router.patch(
  "/reasons/:id",
  ...manageAuth,
  validate([param("id").isInt({ min: 1 }), requiredString("reason", { max: 255 })]),
  controller.updateDiscountReason
);

router.delete(
  "/reasons/:id",
  ...manageAuth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteDiscountReason
);

/* --- void reasons ----------------------------------------------------- */

router.get(
  "/void-reasons",
  ...readAuth,
  validate([query("applies_to").optional({ values: "falsy" }).isIn(["order", "order_item", "payment", "table"])]),
  controller.getVoidReasons
);

router.post(
  "/void-reasons",
  ...manageAuth,
  validate([
    requiredString("reason", { max: 255 }),
    body("applies_to").optional().isIn(["order", "order_item", "payment", "table"]),
    body("requires_manager").optional().isBoolean(),
    body("restores_stock").optional().isBoolean(),
  ]),
  controller.createVoidReason
);

router.patch(
  "/void-reasons/:id",
  ...manageAuth,
  validate([param("id").isInt({ min: 1 }), requiredString("reason", { max: 255 })]),
  controller.updateVoidReason
);

router.delete(
  "/void-reasons/:id",
  ...manageAuth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteVoidReason
);

/* --- discounts -------------------------------------------------------- */

router.get(
  "/",
  ...readAuth,
  validate([
    query("is_active").optional({ values: "falsy" }).isIn(["0", "1"]),
    query("type").optional({ values: "falsy" }).isIn(["percentage", "fixed", "buy_x_get_y"]),
    query("scope").optional({ values: "falsy" }).isIn(["order", "item", "category", "table", "order_type", "payment_type"]),
    query("application").optional({ values: "falsy" }).isIn(["automatic", "manual"]),
  ]),
  controller.getDiscounts
);

router.post(
  "/",
  ...manageAuth,
  validate([
    requiredString("name", { max: 150 }),
    body("type").optional().isIn(["percentage", "fixed", "buy_x_get_y"]),
    body("scope").optional().isIn(["order", "item", "category", "table", "order_type", "payment_type"]),
    body("application").optional().isIn(["automatic", "manual"]),
    body("stacking_mode").optional().isIn(["allow", "prevent", "highest_wins", "priority"]),
    body("tax_treatment").optional().isIn(["tax_before_discount", "tax_after_discount", "inclusive", "exclusive"]),
    body("value").optional().isFloat({ min: 0 }),
    body("requires_approval").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
    body("targets").optional().isArray(),
    body("conditions").optional().isArray(),
  ]),
  controller.createDiscount
);

router.get(
  "/:id",
  ...readAuth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getDiscount
);

router.patch(
  "/:id",
  ...manageAuth,
  validate([param("id").isInt({ min: 1 }), requiredString("name", { max: 150 })]),
  controller.updateDiscount
);

router.delete(
  "/:id",
  ...manageAuth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteDiscount
);

/* --- applying discounts to an order ----------------------------------- */

router.get(
  "/order/:orderId",
  ...readAuth,
  validate([param("orderId").isInt({ min: 1 })]),
  controller.getOrderDiscounts
);

router.post(
  "/order/:orderId/apply",
  ...applyAuth,
  validate([
    param("orderId").isInt({ min: 1 }),
    body("discount_ids").optional().isArray(),
    body("coupon_ids").optional().isArray(),
    body("reason_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.applyDiscounts
);

router.delete(
  "/applied/:id",
  ...applyAuth,
  validate([param("id").isInt({ min: 1 })]),
  controller.removeOrderDiscount
);

module.exports = router;
void bool;
void percentage;
