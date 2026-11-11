const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/integration.controller");

const router = Router();

const auth = [isLoggedIn, isAuthenticated, isSubscriptionActive];
const scope = authorize([PERMISSIONS.SETTINGS_VIEW]);

router.get("/", ...auth, scope, controller.listIntegrations);

router.get("/status", ...auth, scope, controller.getStatus);

router.get(
  "/:providerId",
  ...auth,
  scope,
  validate([param("providerId").isString().trim().isLength({ min: 1, max: 64 })]),
  controller.getIntegration
);

router.get(
  "/:providerId/runs",
  ...auth,
  scope,
  validate([
    param("providerId").isString().trim().isLength({ min: 1, max: 64 }),
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 100 }),
  ]),
  controller.listRuns
);

router.post(
  "/:providerId/enable",
  ...auth,
  scope,
  validate([
    param("providerId").isString().trim().isLength({ min: 1, max: 64 }),
    body("config").optional({ values: "falsy" }).isObject(),
    body("secrets").optional({ values: "falsy" }).isObject(),
  ]),
  controller.enableIntegration
);

router.post(
  "/:providerId/disable",
  ...auth,
  scope,
  validate([param("providerId").isString().trim().isLength({ min: 1, max: 64 })]),
  controller.disableIntegration
);

router.put(
  "/:providerId/config",
  ...auth,
  scope,
  validate([
    param("providerId").isString().trim().isLength({ min: 1, max: 64 }),
    body("config").optional({ values: "falsy" }).isObject(),
  ]),
  controller.updateConfig
);

router.post(
  "/:providerId/run",
  ...auth,
  scope,
  validate([param("providerId").isString().trim().isLength({ min: 1, max: 64 })]),
  controller.runIntegration
);

module.exports = router;
