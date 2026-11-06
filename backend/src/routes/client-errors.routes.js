const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSuperAdmin } = require("../middlewares/auth.middleware");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/client_error.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Reporting (the front-end error boundary)                                    */
/* -------------------------------------------------------------------------- */

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  validate([
    body("message").isString().trim().isLength({ min: 1, max: 1000 }),
    body("stack").optional({ values: "falsy" }).isString(),
    body("route").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("component").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("level").optional({ values: "falsy" }).isIn(["error", "warning"]),
  ]),
  controller.reportError
);

/* -------------------------------------------------------------------------- */
/* Bug reports                                                                  */
/* -------------------------------------------------------------------------- */

router.post(
  "/bug-reports",
  isLoggedIn,
  isAuthenticated,
  validate([
    body("title").isString().trim().isLength({ min: 3, max: 255 }),
    body("description").isString().trim().isLength({ min: 3, max: 8000 }),
    body("screenshotPath").optional({ values: "falsy" }).isString().trim().isLength({ max: 500 }),
    body("route").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    body("useAI").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createBugReport
);

router.get(
  "/bug-reports",
  isLoggedIn,
  isAuthenticated,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["new", "triaged", "in_progress", "resolved", "closed"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listBugReports
);

router.patch(
  "/bug-reports/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be a bug report id"),
    body("status").isIn(["new", "triaged", "in_progress", "resolved", "closed"]),
  ]),
  controller.setBugReportStatus
);

/* -------------------------------------------------------------------------- */
/* Security alerts                                                              */
/* -------------------------------------------------------------------------- */

router.get(
  "/security-alerts",
  isLoggedIn,
  isAuthenticated,
  validate([
    query("status").optional({ values: "falsy" }).isIn(["open", "acknowledged", "resolved", "dismissed"]),
    query("ruleCode").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    query("severity").optional({ values: "falsy" }).isIn(["low", "medium", "high", "critical"]),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listAlerts
);

router.post(
  "/security-alerts/scan",
  isLoggedIn,
  isAuthenticated,
  validate([body("sinceDays").optional({ values: "falsy" }).isInt({ min: 1, max: 30 })]),
  controller.scanAlerts
);

router.patch(
  "/security-alerts/:id",
  isLoggedIn,
  isAuthenticated,
  isSuperAdmin,
  validate([
    param("id").isInt({ min: 1 }).withMessage("must be an alert id"),
    body("status").isIn(["open", "acknowledged", "resolved", "dismissed"]),
  ]),
  controller.setAlertStatus
);

/* -------------------------------------------------------------------------- */
/* Errors                                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/routes",
  isLoggedIn,
  isAuthenticated,
  controller.listRoutes
);

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  validate([
    query("level").optional({ values: "falsy" }).isIn(["error", "warning"]),
    query("route").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("username").optional({ values: "falsy" }).isString().trim().isLength({ max: 255 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.listErrors
);

module.exports = router;
