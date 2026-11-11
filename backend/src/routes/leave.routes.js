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
} = require("../utils/validation");
const controller = require("../controllers/leave.controller");

const router = Router();

const WORKFORCE_PERMISSIONS = [PERMISSIONS.STAFF_SHIFTS_MANAGE];

/* -------------------------------------------------------------------------- */
/* Leave types                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  "/types",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([query("includeInactive").optional({ values: "falsy" }).isBoolean()]),
  controller.listTypes
);

router.post(
  "/types",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    requiredString("name", { max: 120 }),
    body("is_paid").optional({ values: "falsy" }).isBoolean(),
    body("annual_quota").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("max_consecutive_days").optional({ values: "falsy" }).isInt({ min: 1, max: 365 }),
    body("carry_forward").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createType
);

router.patch(
  "/types/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    body("is_paid").optional({ values: "falsy" }).isBoolean(),
    body("annual_quota").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("max_consecutive_days").optional({ values: "falsy" }).isInt({ min: 1, max: 365 }),
    body("carry_forward").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateType
);

router.delete(
  "/types/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deleteType
);

/* -------------------------------------------------------------------------- */
/* Balances and ledger                                                         */
/* -------------------------------------------------------------------------- */

router.get(
  "/balances",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("year").optional({ values: "falsy" }).isInt({ min: 2000, max: 2100 }),
  ]),
  controller.listBalances
);

router.post(
  "/balances",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    body("employee_id").isInt({ min: 1 }),
    body("leave_type_id").isInt({ min: 1 }),
    body("year").optional({ values: "falsy" }).isInt({ min: 2000, max: 2100 }),
    body("entitled").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("carried_forward").optional({ values: "falsy" }).isFloat({ min: 0 }),
    optionalString("note", { max: 500 }),
  ]),
  controller.setBalance
);

router.get(
  "/ledger",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("year").optional({ values: "falsy" }).isInt({ min: 2000, max: 2100 }),
    query("leave_type_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 500 }),
  ]),
  controller.listLedger
);

/* -------------------------------------------------------------------------- */
/* Leave requests                                                              */
/* -------------------------------------------------------------------------- */

router.get(
  "/requests",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    query("status")
      .optional({ values: "falsy" })
      .isIn(["pending", "approved", "rejected", "cancelled"]),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listRequests
);

router.get(
  "/requests/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id")]),
  controller.getRequest
);

router.post(
  "/requests",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    body("employee_id").isInt({ min: 1 }),
    body("leave_type_id").isInt({ min: 1 }),
    body("from_date").isISO8601(),
    body("to_date").optional({ values: "falsy" }).isISO8601(),
    optionalString("reason", { max: 500 }),
    body("half_day").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createRequest
);

router.post(
  "/requests/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id"), optionalString("note", { max: 500 })]),
  controller.approveRequest
);

router.post(
  "/requests/:id/reject",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id"), optionalString("note", { max: 500 })]),
  controller.rejectRequest
);

router.post(
  "/requests/:id/cancel",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id"), optionalString("note", { max: 500 })]),
  controller.cancelRequest
);

module.exports = router;
