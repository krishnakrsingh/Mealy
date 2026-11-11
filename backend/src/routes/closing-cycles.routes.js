const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, query, body } = require("../utils/validation");
const controller = require("../controllers/closing_cycle.controller");

const router = Router();

const configValidation = [
  body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  body("start_time").optional({ values: "falsy" }).matches(/^\d{2}:\d{2}(:\d{2})?$/),
  body("end_time").optional({ values: "falsy" }).matches(/^\d{2}:\d{2}(:\d{2})?$/),
  body("cross_midnight").optional().isIn([0, 1, true, false, "0", "1"]),
  body("enforce_block").optional().isIn([0, 1, true, false, "0", "1"]),
  body("auto_close_enabled").optional().isIn([0, 1, true, false, "0", "1"]),
  body("auto_close_payment_method_id").optional({ values: "null" }).isInt({ min: 1 }),
  body("auto_close_print").optional().isIn([0, 1, true, false, "0", "1"]),
  body("carry_forward_enabled").optional().isIn([0, 1, true, false, "0", "1"]),
  body("idle_clockout_minutes").optional().isInt({ min: 0, max: 10080 }),
];

const outletBody = [body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 })];
const dryRunBody = [
  body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  body("dry_run").optional().isBoolean(),
];

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW])];
const admin = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.SETTINGS_VIEW])];

router.get(
  "/config",
  ...auth,
  validate([query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.getConfig
);

router.put("/config", ...admin, validate(configValidation), controller.saveConfig);

router.get(
  "/preview",
  ...auth,
  validate([query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 })]),
  controller.preview
);

router.post("/start-closing", ...admin, validate(outletBody), controller.startClosing);

router.post("/complete-close", ...admin, validate(dryRunBody), controller.completeClose);

router.get(
  "/opening-balance",
  ...auth,
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("business_date").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.getOpeningBalance
);

router.post("/auto-clockout", ...admin, validate([body("threshold_minutes").optional({ values: "null" }).isInt({ min: 1, max: 10080 }), body("dry_run").optional().isBoolean()]), controller.runAutoClockOut);

module.exports = router;

