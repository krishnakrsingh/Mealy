/**
 * Marketing consent routes (feature 11.12). Mounted at `/api/v1/consents`.
 */

const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query, param, requiredString } = require("../utils/validation");
const controller = require("../controllers/consent.controller");

const router = Router();

const guard = [
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.CUSTOMERS_VIEW, PERMISSIONS.SETTINGS_VIEW]),
];

const phoneQuery = query("phone").isString().trim().isLength({ min: 4, max: 20 });

router.get("/", ...guard, validate([phoneQuery]), controller.list);
router.get("/summary", ...guard, validate([phoneQuery]), controller.summary);

router.put(
  "/",
  ...guard,
  validate([
    body("customer_phone").isString().trim().isLength({ min: 4, max: 20 }),
    body("channel").isIn([
      "marketing_email",
      "marketing_sms",
      "marketing_whatsapp",
      "analytics",
      "profiling",
      "third_party",
    ]),
    body("granted").isBoolean(),
    body("source").optional({ values: "falsy" }).isString().trim().isLength({ max: 64 }),
    body("policy_version").optional({ values: "falsy" }).isString().trim().isLength({ max: 32 }),
  ]),
  controller.record
);

router.delete(
  "/:phone",
  ...guard,
  validate([param("phone").isString().trim().isLength({ min: 4, max: 20 })]),
  controller.revokeAll
);

module.exports = router;
