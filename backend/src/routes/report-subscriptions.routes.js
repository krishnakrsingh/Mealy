const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param } = require("../utils/validation");
const controller = require("../controllers/report_subscription.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const scope = authorize([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW]);

router.get("/", ...auth, scope, controller.listSubscriptions);

router.get(
  "/:id",
  ...auth,
  scope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.getSubscription
);

router.post(
  "/",
  ...auth,
  scope,
  validate([
    body("recipient_email").isEmail().withMessage("must be a valid e-mail address"),
    body("report_ids").optional({ values: "falsy" }),
    body("frequency").optional({ values: "falsy" }).isIn(["daily", "weekly", "monthly"]),
    body("send_time").optional({ values: "falsy" }).isString().trim().isLength({ max: 8 }),
    body("weekday").optional({ values: "falsy" }).isInt({ min: 0, max: 6 }),
    body("day_of_month").optional({ values: "falsy" }).isInt({ min: 1, max: 31 }),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.createSubscription
);

router.put(
  "/:id",
  ...auth,
  scope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.updateSubscription
);

router.delete(
  "/:id",
  ...auth,
  scope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteSubscription
);

router.post(
  "/:id/send",
  ...auth,
  scope,
  validate([param("id").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.sendNow
);

module.exports = router;
