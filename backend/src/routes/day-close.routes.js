const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query } = require("../utils/validation");
const controller = require("../controllers/dayclose.controller");

const router = Router();

const readAuth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE])];
// Closing a business day is a privileged write: a read-only settings viewer
// must not be able to execute it, while an execute-permitted user must.
const executeAuth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE])];

router.get(
  "/business-date",
  ...readAuth,
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("at").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.getBusinessDate
);

router.get(
  "/",
  ...readAuth,
  validate([
    query("business_date").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getDayClosePreview
);

router.get(
  "/status",
  ...readAuth,
  validate([
    query("business_date").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getBusinessDayStatus
);

router.post(
  "/",
  ...executeAuth,
  validate([
    body("business_date").optional({ values: "falsy" }).isISO8601(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("actual_cash").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("variance_reason").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.closeBusinessDay
);

module.exports = router;
