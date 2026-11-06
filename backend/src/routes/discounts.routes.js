const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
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

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([SCOPES.POS])];

/* --- discount reasons (must come before /:id) ------------------------- */

router.get(
  "/reasons",
  ...auth,
  controller.getDiscountReasons
);

router.post(
  "/reasons",
  ...auth,
  validate([
    requiredString("reason", { max: 255 }),
    optionalString("requires_manager"),
  ]),
  controller.createDiscountReason
);

router.patch(
  "/reasons/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("reason", { max: 255 })]),
  controller.updateDiscountReason
);

router.delete(
  "/reasons/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteDiscountReason
);

/* --- void reasons ----------------------------------------------------- */

router.get(
  "/void-reasons",
  ...auth,
  validate([query("applies_to").optional({ values: "falsy" }).isIn(["order", "order_item", "payment", "table"])]),
  controller.getVoidReasons
);

router.post(
  "/void-reasons",
  ...auth,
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
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("reason", { max: 255 })]),
  controller.updateVoidReason
);

router.delete(
  "/void-reasons/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteVoidReason
);

/* --- discounts -------------------------------------------------------- */

router.get(
  "/",
  ...auth,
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
  ...auth,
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
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getDiscount
);

router.patch(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("name", { max: 150 })]),
  controller.updateDiscount
);

router.delete(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteDiscount
);

/* --- applying discounts to an order ----------------------------------- */

router.get(
  "/order/:orderId",
  ...auth,
  validate([param("orderId").isInt({ min: 1 })]),
  controller.getOrderDiscounts
);

router.post(
  "/order/:orderId/apply",
  ...auth,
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
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.removeOrderDiscount
);

module.exports = router;
void bool;
void percentage;
