const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSubscriptionActive, authorize } = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, query } = require("../utils/validation");
const controller = require("../controllers/storage_quota.controller");

const router = Router();

router.get(
  "/usage",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.getUsage
);

router.get(
  "/quota",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.getQuota
);

router.post(
  "/check",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  // RBAC-READ-ONLY-POST: checks quota headroom without mutating state
  authorize([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("additionalBytes").optional({ values: "falsy" }).isInt({ min: 0 }),
    body("fileBytes").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.checkQuota
);

router.post(
  "/measure",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([]),
  controller.measure
);

router.get(
  "/history",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 })]),
  controller.listUsage
);

router.put(
  "/quota",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_GENERAL]),
  validate([
    body("quotaBytes").isInt({ min: 0 }).withMessage("must be a number of bytes"),
    body("maxFileBytes").optional({ values: "falsy" }).isInt({ min: 0 }),
  ]),
  controller.setTenantQuota
);

module.exports = router;
