const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query, requiredString } = require("../utils/validation");
const controller = require("../controllers/number_policy.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

router.get(
  "/",
  ...auth,
  controller.getNumberPolicies
);

router.post(
  "/",
  ...auth,
  validate([
    body("entity").isIn(["order", "invoice", "token", "kot", "purchase_order", "grn"]),
    requiredString("pattern", { max: 191 }),
    body("padding").optional().isInt({ min: 1, max: 12 }),
    body("reset").optional().isIn(["never", "daily", "monthly", "yearly"]),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_active").optional().isBoolean(),
  ]),
  controller.saveNumberPolicy
);

router.get(
  "/preview",
  ...auth,
  validate([
    query("entity").isIn(["order", "invoice", "token", "kot", "purchase_order", "grn"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.previewNumber
);

router.get(
  "/next",
  ...auth,
  validate([
    query("entity").isIn(["order", "invoice", "token", "kot", "purchase_order", "grn"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getNextNumber
);

router.get(
  "/:entity",
  ...auth,
  validate([
    param("entity").isIn(["order", "invoice", "token", "kot", "purchase_order", "grn"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getNumberPolicy
);

router.patch(
  "/:id",
  ...auth,
  validate([
    param("id").isInt({ min: 1 }),
    body("entity").isIn(["order", "invoice", "token", "kot", "purchase_order", "grn"]),
    requiredString("pattern", { max: 191 }),
  ]),
  controller.saveNumberPolicy
);

router.delete(
  "/:id",
  ...auth,
  validate([param("id").isInt({ min: 1 })]),
  controller.deleteNumberPolicy
);

module.exports = router;
