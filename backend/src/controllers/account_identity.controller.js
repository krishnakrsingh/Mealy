/**
 * Account level identity — HTTP layer.
 *
 * One login, many companies. The account switcher lives here as well as the
 * idle timeout settings (they are session settings of the same principal).
 */

const { AppError, asyncHandler } = require("../utils/errors");
const accountService = require("../services/account_identity.service");
const idleTimeout = require("../services/idle_timeout.service");
const audit = require("../services/audit.service");
const twoFactor = require("../services/two_factor.service");
const permissionService = require("../services/permission.service");
const { CONFIG } = require("../config");
const { generateAccessToken, generateRefreshToken } = require("../utils/jwt");
const {
  cookieOptions: baseCookieOptions,
  clearCookieOptions,
} = require("../utils/cookie");
const { mailTransport } = require("../config/mailTransport");

/**
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[account-identity]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * The account id of the signed-in principal (account sessions only).
 * @param {object} req
 */
function requireAccount(req) {
  const accountId = req.user?.account_id;
  if (!accountId) {
    throw AppError.unauthorized("ACCOUNT_SESSION_REQUIRED", "This endpoint needs an account session");
  }
  return Number(accountId);
}

/* -------------------------------------------------------------------------- */
/* Registration and sign in                                                     */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/account-identity/register
 * Create an account (the business owner). Optionally attach a tenant.
 */
exports.register = handle(async (req, res) => {
  const { name, email, password, phone, tenantId, tenantName, role } = req.body || {};

  const account = await accountService.registerAccount({
    name,
    email,
    password,
    phone,
    tenantId: tenantId || null,
    tenantName: tenantName || null,
    role: role || "owner",
  });

  return res.status(201).json({ success: true, data: account });
});

/**
 * POST /api/v1/account-identity/signin
 * Sign in as the account. The JWT carries the ACTIVE tenant.
 */
exports.signIn = handle(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    throw AppError.badRequest("MISSING_DETAILS", "An e-mail and a password are required");
  }

  const account = await accountService.authenticateAccount(email, password);
  if (!account) {
    throw AppError.unauthorized("INVALID_CREDENTIALS", "The e-mail or the password is wrong");
  }

  const companies = await accountService.listAccountTenants(account.id);
  const activeTenant = companies.find((company) => company.isActive) || companies[0] || null;

  const activeTenantId = activeTenant ? activeTenant.tenantId : null;

  // Two factor authentication (mirrors the tenant flow in auth.controller):
  // the password alone is not enough when 2FA is enabled for the account
  // principal. Issue a challenge instead of minting a session directly.
  const twoFactorStatus = await twoFactor
    .getStatus({
      principalType: "account",
      principalId: String(account.id),
      tenantId: activeTenantId,
      role: "account",
    })
    .catch((error) => {
      // Fail closed: without a 2FA verdict the password alone must never
      // mint a session.
      console.error("[account-identity] could not read the 2FA status:", error.message);
      const statusError = new Error("Two factor status check failed");
      statusError.code = "TWO_FACTOR_STATUS_UNAVAILABLE";
      statusError.status = 500;
      statusError.cause = error;
      throw statusError;
    });

  if (twoFactorStatus.enabled || twoFactorStatus.required) {
    if (!twoFactorStatus.enabled) {
      throw AppError.forbidden(
        "TWO_FACTOR_ENROLLMENT_REQUIRED",
        "Two factor authentication is required for your account. Please enroll first."
      );
    }

    // NOTE: challenge.username is the account id (not the email) so
    // two_factor.controller verifyLogin resolves principalId to the
    // enrolment written by principalOf() — `String(account_id)`. The
    // account e-mail rides along as `email` for display/logging only.
    const challengeToken = twoFactor.generateChallengeToken({
      account_id: account.id,
      username: String(account.id),
      email: account.email,
      tenant_id: activeTenantId,
      role: "account",
      name: account.name,
    });

    // TODO(2FA completion): verifyLogin for the account principal returns
    // `{verified:true}` but does not yet mint an account session/cookies
    // (that file is outside this change's ownership). Until it does, a
    // 2FA-enabled account gets a challenge and no session — failing closed
    // rather than bypassing the second factor.
    return res.status(200).json({
      success: true,
      requiresTwoFactor: true,
      challengeToken,
      user: { id: account.id, name: account.name, email: account.email },
      activeTenant: activeTenantId,
    });
  }

  const payload = {
    account_id: account.id,
    tenant_id: activeTenant ? activeTenant.tenantId : null,
    username: account.email,
    name: account.name,
    role: "account",
    tokenVersion: account.token_version,
  };

  const accessToken = generateAccessToken(payload);
  const refreshToken = generateRefreshToken(payload);

  const refreshTokenExpiry = new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH));
  const cookieOptions = {
    ...baseCookieOptions(),
    expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
  };
  const refreshCookieOptions = {
    ...baseCookieOptions(),
    expires: refreshTokenExpiry,
  };

  res.cookie("accessToken", accessToken, cookieOptions);
  res.cookie("refreshToken", refreshToken, refreshCookieOptions);
  res.cookie("restroprosaas__authenticated", true, {
    ...clearCookieOptions(),
    httpOnly: false,
    expires: refreshTokenExpiry,
  });

  await accountService.createSession({
    accountId: account.id,
    refreshToken,
    deviceIp: req.ip,
    deviceName: req.useragent ? `${req.useragent.platform}\nBrowser: ${req.useragent.browser}` : null,
    deviceLocation: null,
    activeTenantId: activeTenant ? activeTenant.tenantId : null,
    expiry: refreshTokenExpiry,
  });

  await accountService.touchLastLogin(account.id);

  await audit.record(
    {
      action: audit.ACTIONS.LOGIN,
      entity: "account",
      entity_id: account.id,
      summary: "Account signed in",
    },
    { tenant_id: activeTenant ? activeTenant.tenantId : null, username: account.email }
  );

  return res.status(200).json({
    success: true,
    accessToken,
    refreshToken,
    user: { id: account.id, name: account.name, email: account.email },
    activeTenant: activeTenant ? activeTenant.tenantId : null,
    companies,
  });
});

/**
 * POST /api/v1/account-identity/signout
 */
exports.signOut = handle(async (req, res) => {
  const refreshToken =
    req.cookies?.refreshToken || req.headers["x-refresh-token"] || req.body?.refreshToken || null;

  await accountService.revokeSession(refreshToken);

  res.clearCookie("accessToken", clearCookieOptions());
  res.clearCookie("refreshToken", clearCookieOptions());

  return res.status(200).json({ success: true });
});

/**
 * GET /api/v1/account-identity/me
 * The account and the companies it can switch to.
 */
exports.me = handle(async (req, res) => {
  const accountId = requireAccount(req);
  const account = await accountService.getAccount(accountId);
  if (!account) throw AppError.notFound("ACCOUNT_NOT_FOUND", "The account was not found");
  const companies = await accountService.listAccountTenants(accountId);
  return res.status(200).json({
    success: true,
    data: { account, companies, activeTenantId: req.user.tenant_id || null },
  });
});

/**
 * GET /api/v1/account-identity/tenants
 * The account switcher list.
 */
exports.listTenants = handle(async (req, res) => {
  const accountId = requireAccount(req);
  const companies = await accountService.listAccountTenants(accountId);
  return res.status(200).json({ success: true, data: companies });
});

/**
 * POST /api/v1/account-identity/switch-tenant
 * Switch the active company; the JWT carries the new active tenant.
 */
exports.switchTenant = handle(async (req, res) => {
  const accountId = requireAccount(req);
  const tenantId = Number(req.body?.tenantId);
  if (!tenantId) throw AppError.badRequest("MISSING_TENANT", "A tenant is required");

  const refreshToken =
    req.cookies?.refreshToken || req.headers["x-refresh-token"] || req.body?.refreshToken || null;

  const result = await accountService.switchTenant({
    accountId,
    tenantId,
    refreshToken,
  });

  const payload = {
    account_id: accountId,
    tenant_id: result.tenantId,
    username: req.user.username,
    name: req.user.name,
    role: "account",
    tokenVersion: req.user.tokenVersion,
  };
  const accessToken = generateAccessToken(payload);

  const cookieOptions = {
    ...baseCookieOptions(),
    expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
  };
  res.cookie("accessToken", accessToken, cookieOptions);

  return res.status(200).json({ success: true, data: result, accessToken });
});

/**
 * POST /api/v1/account-identity/forgot-password
 *
 * The reset token is NEVER returned in the response (previously
 * `{token}` was leaked in the JSON body, allowing anyone who knew an
 * e-mail to take over the account). Mirrors the tenant flow in
 * `auth/password.js`: the token is sent only by mail via the transport,
 * and both the exists/not-exists cases return the same generic shape so
 * the endpoint cannot be used to enumerate accounts.
 */
exports.forgotPassword = handle(async (req, res) => {
  const email = req.body?.email;
  if (!email) throw AppError.badRequest("MISSING_EMAIL", "An e-mail is required");

  const reset = await accountService.requestPasswordReset(email);

  if (reset) {
    try {
      const resetPasswordURL = `${CONFIG.FRONTEND_DOMAIN}/reset-password?token=${reset.token}`;
      await mailTransport({
        to: email,
        subject: "Reset Your Password",
        html: `Here is link to reset your profile password, open link to setup new password. the link is only valid till next 20 minutes, don't share this link with anyone.<br/><br/>${resetPasswordURL}`,
      });
    } catch (mailError) {
      // Do not leak account existence via a mail failure: log the failure
      // but keep the generic response identical for both cases.
      console.error("[account-identity] reset mail failed:", mailError.message);
    }
  }

  return res.status(200).json({
    success: true,
    message: "If an account with that e-mail exists, a password reset link has been sent.",
  });
});

/**
 * POST /api/v1/account-identity/reset-password
 */
exports.resetPassword = handle(async (req, res) => {
  const { token, password } = req.body || {};
  const result = await accountService.resetPassword({ token, password });
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/account-identity/request-email-verification
 */
exports.requestEmailVerification = handle(async (req, res) => {
  const accountId = requireAccount(req);
  const result = await accountService.requestEmailVerification(accountId);
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/account-identity/verify-email
 */
exports.verifyEmail = handle(async (req, res) => {
  const token = req.body?.token;
  const result = await accountService.verifyEmail(token);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Idle timeout                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/account-identity/idle-timeout
 * The effective idle timeout of the signed-in user.
 */
exports.getIdleTimeout = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const settings = await idleTimeout.getEffectiveSettings(tenantId, username);
  return res.status(200).json({ success: true, data: settings });
});

/**
 * PUT /api/v1/account-identity/idle-timeout
 * Set the idle timeout of the signed-in user (or of the tenant when no user
 * is given and the caller is an administrator).
 */
exports.setIdleTimeout = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const body = req.body || {};
  const isAdmin = await permissionService.userHasPermission(username, tenantId, "settings.general");

  const targetUser = body.username === undefined ? username : body.username;
  if (targetUser !== username && !isAdmin) {
    throw AppError.forbidden("NOT_ALLOWED", "You can only change your own idle timeout");
  }
  if (targetUser === null && !isAdmin) {
    throw AppError.forbidden("NOT_ALLOWED", "Only an administrator can set the tenant default");
  }

  const settings = await idleTimeout.setSettings({
    tenantId,
    username: targetUser,
    timeoutMinutes: body.timeoutMinutes,
    lockMode: body.lockMode,
    updatedBy: username,
  });

  return res.status(200).json({ success: true, data: settings });
});

/**
 * GET /api/v1/account-identity/idle-timeout/list
 * Every idle timeout setting of the tenant (administrators only).
 */
exports.listIdleTimeouts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await idleTimeout.listSettings(tenantId);
  return res.status(200).json({ success: true, data: rows });
});
