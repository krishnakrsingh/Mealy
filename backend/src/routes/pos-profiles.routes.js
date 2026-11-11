/**
 * POS profiles — the per terminal payment method allow-list.
 *
 *   GET    /api/v1/pos-profiles           list the profiles
 *   GET    /api/v1/pos-profiles/effective the effective allow-list
 *   POST   /api/v1/pos-profiles           create a profile
 *   GET    /api/v1/pos-profiles/:id       read a profile
 *   PATCH  /api/v1/pos-profiles/:id       update a profile
 *   DELETE /api/v1/pos-profiles/:id       delete a profile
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
} = require("../utils/validation");
const controller = require("../controllers/pos_profile.controller");

const router = Router();

const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.POS_ACCESS]),
];

router.get(
  "/",
  ...auth,
  controller.list
);

router.get(
  "/effective",
  ...auth,
  validate([query("profile_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.effective
);

router.post(
  "/",
  ...auth,
  validate([
    requiredString("name", { max: 150 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("allowed_payment_method_ids").optional().isArray(),
    body("allow_refunds").optional().isBoolean(),
    body("print_format").optional().isIn(["standard", "compact", "detailed", "kiosk"]),
    body("allow_negative_stock").optional().isBoolean(),
    body("is_default").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
  ]),
  controller.create
);

router.get(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.get
);

router.patch(
  "/:id",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("name").optional().isString().isLength({ max: 150 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("allowed_payment_method_ids").optional().isArray(),
    body("allow_refunds").optional().isBoolean(),
    body("print_format").optional().isIn(["standard", "compact", "detailed", "kiosk"]),
    body("allow_negative_stock").optional().isBoolean(),
    body("is_default").optional().isBoolean(),
    body("is_active").optional().isBoolean(),
  ]),
  controller.update
);

router.delete(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.remove
);

module.exports = router;
