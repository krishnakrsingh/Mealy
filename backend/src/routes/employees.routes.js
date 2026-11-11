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
const controller = require("../controllers/employee.controller");

const router = Router();

/** Reading workforce master data (reports, rosters, payroll calculation) */
const WORKFORCE_READ_PERMISSIONS = [PERMISSIONS.STAFF_VIEW];

/** Managing workforce master data (hiring, editing, terminating, organization structure) */
const WORKFORCE_MANAGE_PERMISSIONS = [PERMISSIONS.STAFF_CREATE, PERMISSIONS.STAFF_UPDATE, PERMISSIONS.STAFF_DELETE];

/** Every staff member may read their own record. */
const SELF_PERMISSIONS = [PERMISSIONS.STAFF_VIEW, PERMISSIONS.POS_ACCESS];

/* -------------------------------------------------------------------------- */
/* Departments                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  "/departments",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([query("includeInactive").optional({ values: "falsy" }).isBoolean()]),
  controller.listDepartments
);

router.post(
  "/departments",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    requiredString("name", { max: 120 }),
    optionalString("description", { max: 255 }),
    optionalString("cost_center", { max: 50 }),
  ]),
  controller.createDepartment
);

router.patch(
  "/departments/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    optionalString("description", { max: 255 }),
    optionalString("cost_center", { max: 50 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateDepartment
);

router.delete(
  "/departments/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deleteDepartment
);

/* -------------------------------------------------------------------------- */
/* Positions                                                                   */
/* -------------------------------------------------------------------------- */

router.get(
  "/positions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([
    query("includeInactive").optional({ values: "falsy" }).isBoolean(),
    query("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listPositions
);

router.post(
  "/positions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    requiredString("name", { max: 120 }),
    body("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("default_hourly_rate").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createPosition
);

router.patch(
  "/positions/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    body("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("default_hourly_rate").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updatePosition
);

router.delete(
  "/positions/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deletePosition
);

/* -------------------------------------------------------------------------- */
/* Cost centres                                                                */
/* -------------------------------------------------------------------------- */

router.get(
  "/cost-centers",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([query("includeInactive").optional({ values: "falsy" }).isBoolean()]),
  controller.listCostCenters
);

router.post(
  "/cost-centers",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    requiredString("name", { max: 120 }),
    optionalString("code", { max: 50 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createCostCenter
);

router.patch(
  "/cost-centers/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    optionalString("code", { max: 50 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateCostCenter
);

router.delete(
  "/cost-centers/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deleteCostCenter
);

/* -------------------------------------------------------------------------- */
/* Self service                                                                */
/* -------------------------------------------------------------------------- */

router.get(
  "/me",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(SELF_PERMISSIONS),
  controller.getMyProfile
);

/**
 * The staff logins that are still free to be linked to an employee.
 */
router.get(
  "/logins",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  controller.listLinkableLogins
);

/* -------------------------------------------------------------------------- */
/* Employees                                                                   */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isString(),
    query("employment_type").optional({ values: "falsy" }).isString(),
    query("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("search").optional({ values: "falsy" }).isString().isLength({ max: 120 }),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listEmployees
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([idParam("id")]),
  controller.getEmployee
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    requiredString("full_name", { max: 200 }),
    optionalString("employee_code", { max: 50 }),
    optionalString("email", { max: 255 }),
    optionalString("phone", { max: 20 }),
    optionalString("designation", { max: 120 }),
    optionalString("username", { max: 255 }),
    optionalString("notes", { max: 500 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("position_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("employment_type")
      .optional({ values: "falsy" })
      .isIn(["full_time", "part_time", "contract", "intern", "probation", "seasonal"]),
    body("status")
      .optional({ values: "falsy" })
      .isIn(["active", "on_leave", "suspended", "terminated", "resigned"]),
    body("date_joined").optional({ values: "falsy" }).isISO8601(),
    body("date_left").optional({ values: "falsy" }).isISO8601(),
    body("hourly_rate").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("monthly_salary").optional({ values: "falsy" }).isFloat({ min: 0 }),
  ]),
  controller.createEmployee
);

router.patch(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("full_name", { max: 200 }),
    optionalString("employee_code", { max: 50 }),
    optionalString("email", { max: 255 }),
    optionalString("phone", { max: 20 }),
    optionalString("designation", { max: 120 }),
    optionalString("username", { max: 255 }),
    optionalString("notes", { max: 500 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("department_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("position_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("employment_type")
      .optional({ values: "falsy" })
      .isIn(["full_time", "part_time", "contract", "intern", "probation", "seasonal"]),
    body("status")
      .optional({ values: "falsy" })
      .isIn(["active", "on_leave", "suspended", "terminated", "resigned"]),
    body("date_joined").optional({ values: "falsy" }).isISO8601(),
    body("date_left").optional({ values: "falsy" }).isISO8601(),
    body("hourly_rate").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("monthly_salary").optional({ values: "falsy" }).isFloat({ min: 0 }),
  ]),
  controller.updateEmployee
);

router.post(
  "/:id/terminate",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    body("date_left").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 500 }),
  ]),
  controller.terminateEmployee
);

module.exports = router;
