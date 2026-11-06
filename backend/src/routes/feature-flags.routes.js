const { Router } = require("express");

const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { SCOPES } = require("../config/user.config");
const { validate, body, param, query } = require("../utils/validation");
const controller = require("../controllers/featureflag.controller");

const router = Router();

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  controller.listFeatureFlags
);

router.get(
  "/effective",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  controller.listEffectiveFlags
);

router.get(
  "/audit/list",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([
    query("limit").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
    query("offset").optional({ values: "falsy" }).isInt({ min: 0 }),
    query("featureCode").optional({ values: "falsy" }).isString().trim().isLength({ max: 96 }),
  ]),
  controller.listFeatureFlagAudit
);

router.post(
  "/seed",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  controller.seedFeatureFlags
);

router.get(
  "/:code",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([param("code").isString().trim().isLength({ min: 1, max: 96 })]),
  controller.getFeatureFlag
);

router.put(
  "/:code",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([SCOPES.SETTINGS]),
  validate([
    param("code").isString().trim().isLength({ min: 1, max: 96 }),
    body("enabled").isBoolean().withMessage("must be a boolean"),
  ]),
  controller.setFeatureFlag
);

module.exports = router;
