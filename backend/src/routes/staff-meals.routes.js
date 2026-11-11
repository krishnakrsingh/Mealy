/**
 * Staff meal routes (feature 4.25). Mounted at `/api/v1/staff-meals`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query, idParam, requiredString } = require("../utils/validation");
const controller = require("../controllers/staff_meal.controller");

const router = Router();

const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW]),
];

router.get(
  "/",
  ...guard,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["pending", "approved", "rejected", "charged"]),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.list
);

router.get(
  "/deductions",
  ...guard,
  validate([
    query("employee_id").isInt({ min: 1 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.deductions
);

router.post(
  "/",
  ...guard,
  validate([
    body("employee_id").isInt({ min: 1 }),
    requiredString("name", { max: 200 }),
    body("quantity").optional({ values: "falsy" }).isInt({ min: 1, max: 99 }),
    body("unit_cost").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("unit_cost_minor").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("charge_type").optional({ values: "falsy" }).isIn(["free", "discount", "full"]),
    body("discount_percent").optional({ values: "falsy" }).isFloat({ min: 0, max: 100 }),
    body("menu_item_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "null" }).isInt({ min: 1 }),
    body("notes").optional({ values: "falsy" }).isString().isLength({ max: 500 }),
  ]),
  controller.create
);

router.get("/:id", ...guard, validate([idParam("id")]), controller.get);

router.post(
  "/:id/approve",
  ...guard,
  validate([idParam("id"), body("charge").optional({ values: "falsy" }).isBoolean()]),
  controller.approve
);

router.post(
  "/:id/reject",
  ...guard,
  validate([idParam("id"), body("reason").optional({ values: "falsy" }).isString().isLength({ max: 200 })]),
  controller.reject
);

module.exports = router;
