const { Router } = require("express");

const { isLoggedIn, isAuthenticated, isSubscriptionActive, authorize } = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const { validate, body } = require("../utils/validation");
const controller = require("../controllers/account_identity.controller");

const router = Router();

/* -------------------------------------------------------------------------- */
/* Public                                                                       */
/* -------------------------------------------------------------------------- */

router.post(
  "/register",
  validate([
    body("name").isString().trim().isLength({ min: 2, max: 150 }),
    body("email").isString().trim().isEmail(),
    body("password").isString().isLength({ min: 8, max: 200 }),
  ]),
  controller.register
);

router.post(
  "/signin",
  validate([
    body("email").isString().trim().isEmail(),
    body("password").isString().isLength({ min: 1, max: 200 }),
  ]),
  controller.signIn
);

router.post(
  "/forgot-password",
  validate([body("email").isString().trim().isEmail()]),
  controller.forgotPassword
);

router.post(
  "/reset-password",
  validate([
    body("token").isString().trim().isLength({ min: 10, max: 200 }),
    body("password").isString().isLength({ min: 8, max: 200 }),
  ]),
  controller.resetPassword
);

router.post(
  "/verify-email",
  validate([body("token").isString().trim().isLength({ min: 10, max: 200 })]),
  controller.verifyEmail
);

/* -------------------------------------------------------------------------- */
/* Account session                                                              */
/* -------------------------------------------------------------------------- */

router.post("/signout", isLoggedIn, isAuthenticated, validate([]), controller.signOut);

router.get("/me", isLoggedIn, isAuthenticated, controller.me);

router.get("/tenants", isLoggedIn, isAuthenticated, controller.listTenants);

router.post(
  "/switch-tenant",
  isLoggedIn,
  isAuthenticated,
  validate([body("tenantId").isInt({ min: 1 }).withMessage("must be a tenant id")]),
  controller.switchTenant
);

router.post(
  "/request-email-verification",
  isLoggedIn,
  isAuthenticated,
  validate([]),
  controller.requestEmailVerification
);

/* -------------------------------------------------------------------------- */
/* Idle timeout                                                                 */
/* -------------------------------------------------------------------------- */

router.get(
  "/idle-timeout",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  controller.getIdleTimeout
);

router.put(
  "/idle-timeout",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  validate([
    body("timeoutMinutes").isInt({ min: 0, max: 1440 }).withMessage("must be between 0 and 1440"),
    body("lockMode").optional({ values: "falsy" }).isIn(["lock", "logout"]),
  ]),
  controller.setIdleTimeout
);

router.get(
  "/idle-timeout/list",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize([PERMISSIONS.SETTINGS_VIEW]),
  controller.listIdleTimeouts
);

module.exports = router;
