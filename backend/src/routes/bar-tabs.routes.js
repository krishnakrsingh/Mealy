/**
 * Bar tab routes (feature 1.24). Mounted at `/api/v1/bar-tabs`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query, param, idParam, requiredString } = require("../utils/validation");
const controller = require("../controllers/bar_tab.controller");

const router = Router();

const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW]),
];

router.get(
  "/",
  ...guard,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "closed", "void"]),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.list
);

router.post(
  "/",
  ...guard,
  validate([
    requiredString("name", { max: 150 }),
    body("outlet_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("table_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("customer_id").optional({ values: "falsy" }).isString().trim().isLength({ max: 20 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  controller.create
);

router.get("/:id", ...guard, validate([idParam("id")]), controller.get);

router.post(
  "/:id/items",
  ...guard,
  validate([
    idParam("id"),
    requiredString("name", { max: 200 }),
    body("quantity").optional({ values: "falsy" }).isInt({ min: 1, max: 999 }),
    body("unit_price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("unit_price_minor").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("menu_item_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.addItem
);

router.post(
  "/:id/items/:itemId/void",
  ...guard,
  validate([idParam("id"), param("itemId").isInt({ min: 1 }), requiredString("reason", { max: 200 })]),
  controller.voidItem
);

router.post(
  "/:id/close",
  ...guard,
  validate([
    idParam("id"),
    body("order_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  controller.close
);

router.post(
  "/:id/void",
  ...guard,
  validate([idParam("id"), requiredString("reason", { max: 200 })]),
  controller.void
);

module.exports = router;
