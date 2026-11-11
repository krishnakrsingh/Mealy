const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  validate,
  body,
  query,
  requiredString,
  optionalString,
  idParam,
} = require("../utils/validation");
const controller = require("../controllers/expense.controller");

const router = Router();

const auth = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW]),
];

router.get(
  "/",
  ...auth,
  validate([
    query("category").optional({ values: "falsy" }).isLength({ max: 120 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("scope").optional({ values: "falsy" }).isIn(["outlet", "head_office"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  controller.getExpenses
);

router.get(
  "/summary/monthly",
  ...auth,
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getMonthlySummary
);

router.post(
  "/",
  ...auth,
  validate([
    requiredString("category", { max: 120 }),
    body("expense_date").isISO8601(),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
    optionalString("description", { max: 500 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("scope").optional().isIn(["outlet", "head_office"]),
    body("is_recurring").optional().isBoolean(),
    optionalString("recurrence_rule", { max: 64 }),
    optionalString("payment_method", { max: 64 }),
    body("account_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("vendor", { max: 191 }),
    optionalString("reference", { max: 191 }),
    optionalString("attachment", { max: 500 }),
    body("status").optional().isIn(["draft", "posted", "cancelled"]),
  ]),
  controller.createExpense
);

router.get("/:id", ...auth, validate([idParam("id")]), controller.getExpense);

router.patch(
  "/:id",
  ...auth,
  validate([
    idParam("id"),
    optionalString("category", { max: 120 }),
    optionalString("description", { max: 500 }),
    body("amount").optional().isFloat({ min: 0 }),
    body("amount_minor").optional().isInt({ min: 0 }),
    body("expense_date").optional().isISO8601(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("scope").optional().isIn(["outlet", "head_office"]),
    body("is_recurring").optional().isBoolean(),
    optionalString("recurrence_rule", { max: 64 }),
    optionalString("payment_method", { max: 64 }),
    body("account_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("vendor", { max: 191 }),
    optionalString("reference", { max: 191 }),
    optionalString("attachment", { max: 500 }),
    body("status").optional().isIn(["draft", "posted", "cancelled"]),
  ]),
  controller.updateExpense
);

router.delete("/:id", ...auth, validate([idParam("id")]), controller.deleteExpense);

module.exports = router;
