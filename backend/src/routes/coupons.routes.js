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
} = require("../utils/validation");
const controller = require("../controllers/coupon.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.BILLING_DISCOUNTS_MANAGE])];

router.get(
  "/",
  ...auth,
  validate([query("is_active").optional({ values: "falsy" }).isIn(["0", "1"])]),
  controller.getCoupons
);

router.post(
  "/",
  ...auth,
  validate([
    requiredString("code", { max: 64 }),
    body("type").optional().isIn(["percentage", "fixed"]),
    body("value").optional().isFloat({ min: 0 }),
    body("usage_limit").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("per_user_limit").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("is_stackable").optional().isBoolean(),
    body("first_order_only").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
  ]),
  controller.createCoupon
);

router.get(
  "/validate",
  ...auth,
  validate([requiredString("code", { max: 64 })]),
  controller.validateCoupon
);

router.post(
  "/validate",
  ...auth,
  validate([
    requiredString("code", { max: 64 }),
    body("order_total_minor").optional().isInt({ min: 0 }),
    body("applied_coupon_ids").optional().isArray(),
  ]),
  controller.validateCoupon
);

router.post(
  "/redeem",
  ...auth,
  validate([
    requiredString("code", { max: 64 }),
    body("order_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("invoice_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("order_total_minor").optional().isInt({ min: 0 }),
  ]),
  controller.redeemCoupon
);

router.get(
  "/redemptions",
  ...auth,
  validate([query("coupon_id").optional({ values: "falsy" }).isInt({ min: 0 })]),
  controller.getRedemptions
);

router.get(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.getCoupon
);

router.patch(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 }), requiredString("code", { max: 64 })]),
  controller.updateCoupon
);

router.delete(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteCoupon
);

module.exports = router;
