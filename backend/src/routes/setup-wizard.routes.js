const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSubscriptionActive, authorize } = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, param } = require("../utils/validation");
const controller = require("../controllers/setup_wizard.controller");

const router = Router();

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.getState
);

router.post(
  "/steps/:step/validate",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([param("step").isString().trim().isLength({ min: 2, max: 64 })]),
  controller.validateStep
);

router.post(
  "/steps/:step",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([param("step").isString().trim().isLength({ min: 2, max: 64 })]),
  controller.saveStep
);

router.post(
  "/goto/:step",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([param("step").isString().trim().isLength({ min: 2, max: 64 })]),
  controller.goToStep
);

router.post(
  "/complete",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([]),
  controller.complete
);

router.delete(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  validate([]),
  controller.reset
);

module.exports = router;
