const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  authorize,
  isSubscriptionActive,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, query } = require("../utils/validation");
const controller = require("../controllers/dayclose.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive, authorize([SCOPES.POS])];

router.get(
  "/business-date",
  ...auth,
  validate([
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("at").optional({ values: "falsy" }).isISO8601(),
  ]),
  controller.getBusinessDate
);

router.get(
  "/",
  ...auth,
  validate([
    query("business_date").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getDayClosePreview
);

router.get(
  "/status",
  ...auth,
  validate([
    query("business_date").optional({ values: "falsy" }).isISO8601(),
    query("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  controller.getBusinessDayStatus
);

router.post(
  "/",
  ...auth,
  validate([
    body("business_date").optional({ values: "falsy" }).isISO8601(),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("actual_cash").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("variance_reason").optional({ values: "falsy" }).isString().isLength({ max: 255 }),
  ]),
  controller.closeBusinessDay
);

module.exports = router;
