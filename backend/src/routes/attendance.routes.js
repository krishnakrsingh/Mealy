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
const controller = require("../controllers/attendance.controller");

const router = Router();

const WORKFORCE_PERMISSIONS = [PERMISSIONS.STAFF_ATTENDANCE_MANAGE];
const SELF_PERMISSIONS = [PERMISSIONS.STAFF_ATTENDANCE_VIEW, PERMISSIONS.POS_ACCESS];

/* -------------------------------------------------------------------------- */
/* Clock in / out                                                              */
/* -------------------------------------------------------------------------- */

router.post(
  "/clock-in",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(SELF_PERMISSIONS),
  validate([
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("date").optional({ values: "falsy" }).isISO8601(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("method").optional({ values: "falsy" }).isIn(["app", "qr", "manual", "auto"]),
    optionalString("notes", { max: 500 }),
  ]),
  controller.clockIn
);

router.post(
  "/clock-out",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(SELF_PERMISSIONS),
  validate([
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("date").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 500 }),
  ]),
  controller.clockOut
);

router.post(
  "/break/start",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(SELF_PERMISSIONS),
  validate([
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("date").optional({ values: "falsy" }).isISO8601(),
    body("break_type").optional({ values: "falsy" }).isIn(["meal", "rest", "other"]),
  ]),
  controller.startBreak
);

router.post(
  "/break/end",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(SELF_PERMISSIONS),
  validate([
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("date").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.endBreak
);

router.post(
  "/bulk-clock-in",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    body("employee_ids").isArray({ min: 1, max: 200 }),
    body("employee_ids.*").isInt({ min: 1 }),
    body("date").optional({ values: "falsy" }).isISO8601(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("method").optional({ values: "falsy" }).isIn(["app", "qr", "manual", "auto"]),
    optionalString("notes", { max: 500 }),
  ]),
  controller.bulkClockIn
);

/* -------------------------------------------------------------------------- */
/* Venue clock-in QR                                                           */
/* -------------------------------------------------------------------------- */

router.get(
  "/qr/secret",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  controller.listQrSecrets
);

router.post(
  "/qr/secret",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("label", { max: 120 }),
    body("ttl_seconds").optional({ values: "falsy" }).isInt({ min: 60, max: 86400 }),
  ]),
  controller.generateQrSecret
);

router.post(
  "/qr/secret/:id/revoke",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id")]),
  controller.revokeQrSecret
);

router.post(
  "/qr/clock-in",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(SELF_PERMISSIONS),
  validate([
    requiredString("qr_payload", { max: 2048 }),
    body("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.qrClockIn
);

/* -------------------------------------------------------------------------- */
/* Reads and exports                                                           */
/* -------------------------------------------------------------------------- */

router.get(
  "/summary",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.attendanceSummary
);

router.get(
  "/export",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    query("from").isISO8601(),
    query("to").isISO8601(),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.exportAttendance
);

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("employee_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status")
      .optional({ values: "falsy" })
      .isIn(["present", "absent", "late", "half_day", "leave", "holiday", "week_off"]),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  controller.listAttendance
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([idParam("id")]),
  controller.getEntry
);

router.patch(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WORKFORCE_PERMISSIONS),
  validate([
    idParam("id"),
    body("clock_in_at").optional({ values: "falsy" }).isISO8601(),
    body("clock_out_at").optional({ values: "falsy" }).isISO8601(),
    body("break_minutes").optional({ values: "falsy" }).isInt({ min: 0, max: 1440 }),
    body("status")
      .optional({ values: "falsy" })
      .isIn(["present", "absent", "late", "half_day", "leave", "holiday", "week_off"]),
    requiredString("reason", { max: 500 }),
  ]),
  controller.correctEntry
);

module.exports = router;
