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

exports.signIn = async (req, res) => {
    try {

        // NOTE(auth): superadmin tokens carry role "superadmin" and no
        // tenant_id, so the tenant-scoped 2FA policy in two_factor.service
        // (getStatus with tenantId null) does not apply here. Do not add a
        // tenant 2FA gate without a platform-level policy for superadmins.
        const username = req.body.username;
        const password = req.body.password;

        if (!(username && password)) {
            return res.status(400).json({
                success: false,
                message: req.__("please_provide_required_details") // Translate message
            });
        }

        const result = await signInDB(username, password);

        if (result) {
            // set cookie
            const cookieOptions = {
                ...baseCookieOptions(),
                expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY)),
            };

            const refreshTokenExpiry = new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH));
            const cookieRefreshTokenOptions = {
                ...baseCookieOptions(),
                expires: refreshTokenExpiry,
            };

            result.password = undefined;

            const payload = {
                username: result.email,
                name: result.name,
                role: "superadmin",
            }
            const accessToken = generateAccessToken(payload);
            const refreshToken = generateRefreshToken(payload);

            res.cookie('accessToken', accessToken, cookieOptions);
            res.cookie('refreshToken', refreshToken, cookieRefreshTokenOptions);
            res.cookie('restroprosaas__authenticated', true, {
                ...clearCookieOptions(),
                httpOnly: false,
                expires: new Date(Date.now() + parseInt(CONFIG.COOKIE_EXPIRY_REFRESH)),
            })

            // set refresh token in DB.
            const deviceDetails = req.useragent;

            const deviceIP = req.connection.remoteAddress;
            const deviceName = `${deviceDetails.platform}\nBrowser: ${deviceDetails.browser}`;
            const deviceLocation = null;
            await addRefreshTokenDB(username, refreshToken, refreshTokenExpiry, deviceIP, deviceName, deviceLocation, null);

            return res.status(200).json({
                success: true,
                message: req.__("login_successful"), // Translate message
                accessToken,
                user: payload
            })

        } else {
            return res.status(401).json({
                success: false,
                message: req.__("email_or_password_invalid") // Translate message
            });
        }


    } catch (error) {
      if (error && error.status) throw error;
        console.error(error);
        return res.status(500).json({
            success: false,
            message: req.__("facing_issues_try_later") // Translate message
        });
    }
}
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
        const refreshToken =
            req.refreshToken ||
            req.cookies.refreshToken ||
            req.headers["x-refresh-token"] ||
            req.body?.refreshToken;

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
            accessToken,
            refreshToken: newRefreshToken,
            newRefreshToken,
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

        await deleteTenantDB(tenantId);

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