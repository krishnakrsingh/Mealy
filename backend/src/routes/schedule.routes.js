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
const controller = require("../controllers/schedule.controller");

const router = Router();

const WORKFORCE_READ_PERMISSIONS = [PERMISSIONS.STAFF_ATTENDANCE_VIEW, PERMISSIONS.STAFF_SHIFTS_MANAGE, PERMISSIONS.STAFF_VIEW];
const WORKFORCE_MANAGE_PERMISSIONS = [PERMISSIONS.STAFF_SHIFTS_MANAGE];

/**
 * A wall-clock time (`HH:MM` or `HH:MM:SS`).
 *
 * `isISO8601` does not accept a bare time, so the roster needs its own
 * validator.
 *
 * @param {string} field
 * @param {object} [options]
 * @param {boolean} [options.optional]
 */
const timeString = (field, { optional = false } = {}) => {
  const chain = body(field);
  if (optional) chain.optional({ values: "falsy" });
  return chain.custom((value) => {
    if (value === undefined || value === null || value === "") return true;
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(value).trim())) return true;
    throw new Error("must be a time in HH:MM or HH:MM:SS");
  });
};

/* -------------------------------------------------------------------------- */
/* Shift templates                                                             */
/* -------------------------------------------------------------------------- */

router.get(
  "/templates",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  controller.listTemplates
);

router.post(
  "/templates",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    requiredString("name", { max: 120 }),
    timeString("start_time"),
    timeString("end_time"),
    body("break_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 480 }),
    body("grace_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 120 }),
    optionalString("color", { max: 16 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createTemplate
);

router.patch(
  "/templates/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    optionalString("name", { max: 120 }),
    timeString("start_time"),
    timeString("end_time"),
    body("break_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 480 }),
    body("grace_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 120 }),
    optionalString("color", { max: 16 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateTemplate
);

router.delete(
  "/templates/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deleteTemplate
);

/* -------------------------------------------------------------------------- */
/* Public holidays                                                             */
/* -------------------------------------------------------------------------- */

router.get(
  "/holidays",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listHolidays
);

router.post(
  "/holidays",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    body("holiday_date").isISO8601(),
    requiredString("name", { max: 150 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_optional").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createHoliday
);

router.patch(
  "/holidays/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    body("holiday_date").optional({ values: "falsy" }).isISO8601(),
    optionalString("name", { max: 150 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("is_optional").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.updateHoliday
);

router.delete(
  "/holidays/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deleteHoliday
);

/* -------------------------------------------------------------------------- */
/* Roster                                                                      */
/* -------------------------------------------------------------------------- */

router.get(
  "/roster",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_READ_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.listRoster
);

router.post(
  "/roster/week",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    body("week_start").isISO8601(),
    body("assignments").optional({ values: "falsy" }).isArray({ max: 200 }),
    body("shifts").optional({ values: "falsy" }).isArray({ max: 500 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("role", { max: 64 }),
    body("strict").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createWeek
);

router.post(
  "/roster/copy-week",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    body("source_week").isISO8601(),
    body("target_week").isISO8601(),
    body("employee_ids").optional({ values: "falsy" }).isArray({ max: 200 }),
    body("employee_ids.*").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("role", { max: 64 }),
    body("strict").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.copyWeek
);

router.patch(
  "/roster/shifts/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([
    idParam("id"),
    timeString("start_time", { optional: true }),
    timeString("end_time", { optional: true }),
    body("break_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 480 }),
    optionalString("role", { max: 64 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("status")
      .optional({ values: "falsy" })
      .isIn(["scheduled", "confirmed", "swapped", "completed", "absent"]),
    body("shift_template_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.updateShift
);

router.delete(
  "/roster/shifts/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_MANAGE_PERMISSIONS),
  validate([idParam("id")]),
  controller.deleteShift
);

module.exports = router;
