const { Router } = require("express");

const { isLoggedIn, isAuthenticated } = require("../middlewares/auth.middleware");
const { validate, body } = require("../utils/validation");
const controller = require("../controllers/two_factor.controller");

const router = Router();

/**
 * The second step of the sign-in. It is PUBLIC on purpose: the challenge
 * token (a 5 minute, signed, one-purpose token) is the credential, and it
 * grants nothing on its own.
 */
router.post(
  "/verify-login",
  validate([
    body("challengeToken").isString().trim().isLength({ min: 20, max: 2000 }),
    body("code").isString().trim().isLength({ min: 6, max: 20 }),
  ]),
  controller.verifyLogin
);

router.get("/status", isLoggedIn, isAuthenticated, controller.getStatus);

router.post("/enroll", isLoggedIn, isAuthenticated, validate([]), controller.enroll);

router.post(
  "/confirm",
  isLoggedIn,
  isAuthenticated,
  validate([body("code").isString().trim().isLength({ min: 6, max: 20 })]),
  controller.confirm
);

router.post("/disable", isLoggedIn, isAuthenticated, validate([]), controller.disable);

router.post(
  "/recovery-codes",
  isLoggedIn,
  isAuthenticated,
  validate([]),
  controller.regenerateRecoveryCodes
);

router.get("/tenant-settings", isLoggedIn, isAuthenticated, controller.getTenantSettings);

router.put(
  "/tenant-settings",
  isLoggedIn,
  isAuthenticated,
  validate([
    body("isRequired").optional({ values: "falsy" }).isBoolean(),
    body("requireForAdmins").optional({ values: "falsy" }).isBoolean(),
  ]),
  controller.setTenantSettings
);

module.exports = router;
