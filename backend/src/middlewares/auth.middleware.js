const { getUserDB } = require("../services/user.service");
const { verifyToken, generateAccessToken, generateRefreshToken } = require("../utils/jwt");
const { ROLES } = require("../config/user.config");
const { getAdminUserDB } = require("../services/superadmin.service");
const { getTenantById, addRefreshTokenDB } = require("../services/auth.service");
const { getSession } = require("../services/account_identity.service");
const { queryOne } = require("../db/pool");
const { CONFIG } = require("../config");
const { clearCookieOptions } = require("../utils/cookie");
const { runWithTenantContext } = require("../config/mysql.db");
const permissionService = require("../services/permission.service");

exports.isLoggedIn = (req, res, next) => {
    let token;
   

    if(req.cookies.accessToken || 
        (req.headers.authorization && req.headers.authorization.startsWith('Bearer'))
    ) {
        token = req.cookies.accessToken || req.headers.authorization.split(" ")[1];
    }

    if(!token) {
        return res.status(401).json({
            success: false,
            message: req.__("login_again_to_access")
        });
    }
    req.token = token;
    next();
} 

exports.isAuthenticated = async (req, res, next) => {
  try {
    const accessToken = req.token || req.cookies.accessToken;
    if (!accessToken) throw new Error("No token");

    let decoded = verifyToken(accessToken, "access");

    // Defence in depth: a 2FA challenge token is minted with its own audience,
    // so this should already be unreachable. Assert it anyway — the flag means
    // "password checked, second factor not yet", and such a principal must
    // never be treated as signed in.
    if (decoded.pending_two_factor) {
      return res.status(401).json({
        success: false,
        code: "TWO_FACTOR_REQUIRED",
        message: req.__("operation_not_allowed"),
      });
    }
    // Account-level tokens (role "account") are minted from `accounts`, not
    // from a tenant. Their revocation state lives in `accounts.token_version`
    // (bumped on password reset) and in `account_sessions`. Comparing an
    // account token to the TENANT token_version is wrong, and an account with
    // no active tenant skipped this block entirely — so a password reset left
    // a stolen account access token valid until its own expiry. Verify account
    // tokens against the live account instead.
    const isAccountToken = decoded.role === "account" || Boolean(decoded.account_id);
    if (isAccountToken) {
      if (!decoded.account_id) {
        return res.status(401).json({
          success: false,
          code: "UNAUTHENTICATED",
          message: req.__("operation_not_allowed"),
        });
      }

      const account = await queryOne(
        `SELECT token_version, status FROM accounts WHERE id = ? LIMIT 1`,
        [decoded.account_id]
      );
      if (!account || account.status !== "active") {
        return res.status(401).json({
          success: false,
          code: "ACCOUNT_UNAVAILABLE",
          message: req.__("operation_not_allowed"),
        });
      }

      const tokenVersion = Number(decoded.tokenVersion ?? 0);
      const accountTokenVersion = Number(account.token_version ?? 0);
      if (tokenVersion !== accountTokenVersion) {
        return res.status(401).json({
          success: false,
          code: "TOKEN_VERSION_MISMATCH",
          message: req.__("operation_not_allowed"),
        });
      }

      // Defence in depth: when a refresh token accompanies the request, ensure
      // its session is still live for this account. Sign-out and password reset
      // revoke the session row, so a revoked/expired session must not keep an
      // access token alive. Skipped when no session token is presented (e.g.
      // bearer-only clients), preserving those legitimate flows.
      const presentedRefreshToken =
        req.cookies?.refreshToken || req.headers["x-refresh-token"] || null;
      if (presentedRefreshToken) {
        const session = await getSession(presentedRefreshToken);
        if (!session || String(session.account_id) !== String(decoded.account_id)) {
          return res.status(401).json({
            success: false,
            code: "SESSION_REVOKED",
            message: req.__("operation_not_allowed"),
          });
        }
      }
    } else if (decoded.tenant_id) {
      // Enforce tenant existence and token version for staff tokens. Without
      // this, a deleted or deactivated tenant — or a token minted before a
      // password change / forced logout — keeps working until the token
      // expires on its own.
      const tenant = await getTenantById(decoded.tenant_id);
      if (!tenant) {
        return res.status(401).json({
          success: false,
          code: "TENANT_NOT_FOUND",
          message: req.__("operation_not_allowed"),
        });
      }

      const tokenVersion = Number(decoded.tokenVersion ?? 0);
      const tenantTokenVersion = Number(tenant.token_version ?? 0);

      if (tokenVersion !== tenantTokenVersion) {
        return res.status(401).json({
          success: false,
          code: "TOKEN_VERSION_MISMATCH",
          message: req.__("operation_not_allowed"),
        });
      }
    }

    req.user = decoded;

    /* OPS-04: per-tenant noisy-neighbour guard. Runs only after the token
       is verified, so the bucket key is a trusted tenant_id (never a
       client-supplied value). Unauthenticated traffic is already throttled
       by the IP limiters in app.js. */
    const { defaultLimiter } = require("./tenant_rate_limiter");
    const limiterKey = defaultLimiter.keyFor(req);
    // Async path: checkAsync uses Redis INCR+PEXPIRE when REDIS_URL is set
    // (shared quota across instances), otherwise the in-memory check. This
    // handler is already async, so await it; sync check() remains for
    // callers that cannot await.
    const rate = typeof defaultLimiter.checkAsync === "function"
      ? await defaultLimiter.checkAsync(limiterKey)
      : defaultLimiter.check(limiterKey);
    if (rate.limited) {
      res.setHeader("Retry-After", String(Math.ceil(rate.retryAfterMs / 1000)));
      return res.status(429).json({
        success: false,
        code: "TENANT_RATE_LIMITED",
        message: "Too many requests for this tenant, please slow down",
      });
    }

    // The activity of an authenticated request restarts the idle clock. The
    // write is throttled to one per minute, so it is cheap.
    try {
      const idleTimeout = require("../services/idle_timeout.service");
      idleTimeout.touchUserActivity(decoded.tenant_id || null, decoded.username || null);
    } catch (error) {
      console.error("[auth] could not record the session activity:", error.message);
    }

    // Bind the tenant to the asynchronous context of this request so request
    // scoped code (audit logs, diagnostics) can read it. Tenant isolation
    // itself is the tenant_id predicate on each query; see
    // src/config/mysql.db.js.
    return runWithTenantContext(decoded.tenant_id || null, () => next());
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: req.__("operation_not_allowed"),
    });
  }
};


exports.isSubscriptionActive = async (req, res, next) => {
    const user = req.user;

    // Fetch fresh tenant/subscription info
    const tenant = await getTenantById(user.tenant_id);
    if(tenant?.is_active == 1) {
        return next();
    } else {
        // The tenant is locked (trial expired, payment failed, locked by the
        // platform). The reason is returned so the UI can show the lock
        // screen with the right message.
        let reason = null;
        try {
            const trialEnforcement = require("../services/trial_enforcement.service");
            const lock = await trialEnforcement.getTenantLock(user.tenant_id);
            reason = lock ? lock.reason : null;
        } catch (error) {
            console.error("[auth] could not read the tenant lock:", error.message);
        }

        return res.status(402).json({
            success: false,
            code: "SUBSCRIPTION_INACTIVE",
            lockReason: reason,
            message: req.__("subscription_cancelled_no_longer_charged")
        });
    }
};

exports.hasRefreshToken = (req, res, next) => {
    // AUTH-11: refresh tokens are HttpOnly-cookie-only. Accepting them from the
    // x-refresh-token header or the request body lets a token that is meant to
    // be JavaScript-unreadable be replayed from anywhere it can be placed. The
    // browser clients send no body/header on the refresh route, so keep the
    // refresh endpoint strictly cookie-bound (fail closed).
    const token = req.cookies?.refreshToken;

    if(!token) {
        return res.status(401).json({
            success: false,
            message: req.__("login_again_to_access")
        });
    }
    try {
        // A refresh token is only accepted where a refresh token is expected.
        const decodedToken = verifyToken(token, "refresh");
        req.user = decodedToken;
        req.refreshToken = token;

        next();
    } catch (error) {
        console.error(error);

        res.clearCookie('accessToken', clearCookieOptions());
        res.clearCookie('refreshToken', clearCookieOptions());
        res.clearCookie('restroprosaas__authenticated', {
            ...clearCookieOptions(),
            httpOnly: false,
        });

        return res.status(401).json({
            success: false,
            message: req.__("operation_not_allowed")
        });
    }
} 

/**
 * Parse a scope/feature list that may arrive as a JSON array string, a JSON object
 * with a `features` key, a CSV string, or an actual array.
 *
 * `plans.features` is a TEXT column holding `JSON.stringify([...])`, so it MUST be
 * parsed before use. Treating it as an array makes `.includes()` a substring match,
 * which silently grants `CUSTOMERS` to a `VIEW_CUSTOMERS`-only plan.
 */
const parseScopeList = (raw) => {
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  if (raw === null || raw === undefined || raw === "") return [];
  if (typeof raw === "object") {
    if (Array.isArray(raw.features)) return raw.features.map((s) => String(s).trim()).filter(Boolean);
    return [];
  }
  const str = String(raw).trim();
  if (str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed.map((s) => String(s).trim()).filter(Boolean);
    } catch (e) {
      /* fall through to CSV parse */
    }
  }
  if (str.startsWith("{")) {
    try {
      const parsed = JSON.parse(str);
      return parseScopeList(parsed);
    } catch (e) {
      /* fall through to CSV parse */
    }
  }
  return str.split(",").map((s) => s.trim()).filter(Boolean);
};

exports.parseScopeList = parseScopeList;

/**
 * Authorize a request against BOTH the tenant's plan entitlements and the staff
 * member's database-backed canonical permissions.
 *
 * Single Authoritative Relational RBAC:
 * - The plan check always applies: a tenant without the paid feature cannot reach the endpoint.
 * - The RBAC permission check evaluates effective permissions from the database.
 * - NO hardcoded role === "admin" bypass. All access is granted via relational permissions.
 * - Supports explicit AND / OR semantics (mode: "ANY" [default] or mode: "ALL").
 *   Existing routes pass lists of ALTERNATIVE codes (read roles, plan scopes,
 *   payment methods). Making multi-code lists default to ALL silently locked
 *   those roles out of their own endpoints. Callers that genuinely require
 *   every code opt in with { mode: "ALL" } or authorize.all([...]).
 *
 * @param {string|string[]} requiredPermissions - Canonical permission code(s)
 * @param {{ mode?: "ANY" | "ALL" }} [options] - Authorization mode
 */

/**
 * Resolve AND/OR semantics for an authorization requirement.
 * Pure so the contract can be regression-tested without a database.
 * @param {string|string[]} requiredPermissions
 * @param {{ mode?: string }} options
 * @returns {"ANY"|"ALL"}
 */
function resolveAuthorizationMode(requiredPermissions, options = {}) {
    const requested = String(options?.mode || "").toUpperCase();
    if (requested === "ALL") return "ALL";
    return "ANY";
}

const authorize = (requiredPermissions, options = {}) => {
    const required = Array.isArray(requiredPermissions) ? requiredPermissions : [requiredPermissions];
    const mode = resolveAuthorizationMode(requiredPermissions, options);

    return async (req, res, next) => {
        try {
            // A platform "account" principal is not a staff user. Resolving
            // its e-mail against `users` lets it inherit a same-named staff
            // member's permissions — including owner standing.
            if (req.user.role === "account" || req.user.account_id) {
                return res.status(403).json({
                    success: false,
                    code: "STAFF_PRINCIPAL_REQUIRED",
                    message: req.__("operation_not_allowed"),
                });
            }
            const { username, tenant_id } = req.user;

            if (!username || !tenant_id) {
                return res.status(401).json({
                    success: false,
                    code: "UNAUTHENTICATED",
                    message: req.__("login_again_to_access"),
                });
            }

            const user = await getUserDB(username, tenant_id);

            if (!user) {
                return res.status(401).json({
                    success: false,
                    code: "UNAUTHENTICATED",
                    message: req.__("login_again_to_access"),
                });
            }

            // 1) Plan entitlement check (applies to every role).
            const planFeatures = parseScopeList(user.plan_features);
            const hasPlanAccess = mode === "ALL"
                ? required.every((reqItem) => {
                    const mappedPlanFeature = permissionService.mapRequirementToPlanFeature(reqItem);
                    return planFeatures.includes(mappedPlanFeature);
                })
                : required.some((reqItem) => {
                    const mappedPlanFeature = permissionService.mapRequirementToPlanFeature(reqItem);
                    return planFeatures.includes(mappedPlanFeature);
                });

            if (!hasPlanAccess) {
                return res.status(403).json({
                    success: false,
                    code: "FEATURE_NOT_IN_PLAN",
                    message: req.__("operation_not_allowed"),
                });
            }

            // 2) Database-backed RBAC permission check (authoritative relational model).
            // Zero hardcoded admin role bypass: effective permissions must satisfy the requirement.
            const userPermissions = await permissionService.getEffectivePermissions(username, tenant_id);
            const isOperationAllowed = permissionService.isAllowedByPermissions(userPermissions, required, { mode });

            if (!isOperationAllowed) {
                return res.status(403).json({
                    success: false,
                    code: "INSUFFICIENT_SCOPE",
                    message: req.__("operation_not_allowed"),
                    required,
                });
            }

            return next();
        } catch (error) {
            console.error("[authorize]", error);
            return res.status(500).json({
                success: false,
                code: "INTERNAL_ERROR",
                message: req.__("something_went_wrong_try_later"),
            });
        }
    };
};

// Read-only surfaces that intentionally mean OR must opt in explicitly.
authorize.any = (permissions) => authorize(permissions, { mode: "ANY" });
authorize.all = (permissions) => authorize(permissions, { mode: "ALL" });

exports.authorize = authorize;
exports.resolveAuthorizationMode = resolveAuthorizationMode;

/**
 * Platform-only guard.
 *
 * Privilege is decided by the token, not by a username lookup. A tenant token
 * and a superadmin token are minted by different controllers and carry
 * different claims: a superadmin token has `role: "superadmin"` and no
 * `tenant_id`, a tenant token always has a `tenant_id`.
 *
 * Previously this looked the username up in `superadmins` and granted access if
 * a row existed. A tenant user whose username happened to equal a superadmin
 * e-mail therefore passed, which is a full platform takeover.
 */
exports.isSuperAdmin = async (req, res, next) => {
    try {
        const { username, role, tenant_id } = req.user || {};

        // 1) The principal itself must be a platform principal. A tenant token
        //    is rejected on the claim, before any database work happens.
        if (role !== "superadmin" || tenant_id) {
            return res.status(403).json({
                success: false,
                code: "NOT_SUPERADMIN",
                message: req.__("operation_not_allowed")
            });
        }

        if (!username) {
            return res.status(401).json({
                success: false,
                message: req.__("operation_not_allowed")
            });
        }

        // 2) The account must still exist. This is a revocation check, not an
        //    authorisation check: a deleted superadmin's token stops working.
        const user = await getAdminUserDB(username);

        if(!user) {
            return res.status(401).json({
                success: false, 
                message: req.__("operation_not_allowed")
            });
        }

        req.adminUser = { email: user.email, name: user.name };

        return next();

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later")
        });
    }
}
