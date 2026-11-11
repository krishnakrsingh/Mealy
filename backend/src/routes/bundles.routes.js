/**
 * Combo / bundle routes (feature 1.21). Mounted at `/api/v1/bundles`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, idParam, body, requiredString, optionalString } = require("../utils/validation");
const controller = require("../controllers/bundle.controller");

const router = Router();

const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW]),
];

const itemRules = [
  body("items").isArray({ min: 1, max: 100 }),
  body("items.*.menu_item_id").isInt({ min: 1 }),
  body("items.*.quantity").optional({ values: "null" }).isInt({ min: 1, max: 100 }),
  body("items.*.is_choice").optional({ values: "null" }).isBoolean(),
  body("items.*.choice_group").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
];

router.get("/", ...guard, controller.list);

router.post(
  "/",
  ...guard,
  validate([
    requiredString("name", { max: 150 }),
    optionalString("description", { max: 500 }),
    body("pricing_mode").isIn(["fixed", "component_discount"]),
    body("price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("price_minor").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("discount_type").optional({ values: "falsy" }).isIn(["none", "percent", "amount"]),
    body("discount_value").optional({ values: "falsy" }).isFloat({ min: 0 }),
    ...itemRules,
  ]),
  controller.create
);

router.get("/:id", ...guard, validate([idParam("id")]), controller.get);

router.put(
  "/:id",
  ...guard,
  validate([
    idParam("id"),
    optionalString("name", { max: 150 }),
    optionalString("description", { max: 500 }),
    body("pricing_mode").optional({ values: "falsy" }).isIn(["fixed", "component_discount"]),
    body("price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("price_minor").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("discount_type").optional({ values: "falsy" }).isIn(["none", "percent", "amount"]),
    body("discount_value").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("items").optional({ values: "null" }).isArray({ min: 1, max: 100 }),
  ]),
  controller.update
);

router.delete("/:id", ...guard, validate([idParam("id")]), controller.remove);

router.post(
  "/:id/price",
  ...guard,
  validate([idParam("id"), body("selection").isArray({ max: 100 })]),
  controller.price
);

module.exports = router;
