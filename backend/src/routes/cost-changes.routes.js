/**
 * Inventory cost-change routes (feature 5.23).
 * Mounted at `/api/v1/inventory/cost-changes`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query, param, idParam } = require("../utils/validation");
const controller = require("../controllers/cost_change.controller");

const router = Router();

const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.SETTINGS_VIEW]),
];

const SOURCES = ["purchase", "recipe", "manual", "wastage", "revaluation", "import", "production"];

router.get(
  "/",
  ...guard,
  validate([
    query("inventory_item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("source").optional({ values: "falsy" }).isIn(SOURCES),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.list
);

router.get(
  "/summary",
  ...guard,
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.summary
);

router.post(
  "/",
  ...guard,
  validate([
    body("inventory_item_id").isInt({ min: 1 }),
    body("source").isIn(SOURCES),
    body("new_cost").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("new_cost_minor").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("reference_type").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("reference_id").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("note").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
    body("update_item").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.record
);

router.get("/items/:itemId", ...guard, validate([param("itemId").isInt({ min: 1 })]), controller.history);

module.exports = router;
