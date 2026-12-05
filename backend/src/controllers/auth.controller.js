// Facade: password flows live in ./auth/password and Stripe/Paystack
// webhooks in ./auth/webhook. Re-exported here so route wiring never changes.
const { CONFIG } = require("../config");
const {
  cookieOptions: baseCookieOptions,
  refreshCookieOptions,
  clearCookieOptions,
} = require("../utils/cookie");
const {
  signInDB,
  removeRefreshTokenDB,
  addRefreshTokenDB,
  verifyRefreshTokenDB,
  isRefreshTokenUsable,
  removeRefreshTokenByDeviceIdDB,
  getDevicesDB,
  checkEmailExistsDB,
  signUpDB,
  getSubscriptionDetailsDB,
  getUserDB,
  getTenantById,
  getUserDeviceId,
  rotateRefreshTokenDB,
  removeRefreshTokenByTenanatId,
  hashToken,
  findRefreshTombstoneDB,
  revokeAllUserSessionsDB,
} = require("../services/auth.service");
const {
  generateAccessToken,
  generateRefreshToken,
  verifyToken,
} = require("../utils/jwt");
const bcrypt = require("bcryptjs");
const {
  updateTokenVersion,
  getProductIdFromPriceId,
} = require("../services/plans.service");
const { getGatewayDB } = require("../services/superadmin.service");
const twoFactor = require("../services/two_factor.service");
const idleTimeout = require("../services/idle_timeout.service");
const anomaly = require("../services/security_anomaly.service");
const { ref } = require("process");
const Stripe = require("stripe");
const { decryptCredentials } = require("../utils/encryptCredentials");
const logger = require("../utils/logger");
const audit = require("../services/audit.service");
const { getEffectivePermissions } = require("../services/permission.service");

const { forgotPassword, resetPassword } = require("./auth/password");
const { stripeWebhook, paystackWebhook } = require("./auth/webhook");

exports.forgotPassword = forgotPassword;
exports.resetPassword = resetPassword;
exports.stripeWebhook = stripeWebhook;
exports.paystackWebhook = paystackWebhook;

exports.signIn = async (req, res) => {
  try {
    const username = req.body.username;
    const password = req.body.password;
    const tenantHint = req.body.tenant ?? req.body.tenant_id ?? req.body.restaurant;

    if (!(username && password)) {
      return res.status(400).json({
        success: false,
        message: req.__("please_provide_required_details"), // Translate message
      });
    }

    const result = await signInDB(username, password, tenantHint);

    if (result) {
      const deviceIP = req.connection?.remoteAddress || req.ip;
      const deviceDetails = req.useragent;
      const deviceName = deviceDetails ? `${deviceDetails.platform}\nBrowser: ${deviceDetails.browser}` : null;

      // ---------------------------------------------------------------
      // Two factor authentication: the password alone is not enough.
      // ---------------------------------------------------------------
      const twoFactorStatus = await twoFactor
        .getStatus({
          principalType: "user",
          principalId: result.username,
          tenantId: result.tenant_id,
          role: result.role,
        })
        .catch((error) => {
          // Fail closed: without a 2FA verdict the password alone must never
          // mint a session. Previously this silently bypassed 2FA.
          console.error("[auth] could not read the 2FA status:", error.message);
          const statusError = new Error("Two factor status check failed");
          statusError.code = "TWO_FACTOR_STATUS_UNAVAILABLE";
          statusError.status = 500;
          statusError.cause = error;
          throw statusError;
        });

      if (twoFactorStatus.enabled || twoFactorStatus.required) {
        if (!twoFactorStatus.enabled) {
          // The tenant requires 2FA but this user never enrolled.
          return res.status(403).json({
            success: false,
            code: "TWO_FACTOR_ENROLLMENT_REQUIRED",
            message: "Two factor authentication is required for your account. Please enroll first.",
          });
        }

        const challengeToken = twoFactor.generateChallengeToken({
          username: result.username,
          tenant_id: result.tenant_id,
          role: result.role,
          name: result.name,
        });

        await anomaly.recordLoginEvent({
          tenantId: result.tenant_id,
          username: result.username,
          ip: deviceIP,
          userAgent: req.get?.("user-agent") || null,
          outcome: "success",
        });

        return res.status(200).json({
          success: true,
          requiresTwoFactor: true,
          challengeToken,
          user: {
            username: result.username,
            name: result.name,
            role: result.role,
            tenant_id: result.tenant_id,
          },
        });
      }

      // set cookie
      const cookieOptions = {
        ...baseCookieOptions(),
        expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
      };

      const idleSettings = await idleTimeout
        .getEffectiveSettings(result.tenant_id, result.username)
        .catch(() => ({ timeoutMinutes: idleTimeout.DEFAULT_IDLE_MINUTES }));

      const refreshTokenExpiry = idleTimeout.capSessionExpiry(
        new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH)),
        idleSettings.timeoutMinutes
      );
      const cookieRefreshTokenOptions = {
        ...refreshCookieOptions(),
        expires: refreshTokenExpiry,
      };

      result.password = undefined;
      delete result.scope;
      // Never turn a permission-resolution failure into an empty permission
      // set: that produced a valid session with no dashboard and 403s on
      // every API call. Fail the login so the fault is visible and retryable.
      result.permissions = await getEffectivePermissions(result.username, result.tenant_id);

      const payload = {
        user_id: result.user_id,
        tenant_id: result.tenant_id,
        username: result.username,
        name: result.name,
        role: result.role,
        tokenVersion: result.token_version,
        // scope: result.scope,
        is_active: result.is_active,
        // planFeautures: JSON.parse(result.features || "[]")
      };
      const accessToken = generateAccessToken(payload);
      const refreshToken = generateRefreshToken(payload);

      res.cookie("accessToken", accessToken, cookieOptions);
      res.cookie("refreshToken", refreshToken, cookieRefreshTokenOptions);
      res.cookie("restroprosaas__authenticated", true, {
        ...clearCookieOptions(),
        httpOnly: false,
        expires: refreshTokenExpiry,
      });

      // set refresh token in DB.
      const deviceLocation = "";
      await addRefreshTokenDB(
        username,
        refreshToken,
        refreshTokenExpiry,
        deviceIP,
        deviceName,
        deviceLocation,
        result.tenant_id
      );

      await anomaly.recordLoginEvent({
        tenantId: result.tenant_id,
        username: result.username,
        ip: deviceIP,
        userAgent: req.get?.("user-agent") || null,
        outcome: "success",
      });

      // Tokens are delivered ONLY via the HttpOnly/Secure/SameSite cookies set
      // above. Never echo them in the JSON body: a body value is readable by
      // any script on the SPA origin, which defeats the HttpOnly protection.
      return res.status(200).json({
        success: true,
        message: req.__("login_successful"), // Translate message
        user: result,
      });
    } else {
      const failureIp = req.connection?.remoteAddress || req.ip;
      const failureUserAgent = req.get?.("user-agent") || null;
      await anomaly.recordLoginEvent({
        username: username,
        ip: failureIp,
        userAgent: failureUserAgent,
        outcome: "failure",
      });
      await audit.record(
        {
          action: audit.ACTIONS.SECURITY,
          entity: "user",
          entity_id: username,
          summary: "Failed user sign-in: invalid credentials",
        },
        { tenant_id: null, username: username, ip: failureIp, userAgent: failureUserAgent }
      );

      return res.status(401).json({
        success: false,
        message: req.__("email_or_password_invalid"), // Translate message
      });
    }
  } catch (error) {
    if (error && error.code === "TENANT_REQUIRED") {
      return res.status(400).json({
        success: false,
        code: "TENANT_REQUIRED",
        message: error.message,
      });
    }
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("facing_issues_try_later"), // Translate message
    });
  }
};

exports.signUp = async (req, res) => {
  try {
    const biz_name = req.body.biz_name;
    const username = req.body.username;
    const password = req.body.password;

    if (!(biz_name && username && password)) {
      return res.status(400).json({
        success: false,
        message: req.__("please_provide_required_details"), // Translate message
      });
    }

    // check if email exists
    const isEmailExists = await checkEmailExistsDB(username);

    if (isEmailExists) {
      return res.status(400).json({
        success: false,
        message: req.__("account_exists_try_login"), // Translate message
      });
    }

    // encrypt the password
    const encryptedPassword = await bcrypt.hash(password, CONFIG.PASSWORD_SALT);

    await signUpDB(biz_name, username, encryptedPassword);

    return res.status(200).json({
      success: true,
      message: req.__("account_created_login_now"), // Translate message
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("cant_register_try_later"), // Translate message
    });
  }
};

exports.signOut = async (req, res) => {
  try {
    const user = req.user;
    // AUTH-11: refresh tokens are HttpOnly-cookie-only. `req.refreshToken` is
    // set by hasRefreshToken from that same cookie, so both sources are
    // cookie-derived. Never fall back to the x-refresh-token header or the
    // request body — those would let a JS-readable token be replayed.
    const refreshToken = req.refreshToken || req.cookies.refreshToken;

    res.clearCookie("accessToken", clearCookieOptions());
    res.clearCookie("refreshToken", clearCookieOptions());
    res.clearCookie("restroprosaas__authenticated", {
      ...clearCookieOptions(),
      httpOnly: false,
    });

    // remove refreshToken in DB safely
    if (user?.username) {
      await removeRefreshTokenDB(user.username, refreshToken, user.tenant_id ?? null).catch((err) => {
        console.error("[auth] signout token cleanup warning:", err.message);
      });
    }

    return res.status(200).json({
      success: true,
      message: req.__("logout_successful"), // Translate message
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

// exports.getNewAccessToken = async (req, res) => {
//     try {
//         const user = req.user;
//         const refreshToken = req.cookies.refreshToken;

//         console.log("cookies",refreshToken);

//         // verify the refresh token with the DB
//         const isExist = await verifyRefreshTokenDB(refreshToken);
//         console.log("isExist",isExist);
//         if(isExist) {
//             // generate new access token
//             // set cookie
//             const cookieOptions = {
//                 expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
//                 httpOnly: true,
//                 domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
//                 sameSite: false,
//                 secure: process.env.NODE_ENV == "production",
//                 path: "/"
//             };
//             const u = await getUserDB(user.username, user.tenant_id);
//             const payload = {
//                 tenant_id: u.tenant_id,
//                 is_active: u.is_active,
//                 username: u.username,
//                 name: u.name,
//                 role: u.role,
//                 tokenVersion: u.token_version,
//                 // scope: u.scope,
//                 // planFeautures: JSON.parse(u.features || "[]")
//             }
//             const accessToken = generateAccessToken(payload);

//             res.cookie('accessToken', accessToken, cookieOptions);

//             return res.status(200).json({
//                 success: true,
//                 message: req.__("new_token_created_successfully"), // Translate message
//                 accessToken
//             });
//         } else {
//             res.clearCookie('accessToken', {
//                 expires: new Date(Date.now() ),
//                 httpOnly: true,
//                 domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
//                 sameSite: false,
//                 secure: process.env.NODE_ENV == "production",
//                 path: "/"
//             });
//             res.clearCookie('refreshToken', {
//                 expires: new Date(Date.now()),
//                 httpOnly: true,
//                 domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
//                 sameSite: false,
//                 secure: process.env.NODE_ENV == "production",
//                 path: "/"
//             });
//             res.clearCookie('restroprosaas__authenticated', {
//                 expires: new Date(Date.now()),
//                 domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
//                 sameSite: false,
//                 secure: process.env.NODE_ENV == "production",
//                 path: "/"
//             });
//             return res.status(401).json({
//                 success: false,
//                 loginNeeded: true,
//                 message: req.__("login_again_to_access") // Translate message
//             });
//         }

//     } catch (error) {
//         console.error(error);
//         return res.status(500).json({
//             success: false,
//             message: req.__("something_went_wrong_try_later") // Translate message
//         });
//     }
// };

exports.getNewAccessToken = async (req, res) => {
  try {
    // AUTH-11: refresh tokens are HttpOnly-cookie-only. `req.refreshToken` is
    // set by hasRefreshToken from that same cookie, so both sources are
    // cookie-derived. Never fall back to the x-refresh-token header or the
    // request body — those would let a JS-readable token be replayed.
    const refreshToken = req.refreshToken || req.cookies.refreshToken;
    if (!refreshToken) throw new Error("No refresh token");

    // 1️⃣ Verify refresh token JWT
    const decoded = verifyToken(refreshToken, "refresh");

    // 2️⃣ Check refresh token exists in DB
    const session = await verifyRefreshTokenDB(refreshToken);
    if (!session) {
      // A JWT-valid token with no session row is a previously-valid token that
      // was rotated away (or revoked). If its hash was tombstoned at rotation
      // time this is a reuse of a superseded token: treat it as possible
      // theft and revoke every session of that user + tenant.
      const tombstone = await findRefreshTombstoneDB(hashToken(refreshToken));
      if (tombstone) {
        // RFC 6819 Grace Period:
        // In SPAs and concurrent tab environments, a refresh token may rotate while an
        // in-flight network request carrying the just-superseded token is still arriving.
        // A grace period (30s) prevents network jitter / React StrictMode concurrency
        // from revoking legitimate user sessions.
        const supersededAt = tombstone.superseded_at ? new Date(tombstone.superseded_at).getTime() : 0;
        const now = Date.now();
        const gracePeriodMs = 30 * 1000;

        if (supersededAt && (now - supersededAt) < gracePeriodMs) {
          logger.warn(`[auth] Refresh token rotated within grace period (${Math.round((now - supersededAt) / 1000)}s ago) for ${tombstone.username}. Gracefully rejecting without session revocation.`);
          return res.status(401).json({
            success: false,
            code: "TOKEN_ALREADY_ROTATED",
            message: "Token already rotated",
          });
        }

        await revokeAllUserSessionsDB(tombstone.username, tombstone.tenant_id ?? null).catch(
          (revokeError) => {
            console.error("[auth] reuse revocation failed:", revokeError.message);
          }
        );
        const reuseError = new Error("Refresh token reuse detected");
        reuseError.code = "REFRESH_TOKEN_REUSE";
        throw reuseError;
      }
      throw new Error("Refresh token revoked");
    }

    // 2️⃣-bis The session must not be past its expiry. Without this check an
    // expired session could still mint a new access token forever.
    if (!isRefreshTokenUsable(session)) {
      const error = new Error("Refresh token expired");
      error.code = "SESSION_EXPIRED";
      throw error;
    }

    // 2️⃣-ter The idle timeout is enforced SERVER SIDE: a session that was
    // idle for longer than the configured timeout cannot be refreshed.
    const idleSettings = await idleTimeout
      .getEffectiveSettings(session.tenant_id || decoded.tenant_id, session.username || decoded.username)
      .catch(() => ({ timeoutMinutes: idleTimeout.DEFAULT_IDLE_MINUTES }));

    const lastSeenAt = session.idle_last_seen_at || session.created_at;
    try {
      idleTimeout.assertSessionActive({
        lastSeenAt,
        timeoutMinutes: idleSettings.timeoutMinutes,
      });
    } catch (idleError) {
      // The session is idle-expired: it cannot be refreshed. The cookies are
      // cleared below, in the catch block.
      idleError.code = "SESSION_IDLE_TIMEOUT";
      throw idleError;
    }

    // 3️⃣ Validate tenant + token version. Previously disabled, which let a
    // token minted before a forced logout / password change keep refreshing
    // until its own expiry. Compares numerically to match auth.middleware.
    const effectiveTenantId = session.tenant_id ?? decoded.tenant_id ?? null;
    if (effectiveTenantId !== null && effectiveTenantId !== undefined) {
      const tenant = await getTenantById(effectiveTenantId);
      if (!tenant) throw new Error("Tenant not found");

      if (Number(decoded.tokenVersion ?? 0) !== Number(tenant.token_version ?? 0)) {
        const versionError = new Error("Token version mismatch");
        versionError.code = "TOKEN_VERSION_MISMATCH";
        throw versionError;
      }
    }

    // 4️⃣ Get fresh user data
    const user = await getUserDB(decoded.username, decoded.tenant_id);

    if (!user) {
      const error = new Error("User not found");
      error.code = "UNAUTHENTICATED";
      throw error;
    }

    // Fail the refresh rather than minting a session with zero permissions.
    const effectivePermissions = await getEffectivePermissions(user.username, user.tenant_id);

    delete user.scope;
    const userDetails = {
      ...user,
      permissions: effectivePermissions,
      planFeautures: JSON.parse(user.planFeatures || "[]"),
    };
    delete userDetails.scope;

    const payload = {
      user_id: user.user_id,
      tenant_id: user.tenant_id,
      username: user.username,
      name: user.name,
      role: user.role,
      is_active: user.is_active,
      tokenVersion: user.token_version,
    };

    // 5️⃣ Generate new tokens and ROTATE the refresh token: the old row is
    // deleted and its hash tombstoned, the new hash is inserted in the same
    // transaction. The old token is single-use from here on.
    const newAccessToken = generateAccessToken(payload);
    const newRefreshToken = generateRefreshToken(payload);

    const cookieOptions = {
      ...baseCookieOptions(),
      expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
    };

    const refreshTokenExpiry = idleTimeout.capSessionExpiry(
      new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH)),
      idleSettings.timeoutMinutes
    );
    const refreshCookieOptions = {
      ...baseCookieOptions(),
      expires: refreshTokenExpiry,
    };

    await rotateRefreshTokenDB({
      username: session.username || decoded.username,
      tenantId: effectiveTenantId,
      oldRefreshToken: refreshToken,
      newRefreshToken,
      expiry: refreshTokenExpiry,
      deviceIP: session.device_ip ?? req.ip ?? null,
      deviceName: session.device_name ?? null,
      deviceLocation: session.device_location ?? null,
    });

    res.cookie("accessToken", newAccessToken, cookieOptions);
    res.cookie("refreshToken", newRefreshToken, refreshCookieOptions);

    // Tokens are delivered ONLY via the HttpOnly/Secure/SameSite cookies set
    // above. Never echo them in the JSON body: a body value is readable by
    // any script on the SPA origin, which defeats the HttpOnly protection.
    return res.status(200).json({
      success: true,
      message: req.__("new_token_created_successfully"),
      userDetails,
    });
  } catch (error) {
    const idleTimeoutError = error && error.code === "SESSION_IDLE_TIMEOUT";

    if (error && error.status && !idleTimeoutError) throw error;
    // 🔥 Logout safely
    res.clearCookie("accessToken", clearCookieOptions());
    res.clearCookie("refreshToken", clearCookieOptions());
    res.clearCookie("restroprosaas__authenticated", {
      ...clearCookieOptions(),
      httpOnly: false,
    });

    const idleTimeoutFailure = error && error.code === "SESSION_IDLE_TIMEOUT";

    return res.status(401).json({
      success: false,
      loginNeeded: true,
      code: error?.code || "REFRESH_FAILED",
      idleTimeout: Boolean(idleTimeoutFailure),
      message: idleTimeoutFailure
        ? "Your session expired because of inactivity. Please sign in again."
        : req.__("login_again_to_access"),
    });
  }
};

exports.removeDeviceAccessToken = async (req, res) => {
  try {
    const user = req.user;
    const myRefreshToken = req.cookies.refreshToken;
    const deviceId = req.body.device_id;

    if (myRefreshToken == deviceId) {
      return res.status(400).json({
        success: false,
        message: req.__("operation_not_allowed"), // Translate message
      });
    }

    await removeRefreshTokenByDeviceIdDB(user.username, deviceId, user.tenant_id ?? null);

    return res.status(200).json({
      success: true,
      message: req.__("device_removed_successfully"), // Translate message
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

exports.getDevices = async (req, res) => {
  try {
    const user = req.user;
    const myRefreshToken = req.cookies.refreshToken;

    const devices = await getDevicesDB(user.username, user.tenant_id ?? null);

    const modifiedDevices = devices.map((device) => {
      const newDevice = new Object({
        ...device,
        isMyDevice: device.refresh_token === hashToken(myRefreshToken),
      });
      return newDevice;
    });

    return res.status(200).json(modifiedDevices);
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

exports.getSubscriptionDetails = async (req, res) => {
  try {
    const user = req.user;
    const result = await getSubscriptionDetailsDB(user.tenant_id);
    return res.status(200).json(result);
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

exports.cancelSubscription = async (req, res) => {
  try {
    const user = req.user;
    const id = req.body.id;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: req.__("invalid_request"), // Translate message
      });
    }

    // get stripe key from DB
    const row = await getGatewayDB("stripe");

    if (!row?.credentials) {
      console.error("Stripe credentials not configured");
      // Why 200?
      // Stripe event is valid
      // Your system is not ready
      // Retrying won’t fix it
      // So tell Stripe: “Got it, stop retrying”
      return res.status(200).send();
    }

    // 🔓 decrypt here
    const creds = decryptCredentials(row.credentials);
    const stripe = new Stripe(creds?.secret_key);

    const subscription = await stripe.subscriptions.retrieve(id);
    // const subscription = await stripe.subscriptions.cancel(
    //     id
    // );

    const isTrial = subscription?.status === "trialing";
    let result;

    // 2️⃣ Logic
    if (isTrial) {
      // Immediately cancel
      result = await stripe.subscriptions.cancel(id);
    } else {
      // Stay until trial end
      result = await stripe.subscriptions.update(id, {
        cancel_at_period_end: true,
      });
    }

    // generate new access token
    // set cookie
    // const cookieOptions = {
    //     expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
    //     httpOnly: true,
    //     domain: CONFIG.FRONTEND_DOMAIN_COOKIE,
    //     sameSite: false,
    //     secure: process.env.NODE_ENV == "production",
    //     path: "/"
    // };
    // const payload = {
    //     tenant_id: user.tenant_id,
    //     is_active: isTrial ? 0 : 1,
    //     username: user.username,
    //     name: user.name,
    //     role: user.role,
    //     scope: user.scope,
    // }
    // const accessToken = generateAccessToken(payload);

    // res.cookie('accessToken', accessToken, cookieOptions);

    return res.status(200).json({
      success: true,
      message: req.__("subscription_cancelled_no_longer_charged"), // Translate message
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    return res.status(500).json({
      success: false,
      message: req.__("something_went_wrong_try_later"), // Translate message
    });
  }
};

exports.stripeProductSubscriptionLookup = async (req, res) => {
  try {
    const productId = req.body.id;
    const user = req.user;
    let { is_trial, trial_days } = req.body;

    if (!productId || typeof productId !== "string") {
      return res.status(400).json({
        success: false,
        message: "Invalid or missing Stripe price",
      });
    }

    // get stripe key from DB
    const row = await getGatewayDB("stripe");

    if (!row?.credentials) {
      console.error("Stripe credentials not configured");
      // Why 200?
      // Stripe event is valid
      // Your system is not ready
      // Retrying won’t fix it
      // So tell Stripe: “Got it, stop retrying”
      return res.status(200).send();
    }

    // 🔓 decrypt here
    const creds = decryptCredentials(row.credentials);
    if (!creds?.secret_key) {
      throw new Error("Stripe secret key not configured");
    }
    const stripe = new Stripe(creds?.secret_key);

    // 1️⃣ Check if tenant already consumed trial
    const alreadyTookTrial = await getTenantById(user.tenant_id);

    if (alreadyTookTrial?.hasTrial === 1 && is_trial == 1) {
      return res.status(400).json({
        success: true,
        message: "You have already taken a Free trial",
      });
    }

    if (is_trial && (!trial_days || Number(trial_days) <= 0)) {
      return res.status(400).json({ message: "Invalid trial days" });
    }

    // const prices = await stripe.prices.list({
    //     lookup_keys: [productId],
    //     expand: ['data.product'],
    // });

    // console.log(prices);

    let userDeviceId;
    if (user?.username) {
      userDeviceId = await getUserDeviceId(user.username, user.tenant_id ?? null);
    }

    const session = await stripe.checkout.sessions.create({
      billing_address_collection: "auto",
      customer_email: user.username,
      metadata: {
        tenant_id: user.tenant_id,
        device_id: userDeviceId || "",
      },
      line_items: [
        {
          price: productId,
          // price: prices.data[0].id,
          quantity: 1,
        },
      ],
      mode: "subscription",

      ...(is_trial && {
        subscription_data: {
          trial_period_days: trial_days || 7,
        },
      }),

      success_url: `${CONFIG.FRONTEND_DOMAIN}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${CONFIG.FRONTEND_DOMAIN}/cancelled-payment`,
    });

    return res.status(200).json({
      success: true,
      url: session.url,
    });
  } catch (error) {
    if (error && error.status) throw error;
    logger.error("Checkout session creation failed", { message: error?.message, stack: error?.stack });
    return res.status(500).json({
      success: false,
      message: req.__("cant_retrieve_product_subscription_try_later"), // Translate message
    });
  }
};

