/**
 * Two factor authentication — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const twoFactor = require("../services/two_factor.service");
const authService = require("../services/auth.service");
const audit = require("../services/audit.service");
const permissionService = require("../services/permission.service");
const { CONFIG } = require("../config");
const { generateAccessToken, generateRefreshToken } = require("../utils/jwt");
const {
  cookieOptions: baseCookieOptions,
  clearCookieOptions,
} = require("../utils/cookie");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[two-factor]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * The principal of the signed-in user (staff user or account).
 * @param {object} req
 */
function principalOf(req) {
  const tenantId = req.user?.tenant_id ?? null;
  if (req.user?.account_id) {
    return { principalType: "account", principalId: String(req.user.account_id), tenantId };
  }
  return { principalType: "user", principalId: req.user?.username, tenantId };
}

/**
 * GET /api/v1/two-factor/status
 * The 2FA status of the signed-in user.
 */
exports.getStatus = handle(async (req, res) => {
  const principal = principalOf(req);
  const status = await twoFactor.getStatus({
    principalType: principal.principalType,
    principalId: principal.principalId,
    tenantId: principal.tenantId,
    role: req.user.role || null,
  });
  return res.status(200).json({ success: true, data: status });
});

/**
 * POST /api/v1/two-factor/enroll
 * Start the enrolment: returns the secret and the otpauth:// URI.
 */
exports.enroll = handle(async (req, res) => {
  const principal = principalOf(req);
  const result = await twoFactor.enroll({
    principalType: principal.principalType,
    principalId: principal.principalId,
    tenantId: principal.tenantId,
    accountLabel: req.user.username || principal.principalId,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/two-factor/confirm
 * Confirm the enrolment with the first code; returns the recovery codes.
 */
exports.confirm = handle(async (req, res) => {
  const principal = principalOf(req);
  const result = await twoFactor.confirm({
    principalType: principal.principalType,
    principalId: principal.principalId,
    tenantId: principal.tenantId,
    code: req.body?.code,
  });

  await audit.record(
    {
      action: audit.ACTIONS.SECURITY,
      entity: "two_factor",
      entity_id: principal.principalId,
      summary: "Two factor authentication enabled",
    },
    { tenant_id: req.user.tenant_id || null, username: req.user.username || null }
  );

  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/two-factor/disable
 */
exports.disable = handle(async (req, res) => {
  const principal = principalOf(req);

  // A tenant that REQUIRES 2FA must not let anyone turn it off silently.
  const settings = await twoFactor.getTenantSettings(req.user.tenant_id || null);
  if (Number(settings.is_required) === 1) {
    throw AppError.forbidden("TWO_FACTOR_REQUIRED", "Two factor authentication is required for this tenant");
  }

  const result = await twoFactor.disable({
    principalType: principal.principalType,
    principalId: principal.principalId,
    tenantId: principal.tenantId,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/two-factor/recovery-codes
 * Regenerate the recovery codes.
 */
exports.regenerateRecoveryCodes = handle(async (req, res) => {
  const principal = principalOf(req);
  const result = await twoFactor.regenerateRecoveryCodes({
    principalType: principal.principalType,
    principalId: principal.principalId,
    tenantId: principal.tenantId,
  });
  return res.status(200).json({ success: true, data: result });
});

/**
 * PUT /api/v1/two-factor/tenant-settings
 * The tenant policy (administrators only).
 */
exports.setTenantSettings = handle(async (req, res) => {
  const allowed = await permissionService.userHasPermission(req.user.username, req.user.tenant_id, "settings.general");
  if (!allowed) {
    throw AppError.forbidden("INSUFFICIENT_PERMISSION", "Only an administrator with settings.general can change the 2FA policy");
  }
  const settings = await twoFactor.setTenantSettings({
    tenantId: req.user.tenant_id,
    isRequired: Boolean(req.body?.isRequired),
    requireForAdmins: req.body?.requireForAdmins === undefined ? true : Boolean(req.body.requireForAdmins),
    updatedBy: req.user.username,
  });
  return res.status(200).json({ success: true, data: settings });
});

/**
 * GET /api/v1/two-factor/tenant-settings
 */
exports.getTenantSettings = handle(async (req, res) => {
  const settings = await twoFactor.getTenantSettings(req.user.tenant_id || null);
  return res.status(200).json({ success: true, data: settings });
});

/**
 * POST /api/v1/two-factor/verify-login
 * The second step of the sign-in: the challenge token plus the 2FA code.
 */
exports.verifyLogin = handle(async (req, res) => {
  const challengeToken = req.body?.challengeToken;
  const code = req.body?.code;
  if (!challengeToken || !code) {
    throw AppError.badRequest("MISSING_DETAILS", "A challenge token and a code are required");
  }

  const challenge = twoFactor.verifyChallengeToken(challengeToken);
  const principalId = challenge.username;
  const principalType = challenge.account_id ? "account" : "user";
  const challengeJti = challenge.jti || challenge.jwtId || null;

  // Single-use: a challenge that was already consumed (e.g. replayed after a
  // successful verify) must not mint another session. The in-memory check is
  // in verifyChallengeToken; this durable check covers multi-instance and
  // restart windows.
  if (challengeJti && (await twoFactor.isChallengeRevokedDB(challengeJti))) {
    throw AppError.unauthorized("INVALID_CHALLENGE", "The sign-in challenge is invalid or has expired");
  }

  await twoFactor.verifySecondFactor({
    principalType,
    principalId,
    code,
    tenantId: challenge.tenant_id || null,
    role: challenge.role || null,
  });

  // The second factor proved: burn the challenge before minting anything, so
  // a retry with the same challenge token can never succeed twice.
  if (challengeJti) twoFactor.revokeChallenge(challengeJti);

  if (principalType === "account") {
    // The account session is completed by the account identity controller; the
    // challenge only proves the second factor.
    return res.status(200).json({ success: true, data: { verified: true, principalType } });
  }

  const user = await authService.getUserDB(principalId, challenge.tenant_id);
  if (!user) throw AppError.unauthorized("UNAUTHENTICATED", "The user no longer exists");

  // A failed 2FA step-up must never mint a permissionless session.
  const effectivePermissions = await permissionService.getEffectivePermissions(user.username, user.tenant_id);
  delete user.scope;
  user.permissions = effectivePermissions;

  const payload = {
    tenant_id: user.tenant_id,
    username: user.username,
    name: user.name,
    role: user.role,
    tokenVersion: user.token_version,
    is_active: user.is_active,
  };

  const accessToken = generateAccessToken(payload);
  const refreshToken = generateRefreshToken(payload);

  const cookieOptions = {
    ...baseCookieOptions(),
    expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
  };
  const refreshTokenExpiry = new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH));

  res.cookie("accessToken", accessToken, cookieOptions);
  res.cookie("refreshToken", refreshToken, { ...cookieOptions, expires: refreshTokenExpiry });
  res.cookie("restroprosaas__authenticated", true, {
    ...clearCookieOptions(),
    httpOnly: false,
    expires: refreshTokenExpiry,
  });

  await authService.addRefreshTokenDB(
    user.username,
    refreshToken,
    refreshTokenExpiry,
    req.ip,
    req.useragent ? `${req.useragent.platform}\nBrowser: ${req.useragent.browser}` : null,
    null,
    user.tenant_id
  );

  await audit.record(
    {
      action: audit.ACTIONS.LOGIN,
      entity: "user",
      entity_id: user.username,
      summary: "Signed in with two factor authentication",
    },
    { tenant_id: user.tenant_id, username: user.username, ip: req.ip }
  );

  // Tokens are delivered ONLY via the HttpOnly/Secure/SameSite cookies set
  // above. Never echo them in the JSON body: a body value is readable by any
  // script on the SPA origin, which defeats the HttpOnly protection.
  return res.status(200).json({ success: true, user });
});
