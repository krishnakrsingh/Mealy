const { Router } = require("express");

const { isLoggedIn, isAuthenticated } = require("../middlewares/auth.middleware");
const { validate, body } = require("../utils/validation");
const { AppError, asyncHandler } = require("../utils/errors");
const twoFactor = require("../services/two_factor.service");
const audit = require("../services/audit.service");
const controller = require("../controllers/two_factor.controller");

const router = Router();

/**
 * Step-up authentication for disabling 2FA (AUTH-12).
 *
 * A valid session alone must not be enough to remove the second factor: a
 * stolen/long-lived session (or an unlocked browser) could otherwise silently
 * strip the victim's 2FA whenever the tenant has not set is_required, paving
 * the way for a later password-only takeover. Re-verify possession of the
 * second factor (current TOTP code or an unused recovery code) before allowing
 * the disable, and write a security audit event so the owner has a trail.
 *
 * verifySecondFactor enforces the existing failure lockout/rate-limit; an
 * invalid code throws AppError which asyncHandler forwards to the central
 * error handler. audit.record never throws (it logs internally).
 */
const requireSecondFactorStepUp = asyncHandler(async (req, res, next) => {
  const isAccount = Boolean(req.user?.account_id);
  const principalType = isAccount ? "account" : "user";
  const principalId = isAccount ? String(req.user.account_id) : req.user?.username;

  if (!principalId) {
    throw AppError.unauthorized("UNAUTHENTICATED", "The session is missing a principal");
  }

  await twoFactor.verifySecondFactor({
    principalType,
    principalId,
    code: req.body?.code,
    tenantId: req.user.tenant_id || null,
    role: req.user.role || null,
  });

  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "two_factor",
      entity_id: principalId,
      summary: "Two factor authentication disable step-up verified",
    },
    audit.contextFromRequest(req)
  );

  return next();
});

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

router.post(
  "/disable",
  isLoggedIn,
  isAuthenticated,
  validate([body("code").isString().trim().isLength({ min: 6, max: 20 })]),
  requireSecondFactorStepUp,
  controller.disable
);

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
