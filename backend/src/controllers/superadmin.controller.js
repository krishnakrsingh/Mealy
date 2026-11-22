const Stripe = require("stripe");
const { CONFIG } = require("../config");
const {
  removeRefreshTokenDB,
  addRefreshTokenDB,
  verifyRefreshTokenDB,
  isRefreshTokenUsable,
  rotateRefreshTokenDB,
  findRefreshTombstoneDB,
  revokeAllUserSessionsDB,
  hashToken,
  isSuperadminEmail,
} = require("../services/auth.service");
const {
  cookieOptions: baseCookieOptions,
  clearCookieOptions,
} = require("../utils/cookie");
const { signInDB, getAdminUserDB, getActiveTenantsDB, getInActiveTenantsDB, getAllTenantsDB, getOrdersProcessedTodayDB, getSalesVolumeTodayDB, getMRRValueDB, getARRValueDB, getRestaurantsTotalCustomersDB, getSuperAdminTopSellingItemsDB, getSuperAdminSalesVolumeDB, getSuperAdminOrdersProcessedDB, getTenantsDB, addTenantDB, updateTenantDB, getTenantCntByIdDB, getTenantDetailsByIdDB, logoutAllUsersOfTenantDB, deleteTenantDB, getTenantsDataByStatusDB, getTenantSubscriptionHistoryDB, getTenantTotalUsersDB, getTenantDetailsDB, getTenantStoreDetailsDB, upsertGatewayDB, getGatewayDB, updateGatewayStatusDB, getAllPaymentGatewaysDB, activatePaymentGatewayDB } = require("../services/superadmin.service")
const { generateAccessToken, generateRefreshToken, verifyToken } = require("../utils/jwt");
const { checkEmailExistsSuperadminDB } = require('../services/auth.service');
const { encryptCredentials, sanitizeCredentialsForUI } = require("../utils/encryptCredentials");
const audit = require("../services/audit.service");
const twoFactor = require("../services/two_factor.service");
const { AppError } = require("../utils/errors");

/*
 * Platform superadmin 2FA.
 *
 * Superadmin emails are reserved at every tenant-user creation path
 * (signUpDB / addUserDB / addTenant / updateTenant), so ("user", email, null)
 * is a collision-free principal key in two_factor_auth: no tenant user can
 * ever own that username, and a platform row carries tenant_id NULL. That
 * lets us reuse the existing two_factor.service unchanged — no new
 * ENUM value and therefore no migration.
 *
 * 2FA is MANDATORY for superadmins. The password step only issues a short-lived
 * 2FA challenge; no session cookie (access/refresh) is set until the second
 * factor is verified. Enrolment/confirmation is also driven by that challenge,
 * so an unenrolled superadmin can bootstrap 2FA without already having a
 * session, while an enrolled one can never have their 2FA re-enrolled with the
 * password alone.
 */
const SUPERADMIN_2FA_PRINCIPAL = "user"; // see note above (NOT a new ENUM value)

function superadminTwoFactorStatus(principalId) {
    return twoFactor.getStatus({
        principalType: SUPERADMIN_2FA_PRINCIPAL,
        principalId,
        tenantId: null,
        role: "superadmin",
    });
}

/** Verify a challenge token and assert it belongs to a superadmin sign-in. */
function requireSuperadminChallenge(token) {
    if (!token) {
        throw AppError.badRequest("MISSING_CHALLENGE", "A sign-in challenge is required");
    }
    const challenge = twoFactor.verifyChallengeToken(token); // throws on invalid/expired/replayed
    // Tenant/admin and account challenges carry a tenant id or an account id;
    // only a platform challenge (role superadmin, no tenant) may be used here.
    if (
        challenge.role !== "superadmin" ||
        challenge.tenant_id != null ||
        challenge.account_id
    ) {
        throw AppError.unauthorized("INVALID_CHALLENGE", "This challenge is not for a superadmin sign-in");
    }
    return challenge;
}

/** Mint the superadmin session (cookies + stored refresh token). */
async function issueSuperadminSession(req, res, { username, name }) {
    const cookieOptions = {
        ...baseCookieOptions(),
        expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
    };
    const refreshTokenExpiry = new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH));
    const cookieRefreshTokenOptions = {
        ...baseCookieOptions(),
        expires: refreshTokenExpiry,
    };

    const payload = { username, name, role: "superadmin" };
    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    res.cookie("accessToken", accessToken, cookieOptions);
    res.cookie("refreshToken", refreshToken, cookieRefreshTokenOptions);
    res.cookie("restroprosaas__authenticated", true, {
        ...clearCookieOptions(),
        httpOnly: false,
        expires: refreshTokenExpiry,
    });

    const userAgent = req.useragent || {};
    const deviceIP = req.ip || req.connection?.remoteAddress || null;
    const deviceName = userAgent.platform
        ? `${userAgent.platform}\nBrowser: ${userAgent.browser}`
        : null;
    await addRefreshTokenDB(username, refreshToken, refreshTokenExpiry, deviceIP, deviceName, null, null);

    return payload;
}

exports.signIn = async (req, res) => {
    // Multi-step sign-in over the single public /superadmin/signin route. Every
    // step past the password is gated by the short-lived, single-use challenge
    // token, so none of them grants a session on its own.
    const step = req.body?.step;
    if (step === "enroll") return exports.enrollTwoFactor(req, res);
    if (step === "confirm") return exports.confirmTwoFactor(req, res);
    if (step === "verify") return exports.verifyTwoFactorLogin(req, res);

    try {
        const username = req.body.username;
        const password = req.body.password;

        if (!(username && password)) {
            return res.status(400).json({
                success: false,
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        const result = await signInDB(username, password);

        if (!result) {
            return res.status(401).json({
                success: false,
                message: req.__("email_or_password_invalid") // Translate message
            });
        }

        // The password is only the first factor. Fail closed: if we cannot read
        // the 2FA status, never mint a session.
        const twoFactorStatus = await superadminTwoFactorStatus(result.email).catch((error) => {
            console.error("[superadmin] could not read the 2FA status:", error.message);
            const statusError = new Error("Two factor status check failed");
            statusError.code = "TWO_FACTOR_STATUS_UNAVAILABLE";
            statusError.status = 500;
            statusError.cause = error;
            throw statusError;
        });

        // No session here. The client completes the challenge at
        // /superadmin/two-factor/verify-login (enrolling first when needed).
        const challengeToken = twoFactor.generateChallengeToken({
            username: result.email,
            name: result.name,
            role: "superadmin",
            tenant_id: null,
        });

        return res.status(200).json({
            success: true,
            requiresTwoFactor: true,
            enrollmentRequired: !twoFactorStatus.enabled,
            challengeToken,
            user: { username: result.email, name: result.name, role: "superadmin" },
        });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("facing_issues_try_later") // Translate message
        });
    }
}

/**
 * POST /api/v1/superadmin/two-factor/enroll
 * Start 2FA enrolment using the password-step challenge as the credential.
 * Rejects re-enrolment for an already-enabled superadmin so a stolen password
 * cannot silently replace an existing second factor.
 */
exports.enrollTwoFactor = async (req, res) => {
    try {
        const challenge = requireSuperadminChallenge(req.body?.challengeToken);
        const jti = challenge.jti || challenge.jwtId || null;
        if (jti && (await twoFactor.isChallengeRevokedDB(jti))) {
            throw AppError.unauthorized("INVALID_CHALLENGE", "The sign-in challenge is invalid or has expired");
        }

        const status = await superadminTwoFactorStatus(challenge.username);
        if (status.enabled) {
            throw AppError.conflict(
                "TWO_FACTOR_ALREADY_ENABLED",
                "Two factor authentication is already enabled for this superadmin"
            );
        }

        const data = await twoFactor.enroll({
            principalType: SUPERADMIN_2FA_PRINCIPAL,
            principalId: challenge.username,
            tenantId: null,
            accountLabel: challenge.username,
        });
        return res.status(200).json({ success: true, data });
    } catch (error) {
        if (error && error.status) throw error;
        console.error("[superadmin] 2FA enrolment failed:", error);
        return res.status(500).json({
            success: false,
            message: req.__("facing_issues_try_later")
        });
    }
};

/**
 * POST /api/v1/superadmin/two-factor/confirm
 * Confirm enrolment with the first TOTP code; returns the recovery codes.
 */
exports.confirmTwoFactor = async (req, res) => {
    try {
        const challenge = requireSuperadminChallenge(req.body?.challengeToken);
        const code = req.body?.code;
        if (!code) throw AppError.badRequest("MISSING_CODE", "A 2FA code is required");

        const jti = challenge.jti || challenge.jwtId || null;
        if (jti && (await twoFactor.isChallengeRevokedDB(jti))) {
            throw AppError.unauthorized("INVALID_CHALLENGE", "The sign-in challenge is invalid or has expired");
        }

        const data = await twoFactor.confirm({
            principalType: SUPERADMIN_2FA_PRINCIPAL,
            principalId: challenge.username,
            tenantId: null,
            code,
        });

        await audit.record(
            {
                action: audit.ACTIONS.SECURITY,
                entity: "two_factor",
                entity_id: challenge.username,
                summary: "Superadmin two factor authentication enabled",
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({ success: true, data });
    } catch (error) {
        if (error && error.status) throw error;
        console.error("[superadmin] 2FA confirmation failed:", error);
        return res.status(500).json({
            success: false,
            message: req.__("facing_issues_try_later")
        });
    }
};

/**
 * POST /api/v1/superadmin/two-factor/verify-login
 * Final sign-in step: verify the second factor against the challenge, burn the
 * (single-use) challenge, and only then mint the superadmin session.
 */
exports.verifyTwoFactorLogin = async (req, res) => {
    try {
        const challengeToken = req.body?.challengeToken;
        const code = req.body?.code;
        if (!challengeToken || !code) {
            throw AppError.badRequest("MISSING_DETAILS", "A challenge token and a code are required");
        }

        const challenge = requireSuperadminChallenge(challengeToken);
        const jti = challenge.jti || challenge.jwtId || null;
        if (jti && (await twoFactor.isChallengeRevokedDB(jti))) {
            throw AppError.unauthorized("INVALID_CHALLENGE", "The sign-in challenge is invalid or has expired");
        }

        await twoFactor.verifySecondFactor({
            principalType: SUPERADMIN_2FA_PRINCIPAL,
            principalId: challenge.username,
            code,
            tenantId: null,
            role: "superadmin",
        });

        // Second factor proved: burn the challenge before minting anything so
        // the same token can never issue a second session.
        if (jti) twoFactor.revokeChallenge(jti);

        const admin = await getAdminUserDB(challenge.username);
        if (!admin) throw AppError.unauthorized("UNAUTHENTICATED", "The superadmin no longer exists");

        const user = await issueSuperadminSession(req, res, { username: admin.email, name: admin.name });

        await audit.record(
            {
                action: audit.ACTIONS.LOGIN,
                entity: "superadmin",
                entity_id: admin.email,
                summary: "Signed in with two factor authentication",
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({
            success: true,
            message: req.__("login_successful"), // Translate message
            user,
        });
    } catch (error) {
        if (error && error.status) throw error;
        console.error("[superadmin] 2FA verification failed:", error);
        return res.status(500).json({
            success: false,
            message: req.__("facing_issues_try_later")
        });
    }
};
exports.signOut = async (req, res) => {
    try {
        const user = req.user;
        const refreshToken = req.cookies.refreshToken;

        const cookieOptions = clearCookieOptions();

        res.clearCookie('accessToken', cookieOptions);
        res.clearCookie('refreshToken', cookieOptions);
        res.clearCookie('restroprosaas__authenticated', {
            ...clearCookieOptions(),
            httpOnly: false,
        });

        // remove refreshToken in DB.
        await removeRefreshTokenDB(user.username, refreshToken, user.tenant_id ?? null);

        return res.status(200).json({
            success: true,
            message: req.__("logout_successful") // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

function clearSessionCookies(res) {
    res.clearCookie('accessToken', clearCookieOptions());
    res.clearCookie('refreshToken', clearCookieOptions());
    res.clearCookie('restroprosaas__authenticated', {
        ...clearCookieOptions(),
        httpOnly: false,
    });
}

exports.getNewAccessToken = async (req, res) => {
    try {
        // AUTH-11: refresh tokens are HttpOnly-cookie-only. `req.refreshToken`
        // is set by hasRefreshToken from that same cookie, so both sources are
        // cookie-derived. Do not fall back to the x-refresh-token header or the
        // request body — those would let a JavaScript-readable token be
        // replayed against the platform refresh endpoint.
        const refreshToken =
            req.refreshToken ||
            req.cookies.refreshToken;

        if (!refreshToken) {
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                message: req.__("login_again_to_access") // Translate message
            });
        }

        // 1) The presented JWT must itself be a platform principal.
        // hasRefreshToken already verified the JWT, but verify again here so
        // direct controller calls (and tests) get the same guarantee: a
        // tenant refresh token can never mint a superadmin access token.
        let decoded = null;
        try {
            decoded = verifyToken(refreshToken, "refresh");
        } catch (error) {
            if (error && error.status) throw error;
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                message: req.__("login_again_to_access") // Translate message
            });
        }

        if (decoded.tenant_id != null || decoded.role !== "superadmin") {
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                code: "SUPERADMIN_SESSION_REQUIRED",
                message: req.__("login_again_to_access") // Translate message
            });
        }

        // 2) The session row must exist and must be a platform session.
        // Defence in depth: even a token whose JWT claims look right is
        // rejected when the stored session belongs to a tenant. This is
        // what stops a tenant user whose username equals a superadmin
        // e-mail from being promoted via /superadmin/refresh-token.
        const session = await verifyRefreshTokenDB(refreshToken);

        if (!session) {
            // A JWT-valid token with no row was rotated away or revoked.
            // A tombstoned hash means replay of a superseded token: revoke
            // every platform session of that principal, mirroring the
            // tenant flow.
            try {
                const tombstone = await findRefreshTombstoneDB(hashToken(refreshToken));
                if (tombstone) {
                    if (tombstone.tenant_id != null) {
                        clearSessionCookies(res);
                        return res.status(401).json({
                            success: false,
                            loginNeeded: true,
                            code: "SUPERADMIN_SESSION_REQUIRED",
                            message: req.__("login_again_to_access") // Translate message
                        });
                    }
                    await revokeAllUserSessionsDB(tombstone.username, null).catch(
                        (revokeError) => {
                            console.error("[superadmin] reuse revocation failed:", revokeError.message);
                        }
                    );
                    clearSessionCookies(res);
                    return res.status(401).json({
                        success: false,
                        loginNeeded: true,
                        code: "REFRESH_TOKEN_REUSE",
                        message: req.__("login_again_to_access") // Translate message
                    });
                }
            } catch (tombError) {
                if (tombError && tombError.status) throw tombError;
            }
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                message: req.__("login_again_to_access") // Translate message
            });
        }

        if (session.tenant_id != null) {
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                code: "SUPERADMIN_SESSION_REQUIRED",
                message: req.__("login_again_to_access") // Translate message
            });
        }

        // 3) The session must not be expired. Without this check an expired
        // session could mint access tokens forever.
        if (!isRefreshTokenUsable(session)) {
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                code: "SESSION_EXPIRED",
                message: req.__("login_again_to_access") // Translate message
            });
        }

        const u = await getAdminUserDB(session.username || decoded.username);
        if (!u) {
            clearSessionCookies(res);
            return res.status(401).json({
                success: false,
                loginNeeded: true,
                message: req.__("login_again_to_access") // Translate message
            });
        }

        const payload = {
            username: u.email,
            name: u.name,
            role: "superadmin",
        }

        const accessToken = generateAccessToken(payload);
        const newRefreshToken = generateRefreshToken(payload);

        const cookieOptions = {
            ...baseCookieOptions(),
            expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
        };

        const refreshTokenExpiry = new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH));
        const cookieRefreshTokenOptions = {
            ...baseCookieOptions(),
            expires: refreshTokenExpiry,
        };

        // Rotate: the old row is deleted and its hash tombstoned, the new
        // hash inserted in the same transaction (mirrors the tenant flow).
        // The old token is single-use from here on; idle-timeout capping is
        // intentionally not applied to platform sessions.
        await rotateRefreshTokenDB({
            username: session.username || u.email,
            tenantId: null,
            oldRefreshToken: refreshToken,
            newRefreshToken,
            expiry: refreshTokenExpiry,
            deviceIP: session.device_ip ?? req.ip ?? null,
            deviceName: session.device_name ?? null,
            deviceLocation: session.device_location ?? null,
        });

        res.cookie('accessToken', accessToken, cookieOptions);
        res.cookie('refreshToken', newRefreshToken, cookieRefreshTokenOptions);

        return res.status(200).json({
            success: true,
            message: req.__("new_token_created_successfully"), // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        clearSessionCookies(res);
        return res.status(401).json({
            success: false,
            loginNeeded: true,
            code: error?.code || "REFRESH_FAILED",
            message: req.__("login_again_to_access") // Translate message
        });
    }
};

exports.getTenants = async (req, res) => {
    try {
        const { page, perPage, search, status, type, from, to } = req.query;

        // if (!type) {
        //     return res.status(400).json({
        //       success: false,
        //       message: req.__("please_provide_required_details") // Translate message
        //     });
        //   }

        if (type == "custom") {
            if (!(from && to)) {
                return res.status(400).json({
                    success: false,
                    message: req.__("provide_from_to_dates") // Translate message
                });
            }
        }

        const result = await getTenantsDB(page, perPage, search, status, type, from, to);

        return res.status(200).json(result);
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.getSuperAdminTenantsCntData = async (req, res) => {
    try {

        const [activeTenants, inactiveTenants, allTenants] = await Promise.all([
            getActiveTenantsDB(),
            getInActiveTenantsDB(),
            getAllTenantsDB(),
        ]);

        return res.status(200).json({
            activeTenants, inactiveTenants, allTenants
        });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.getSuperAdminDashboardData = async (req, res) => {
    try {

        const [activeTenants, ordersProcessedToday, salesVolumeToday, mrr, arr] = await Promise.all([
            getActiveTenantsDB(),
            getOrdersProcessedTodayDB(),
            getSalesVolumeTodayDB(),
            getMRRValueDB(),
            getARRValueDB()
        ]);

        return res.status(200).json({
            activeTenants, ordersProcessedToday, salesVolumeToday, mrr, arr
        });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};

exports.addTenant = async (req, res) => {
    try {
        const { name, email, password, isActive } = req.body;
        if (!name || !email || !password) {
            return res.status(400).json({
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        // Block creating a tenant whose username matches a superadmin
        // e-mail: that name would let a tenant refresh mint a superadmin
        // session (mirrors the signUpDB reservation check).
        if (await isSuperadminEmail(email)) {
            return res.status(409).json({
                success: false,
                code: "USERNAME_RESERVED",
                message: req.__("that_username_is_reserved") // Translate message
            });
        }

        const isAdmin = 1;

        const tenantData = await addTenantDB({ name, email, password, isAdmin, isActive });

        // Never include the password in the audit trail.
        await audit.record(
            {
                action: audit.ACTIONS.CREATE,
                entity: "tenant",
                entity_id: tenantData?.tenantId,
                summary: `Tenant "${name}" created`,
                after: { name, email, isActive },
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({ message: req.__("tenant_added_successfully"), tenant: tenantData }); // Translate message
    } catch (error) {
      if (error && error.status) throw error;
        console.error("Error adding tenant:", error);

        if (error == "User already exist! Try Different Email!") {
            return res.status(409).json({ message: req.__("user_already_exist_try_different_email") }); // Translate message
        }

        if (error && error.code === "USERNAME_RESERVED") {
            return res.status(409).json({
                success: false,
                code: "USERNAME_RESERVED",
                message: req.__("that_username_is_reserved") // Translate message
            });
        }

        return res.status(500).json({ message: req.__("error_adding_tenant") }); // Translate message
    }
};


exports.updateTenant = async (req, res) => {
    try {
        const tenantId = req.params.id;
        const { name, email, isActive } = req.body;

        if (!tenantId) {
            return res.status(400).json({ message: req.__("invalid_tenant") }); // Translate message
        }
        if (!name || !email || isActive === undefined) {
            return res.status(400).json({ message: req.__("missing_required_fields") }); // Translate message
        }

        const tenantCnt = await getTenantCntByIdDB(tenantId);

        if (tenantCnt != 1) {
            return res.status(404).json({ message: req.__("tenant_not_found") }); // Translate message
        }

        const currentTenant = await getTenantDetailsByIdDB(tenantId);

        if (currentTenant.username !== email) {
            // check if email exists
            const isEmailExists = await checkEmailExistsSuperadminDB(email, tenantId);

            if (isEmailExists) {
                return res.status(400).json({
                    success: false,
                    message: req.__("account_exists_try_login") // Translate message
                });
            }

            // Block renaming a tenant login to a superadmin e-mail.
            if (await isSuperadminEmail(email)) {
                return res.status(409).json({
                    success: false,
                    code: "USERNAME_RESERVED",
                    message: req.__("that_username_is_reserved") // Translate message
                });
            }
        }

        await updateTenantDB(tenantId, name, email, isActive, currentTenant.username);

        if (currentTenant.username !== email || (isActive == 0 && currentTenant.is_active == 1)) {
            await logoutAllUsersOfTenantDB(tenantId);
        }

        await audit.record(
            {
                action: audit.ACTIONS.UPDATE,
                entity: "tenant",
                entity_id: tenantId,
                summary: `Tenant "${name}" updated`,
                before: { username: currentTenant.username, is_active: currentTenant.is_active },
                after: { name, email, isActive },
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({ message: req.__("tenant_updated_successfully") }); // Translate message
    } catch (error) {
      if (error && error.status) throw error;
        console.error('Error updating tenant:', error);
        return res.status(500).json({ message: req.__("error_updating_tenant") }); // Translate message
    }
};

exports.deleteTenant = async (req, res) => {
    try {
        const tenantId = req.params.id;

        if (!tenantId) {
            return res.status(400).json({ message: req.__("invalid_tenant") }); // Translate message
        }

        const tenantCnt = await getTenantCntByIdDB(tenantId);

        if (tenantCnt != 1) {
            return res.status(404).json({ message: req.__("tenant_not_found") }); // Translate message
        }

        const currentTenant = await getTenantDetailsByIdDB(tenantId);

        await deleteTenantDB(tenantId);

        await audit.record(
            {
                action: audit.ACTIONS.DELETE,
                entity: "tenant",
                entity_id: tenantId,
                summary: `Tenant ${tenantId} deleted`,
                before: currentTenant,
            },
            audit.contextFromRequest(req)
        );

        return res.status(200).json({
            success: true,
            message: req.__("tenant_deleted_successfully") // Translate message
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.getTenantsDataByStatus = async (req, res) => {
    try {
        const status = req.params.status;

        if (status != 'active' && status != 'inactive' && status != 'all') {
            return res.status(400).json({
                success: false,
                message: req.__("invalid_status_try_again_later") // Translate message
            });
        }

        let data;

        if (status == 'active') {
            data = await getTenantsDataByStatusDB(1);
        } else if (status == 'inactive') {
            data = await getTenantsDataByStatusDB(0);
        } else if (status == 'all') {
            data = await getTenantsDataByStatusDB(null);

        }

        return res.status(200).json(data);
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.getTenantSubscriptionHistory = async (req, res) => {
    try {
        const tenantId = req.params.id;

        const subscriptionHistory = await getTenantSubscriptionHistoryDB(tenantId);

        // tenant info
        const tenantDetails = await getTenantDetailsDB(tenantId);

        // store details
        const storeDetails = await getTenantStoreDetailsDB(tenantId);

        // tenant users
        const tenantTotalUsers = await getTenantTotalUsersDB(tenantId);

        return res.status(200).json({
            tenantInfo: tenantDetails,
            storeDetails: storeDetails,
            totalUsers: tenantTotalUsers,
            subscriptionHistory: subscriptionHistory
        });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
}

exports.getSuperAdminReportsData = async (req, res) => {
    try {
        const from = req.query.from || null;
        const to = req.query.to || null;
        const type = req.query.type;

        if (!type) {
            return res.status(400).json({
                success: false,
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        if (type == 'custom') {
            if (!(from && to)) {
                return res.status(400).json({
                    success: false,
                    message: req.__("provide_from_to_dates") // Translate message
                });
            }
        }

        const [activeTenants, mrr, arr, totalCustomers, topSellingItems, salesVolume, ordersProcessed] = await Promise.all([
            getActiveTenantsDB(),
            getMRRValueDB(),
            getARRValueDB(),
            getRestaurantsTotalCustomersDB(),
            getSuperAdminTopSellingItemsDB(type, from, to),
            getSuperAdminSalesVolumeDB(type, from, to),
            getSuperAdminOrdersProcessedDB(type, from, to)
        ]);

        return res.status(200).json({
            activeTenants, mrr, arr, totalCustomers, topSellingItems,
            salesVolume, ordersProcessed
        });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};

// payment-gateways
exports.updateGatewayCredentials = async (req, res) => {
    try {
        const { gateway_name, credentials } = req.body;

        if (!gateway_name || !credentials || typeof credentials !== 'object') {
            return res.status(400).json({ message: req.__("invalid_payload") });
        }

        // validate stripe key
        if (gateway_name === "stripe" && credentials.secret_key) {
            try {
                const stripe = new Stripe(credentials?.secret_key);
                await stripe.accounts.retrieve(); // validation call
            } catch {
                return res.status(400).json({ message: "Invalid Stripe API key" });
            }
        }

         // 2️⃣ Get existing encrypted credentials
        const existing = await getGatewayDB(gateway_name);

        const existingCredentials = existing?.credentials || {};

        // NOTE: never log the credentials themselves — only which keys are set.

        // 3?? Encrypt only updated fields
        const encryptedUpdates = encryptCredentials(credentials);

        // 4️⃣ Merge (THIS IS THE KEY PART)
        const finalCredentials = {
          ...(existingCredentials || {}),
          ...encryptedUpdates
        };

        await upsertGatewayDB(gateway_name, finalCredentials);

        return res.json({ message: req.__("payment_gateway_saved_successfully") });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};

exports.updateGatewayStatus = async (req, res) => {
    try {
        const { name, status } = req.body;
        await updateGatewayStatusDB(name, status);
        return res.json({ message: req.__("payment_gateway_status_updated_successfully") });
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};

exports.getGatewayDetails = async (req, res) => {
    try {
        const name = req.params.name;
        const row = await getGatewayDB(name);
        return res.json({
          gateway_name: row.gateway_name,
          status: row.status,
          credentials: sanitizeCredentialsForUI(row.credentials)
        });

    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};

exports.activatePaymentGateway = async (req, res) => {
    try {
        const result = await activatePaymentGatewayDB();
        // Never return the credential material — only the metadata.
        const sanitized = result
            ? {
                ...result,
                credentials: sanitizeCredentialsForUI(result.credentials),
            }
            : result;
        return res.status(200).json(sanitized);
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({ message: req.__("something_went_wrong_try_later") }); // Translate message
    }
};

exports.getAllPaymentGateways = async (req, res) => {
    try {
        const data = await getAllPaymentGatewaysDB();
        
        const sanitized = data.map(row => ({
          id: row.id,
          gateway_name: row.gateway_name,
          status: row.status,
          created_at: row.created_at,
          credentials: sanitizeCredentialsForUI(row.credentials)
        }));

        return res.json(sanitized);
    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("something_went_wrong_try_later") // Translate message
        });
    }
};