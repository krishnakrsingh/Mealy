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
  param,
  query,
  requiredString,
  optionalString,
  idParam,
  minorAmount,
} = require("../utils/validation");
const controller = require("../controllers/payroll.controller");

const router = Router();

/** Reading payroll calculations, draft runs, and profiles */
const PAYROLL_READ_PERMISSIONS = [PERMISSIONS.STAFF_PAYROLL_VIEW, PERMISSIONS.STAFF_PAYROLL_MANAGE];

/** Executive approval and payout execution */
const PAYROLL_ADMIN_PERMISSIONS = [PERMISSIONS.STAFF_PAYROLL_MANAGE];

/* -------------------------------------------------------------------------- */
/* Pay profiles                                                                */
/* -------------------------------------------------------------------------- */

router.get(
  "/pay-profiles",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    query("includeInactive").optional({ values: "falsy" }).isBoolean(),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("pay_type")
      .optional({ values: "falsy" })
      .isIn(["hourly", "daily", "monthly", "weekly", "per_shift", "per_cover", "commission"]),
  ]),
  controller.listPayProfiles
);

router.post(
  "/pay-profiles",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([
    requiredString("name", { max: 150 }),
    body("pay_type").isIn([
      "hourly",
      "daily",
      "monthly",
      "weekly",
      "per_shift",
      "per_cover",
      "commission",
    ]),
    body("rate").isFloat({ min: 0 }),
    body("overtime_multiplier").optional({ values: "falsy" }).isFloat({ min: 1 }),
    body("working_days_per_month").optional({ values: "falsy" }).isFloat({ min: 1, max: 31 }),
    body("working_hours_per_day").optional({ values: "falsy" }).isFloat({ min: 1, max: 24 }),
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createPayProfile
);

router.patch(
  "/pay-profiles/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("name", { max: 150 }),
    body("pay_type")
      .optional({ values: "falsy" })
      .isIn(["hourly", "daily", "monthly", "weekly", "per_shift", "per_cover", "commission"]),
    body("rate").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("overtime_multiplier").optional({ values: "falsy" }).isFloat({ min: 1 }),
    body("working_days_per_month").optional({ values: "falsy" }).isFloat({ min: 1, max: 31 }),
    body("working_hours_per_day").optional({ values: "falsy" }).isFloat({ min: 1, max: 24 }),
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updatePayProfile
);

router.delete(
  "/pay-profiles/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([idParam("id")]),
  controller.deletePayProfile
);

/* -------------------------------------------------------------------------- */
/* Labour cost                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  "/labour-cost",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    query("from").isISO8601(),
    query("to").isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.labourCost
);

router.get(
  "/labour-cost/export",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    query("from").isISO8601(),
    query("to").isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.exportLabourCost
);

/* -------------------------------------------------------------------------- */
/* Tip distributions                                                           */
/* -------------------------------------------------------------------------- */

router.get(
  "/tips",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    query("business_date").optional({ values: "falsy" }).isISO8601(),
    query("status").optional({ values: "falsy" }).isIn(["draft", "approved", "paid"]),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listTips
);

router.post(
  "/tips",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    body("business_date").isISO8601(),
    body("shift_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    minorAmount("pool_minor"),
    body("allocations").isArray({ min: 1, max: 100 }),
    body("allocations.*.employee_id").isInt({ min: 1 }),
    body("allocations.*.weight").optional({ values: "falsy" }).isFloat({ min: 0 }),
  ]),
  controller.createTip
);

router.get(
  "/tips/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([idParam("id")]),
  controller.getTip
);

router.post(
  "/tips/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([idParam("id")]),
  controller.approveTip
);

router.post(
  "/tips/:id/pay",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([idParam("id")]),
  controller.payTip
);

/* -------------------------------------------------------------------------- */
/* Payroll runs                                                                */
/* -------------------------------------------------------------------------- */

router.get(
  "/runs",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isIn(["draft", "processing", "completed", "cancelled"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listRuns
);

router.post(
  "/runs",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([
    body("period_start").isISO8601(),
    body("period_end").isISO8601(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
  ]),
  controller.createRun
);

router.get(
  "/runs/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([idParam("id")]),
  controller.getRun
);

router.post(
  "/runs/:id/process",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([idParam("id")]),
  controller.processRun
);

router.post(
  "/runs/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([idParam("id")]),
  controller.approveRun
);

router.post(
  "/runs/:id/pay",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([idParam("id")]),
  controller.payRun
);

router.post(
  "/runs/:id/cancel",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([idParam("id")]),
  controller.cancelRun
);

/* -------------------------------------------------------------------------- */
/* Payslips                                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  "/slips/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_READ_PERMISSIONS),
  validate([idParam("id")]),
  controller.getSlip
);

router.post(
  "/slips/:id/adjustments",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(PAYROLL_ADMIN_PERMISSIONS),
  validate([
    idParam("id"),
    body("kind").isIn(["bonus", "deduction"]),
    body("amount").isFloat({ min: 0 }),
    optionalString("note", { max: 500 }),
  ]),
  controller.addAdjustment
);

module.exports = router;
