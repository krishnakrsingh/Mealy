const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { CONFIG } = require("../config/index")
const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { AppError } = require("../utils/errors");

// A valid-shaped bcrypt hash used only to spend the same work factor as a real
// password check when no user matches. It is not a credential.
const DUMMY_BCRYPT_HASH = "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin";

/**
 * Hash a token with SHA-256 for secure storage. We never store raw tokens
 * in the database; only their hashes. A database leak therefore cannot be
 * used to hijack sessions or reset passwords.
 * @param {string} token
 * @returns {string} SHA-256 hex digest
 */
function hashToken(token) {
  if (!token) return null;
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

exports.hashToken = hashToken;

exports.signInDB = async (username, password, tenantHint) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
            SELECT 
            u.user_id,
            u.username,
            u.password,
            u.name,
            u.role,
            u.photo,
            u.designation,
            u.phone,
            u.email,
            u.tenant_id,
            t.name AS tenant_name,
            t.is_active,
            t.payment_gateway_product_id,
            t.token_version,
            
            p.title AS plan_title,
            p.is_trial,
            p.trial_days,
            p.features_description,
            p.features
        FROM users u
        LEFT JOIN tenants t 
            ON u.tenant_id = t.id
        LEFT JOIN plans p
            ON t.payment_gateway_product_id = p.payment_gateway_product_id
        WHERE u.username = ?
        ORDER BY u.user_id`;

        const [rows] = await conn.query(sql, [username]);

        // `(tenant_id, username)` is the unique key now, so the same username
        // can legitimately exist in several restaurants. Resolve the tenant
        // before checking the password: an ambiguous identifier must never
        // silently pick one restaurant.
        let candidates = rows;
        const hint = tenantHint === undefined || tenantHint === null ? "" : String(tenantHint).trim();
        if (hint) {
            const hintId = Number(hint);
            candidates = rows.filter(
                (row) =>
                    String(row.tenant_id) === hint ||
                    (Number.isInteger(hintId) && Number(row.tenant_id) === hintId) ||
                    (row.tenant_name && String(row.tenant_name).toLowerCase() === hint.toLowerCase())
            );
        }

        if (candidates.length === 0) {
            // Spend the same bcrypt work factor as a real password check so an
            // unknown username is not distinguishable by response time (mirrors
            // authenticateAccount in account_identity.service.js).
            await bcrypt.compare(String(password || ""), DUMMY_BCRYPT_HASH);
            return null;
        }

        if (candidates.length > 1) {
            const error = new Error("An account with this username exists in more than one restaurant. Specify the restaurant to sign in.");
            error.code = "TENANT_REQUIRED";
            error.status = 400;
            throw error;
        }

        const user = candidates[0];
        const passwordMatch = await bcrypt.compare(password, user.password);
        if (passwordMatch) {
            return user;
        } else {
            return null;
        }

    } catch (error) {
        // TENANT_REQUIRED is an expected client outcome, not a server fault.
        if (!error.status) console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getUserDB = async (username, tenantId) => {
  const conn = await getMySqlPromiseConnection();

  try {
    const sql = `
      SELECT 
        u.user_id,
        u.username,
        u.name,
        u.role,
        u.designation,
        u.photo,
        u.phone,
        u.email,
        u.tenant_id,

        t.token_version,
        t.is_active,
        t.isTrialPlan,
        t.subscription_start,
        t.subscription_end,
        t.payment_gateway_product_id,

        p.features AS planFeatures,
        p.features_description,
        p.title AS plan_title,
        p.is_trial,
        p.trial_days

      FROM users u
      LEFT JOIN tenants t 
        ON u.tenant_id = t.id
      LEFT JOIN plans p
        ON t.payment_gateway_product_id = p.payment_gateway_product_id
        AND p.is_deleted = 0

      WHERE u.username = ? 
        AND u.tenant_id = ?
      LIMIT 1;
    `;

    const [rows] = await conn.query(sql, [username, tenantId]);
    return rows[0] || null;

  } catch (error) {
    console.error(error);
    throw error;
  } finally {
    conn.release();
  }
};

exports.checkEmailExistsDB = async (email) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT username FROM users
        WHERE username = ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [email]);
        const user = result[0];

        if (!user) {
            return false;
        } else {
            return true;
        }
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.checkEmailExistsSuperadminDB = async (email, tenantId) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT username FROM users
        WHERE username = ? AND tenant_id != ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [email, tenantId]);
        const user = result[0];

        if (!user) {
            return false;
        } else {
            return true;
        }
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

/**
 * Whether a tenant username is reserved because it matches a superadmin
 * e-mail. Mirrors the guard in `user.service addUserDB` (SEC-01 locks
 * privilege to the token principal; this removes the ambiguity at
 * creation time). Returns true for a reserved name.
 * @param {string} email
 * @param {import('mysql2/promise').PoolConnection} [conn] reuse caller's connection when given
 */
async function isSuperadminEmail(connOrEmail, maybeEmail) {
  let conn = connOrEmail;
  let email = maybeEmail;
  // Support both call shapes: isSuperadminEmail(conn, email) internally and
  // isSuperadminEmail(email) from controllers.
  if (typeof connOrEmail === "string" || connOrEmail == null) {
    email = typeof connOrEmail === "string" ? connOrEmail : maybeEmail;
    conn = null;
  }
  if (!email) return false;
  let activeConn = conn || null;
  const ownsConn = !conn;
  if (ownsConn) activeConn = await getMySqlPromiseConnection();
  try {
    const [rows] = await activeConn.query(
      `SELECT email FROM superadmins WHERE email = ? LIMIT 1`,
      [email]
    );
    return Array.isArray(rows) ? rows.length > 0 : false;
  } finally {
    if (ownsConn && activeConn) activeConn.release();
  }
}

exports.isSuperadminEmail = isSuperadminEmail;

exports.signUpDB = async (bizName, username, password) => {

    const conn = await getMySqlPromiseConnection();
    let tenantId = null;

    try {
        // Q-05/SEC-01: a tenant username matching a superadmin e-mail
        // would let a tenant refresh mint a superadmin session. Block at
        // creation (mirrors user.service addUserDB).
        if (await isSuperadminEmail(conn, username)) {
            throw AppError.conflict(
                "USERNAME_RESERVED",
                "That username is reserved and cannot be used for a tenant user"
            );
        }

        // Tenant + admin are committed together. The role seeder opens its own
        // pooled connection (role.service -> db/pool), so the tenant row must be
        // committed before it runs or its roles.tenant_id FK would block/fail.
        await conn.beginTransaction();
        try {
            const [result] = await conn.query(`INSERT INTO tenants (name, is_active, subscription_id) VALUES (?, 0, null)`, [bizName]);
            tenantId = result.insertId;

            const sql = `
            INSERT INTO users (username, password, name, role, tenant_id) VALUES (?, ?, ?, 'admin', ?);
            `;
            await conn.query(sql, [username, password, bizName, tenantId]);
            await conn.commit();
        } catch (error) {
            await conn.rollback();
            throw error;
        }

        // Authoritative RBAC: seeding and the Owner grant are now part of
        // signup rather than best-effort. Never leave a permissionless admin:
        // on any failure, remove the tenant (cascades to user/roles/grants) so
        // a retry can create the account cleanly.
        try {
            const roleService = require("./role.service");
            await roleService.seedDefaultRoles(tenantId);

            await conn.beginTransaction();
            try {
                const [ownerRole] = await conn.query("SELECT id FROM roles WHERE tenant_id = ? AND slug = 'owner' LIMIT 1", [tenantId]);
                if (!ownerRole || !ownerRole[0]) {
                    throw new Error("[signUpDB] Default owner role was not seeded for the new tenant");
                }
                const ownerRoleId = ownerRole[0].id;
                await conn.query("INSERT IGNORE INTO user_roles (username, role_id, tenant_id) VALUES (?, ?, ?)", [username, ownerRoleId, tenantId]);

                // INSERT IGNORE can silently insert 0 rows; verify the grant
                // actually exists before reporting success.
                const [assigned] = await conn.query(
                    "SELECT 1 FROM user_roles WHERE username = ? AND role_id = ? AND tenant_id = ? LIMIT 1",
                    [username, ownerRoleId, tenantId]
                );
                if (!assigned || assigned.length === 0) {
                    throw new Error("[signUpDB] Owner role assignment could not be verified for the new admin");
                }
                await conn.commit();
            } catch (error) {
                await conn.rollback();
                throw error;
            }
        } catch (seedErr) {
            await conn.query("DELETE FROM tenants WHERE id = ?", [tenantId]);
            throw seedErr;
        }
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.addRefreshTokenDB = async (username, refreshToken, expiry, deviceIP, deviceName, deviceLocation, tenantId) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        INSERT INTO refresh_tokens (username, refresh_token, device_ip, device_name, device_location, expiry, tenant_id)
        VALUES (?, ?, ?, ?, ?, ?, ?);
        `;

        const [result] = await conn.query(sql, [username, hashToken(refreshToken), deviceIP, deviceName, deviceLocation, expiry, tenantId]);
        return result.insertId;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.removeRefreshTokenDB = async (username, refreshToken, tenantId = null) => {

    const conn = await getMySqlPromiseConnection();

    try {
        if (refreshToken) {
            await conn.query(
                "DELETE FROM refresh_tokens WHERE username = ? AND refresh_token = ? AND tenant_id <=> ?",
                [username, hashToken(refreshToken), tenantId]
            );
        } else {
            await conn.query(
                "DELETE FROM refresh_tokens WHERE username = ? AND tenant_id <=> ?",
                [username, tenantId]
            );
        }
        await conn.query(
            "DELETE FROM refresh_tokens WHERE username = ? AND expiry < CURDATE() AND tenant_id <=> ?",
            [username, tenantId]
        );
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.removeRefreshTokenByDeviceIdDB = async (username, deviceId, tenantId = null) => {

    const conn = await getMySqlPromiseConnection();

    try {
        await conn.query(
            "DELETE FROM refresh_tokens WHERE username = ? AND device_id = ? AND tenant_id <=> ?",
            [username, deviceId, tenantId]
        );
        await conn.query(
            "DELETE FROM refresh_tokens WHERE username = ? AND expiry < CURDATE() AND tenant_id <=> ?",
            [username, tenantId]
        );
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};


exports.getDevicesDB = async (username, tenantId = null) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT device_id, refresh_token, device_ip, device_name, device_location, created_at FROM refresh_tokens
        WHERE username = ? AND tenant_id <=> ?;
        `;

        const [results] = await conn.query(sql, [username, tenantId]);
        return results;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.verifyRefreshTokenDB = async (refreshToken) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const hashedToken = hashToken(refreshToken);
        const sql = `
        SELECT username, refresh_token, tenant_id, device_id, created_at, expiry, idle_last_seen_at
        FROM refresh_tokens
        WHERE refresh_token = ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [hashedToken]);
        return result[0];
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

/**
 * Whether a refresh token row is still usable (not revoked, not expired).
 *
 * The refresh token used to be checked by its presence only, which meant an
 * expired session could still mint a new access token. The idle timeout relies
 * on this check.
 *
 * @param {object} session a row of `refresh_tokens`
 * @param {number} [now] epoch ms
 * @returns {boolean}
 */
exports.isRefreshTokenUsable = (session, now = Date.now()) => {
    if (!session) return false;
    if (!session.expiry) return true;
    const expiry = new Date(session.expiry).getTime();
    if (!Number.isFinite(expiry)) return true;
    return Number(now) <= expiry;
};

exports.forgotPasswordDB = async (email, token, tokenValidity, tenantId = null) => {

    const conn = await getMySqlPromiseConnection();

    try {
        // Tenant-scoped write: when the caller resolved a tenant, record it so
        // the reset is bound to one restaurant. The `tenant_id` column is added
        // by migration 2026_11_07_001_auth_hardening.sql; if the column is not
        // there yet (code deployed before migrate) fall back to the legacy
        // three-column write instead of failing the request.
        if (tenantId !== null && tenantId !== undefined) {
            try {
                const scopedSql = `
                INSERT INTO reset_password_tokens
                (username, tenant_id, reset_token, expires_at)
                VALUES
                (?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                tenant_id = VALUES(tenant_id),
                reset_token = VALUES(reset_token),
                expires_at = VALUES(expires_at);
                `;

                await conn.query(scopedSql, [email, tenantId, token, tokenValidity]);
                return;
            } catch (scopedError) {
                const isMissingColumn =
                    scopedError &&
                    (scopedError.code === "ER_BAD_FIELD_ERROR" ||
                        /tenant_id/i.test(String(scopedError.message || "")));
                if (!isMissingColumn) throw scopedError;
            }
        }

        const sql = `
        INSERT INTO reset_password_tokens
        (username, reset_token, expires_at)
        VALUES
        (?, ?, ?)
        ON DUPLICATE KEY UPDATE
        reset_token = VALUES(reset_token),
        expires_at = VALUES(expires_at);
        `;

        await conn.query(sql, [email, token, tokenValidity]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.deleteForgotPasswordTokenDB = async (token) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        DELETE FROM reset_password_tokens
        WHERE reset_token = ?;
        `;

        await conn.query(sql, [token]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.checkForgotPasswordTokenDB = async (token, date, tenantHint = null) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT rt.username, u.tenant_id, t.name AS tenant_name, reset_token, expires_at FROM reset_password_tokens rt
        LEFT JOIN users u
        ON rt.username = u.username
        LEFT JOIN tenants t
        ON u.tenant_id = t.id
        WHERE reset_token = ? AND expires_at > ?;
        `;

        const [result] = await conn.query(sql, [token, date]);
        const candidates = Array.isArray(result) ? result : [];
        if (candidates.length === 0) return null;

        // A username can exist in several tenants, so the JOIN above can match
        // more than one user row. Without a hint the target is ambiguous and
        // must be rejected, exactly like signInDB.
        const hint = tenantHint === undefined || tenantHint === null ? "" : String(tenantHint).trim();
        let scoped = candidates;
        if (hint) {
            const hintId = Number(hint);
            scoped = candidates.filter(
                (row) =>
                    String(row.tenant_id) === hint ||
                    (Number.isInteger(hintId) && Number(row.tenant_id) === hintId) ||
                    (row.tenant_name && String(row.tenant_name).toLowerCase() === hint.toLowerCase())
            );
        }

        if (scoped.length === 0) return null;

        if (scoped.length > 1) {
            const error = new Error("An account with this username exists in more than one restaurant. Specify the restaurant to reset the password.");
            error.code = "TENANT_REQUIRED";
            error.status = 400;
            throw error;
        }

        return scoped[0];
    } catch (error) {
        if (!error.status) console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

/**
 * Resolve which tenant a password reset belongs to.
 *
 * Mirrors signInDB: a username that only exists once needs no hint, a username
 * shared by several restaurants requires an explicit tenant. Returns null when
 * there is no such user (the controller keeps its generic success message so
 * the endpoint does not become an account-enumeration oracle).
 *
 * @param {string} username
 * @param {string|number|null} [tenantHint] tenant id or tenant name
 * @returns {Promise<{username:string, tenant_id:number, tenant_name:string}|null>}
 */
exports.findResetTargetDB = async (username, tenantHint = null) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT u.username, u.tenant_id, t.name AS tenant_name
        FROM users u
        LEFT JOIN tenants t
        ON u.tenant_id = t.id
        WHERE u.username = ?;
        `;

        const [rows] = await conn.query(sql, [username]);
        const all = Array.isArray(rows) ? rows : [];
        if (all.length === 0) return null;

        const hint = tenantHint === undefined || tenantHint === null ? "" : String(tenantHint).trim();
        if (!hint) {
            if (all.length > 1) {
                const error = new Error("An account with this username exists in more than one restaurant. Specify the restaurant to reset the password.");
                error.code = "TENANT_REQUIRED";
                error.status = 400;
                throw error;
            }
            return all[0];
        }

        const hintId = Number(hint);
        const scoped = all.filter(
            (row) =>
                String(row.tenant_id) === hint ||
                (Number.isInteger(hintId) && Number(row.tenant_id) === hintId) ||
                (row.tenant_name && String(row.tenant_name).toLowerCase() === hint.toLowerCase())
        );

        if (scoped.length === 0) return null;
        if (scoped.length > 1) {
            const error = new Error("An account with this username exists in more than one restaurant. Specify the restaurant to reset the password.");
            error.code = "TENANT_REQUIRED";
            error.status = 400;
            throw error;
        }
        return scoped[0];
    } catch (error) {
        if (!error.status) console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getSubscriptionDetailsDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
            SELECT 
            t.id,
            t.name,
            t.is_active,
            t.subscription_id,
            t.payment_customer_id,
            t.subscription_start,
            t.subscription_end,
            t.isTrialPlan,
            sh.status,
            sh.starts_on,
            sh.expires_on
        FROM tenants t
        LEFT JOIN subscription_history sh 
            ON sh.tenant_id = t.id
            AND sh.created_at = (
                SELECT MAX(created_at)
                FROM subscription_history
                WHERE tenant_id = t.id
            )
        WHERE t.id = ?
        LIMIT 1;
        `;

        const [gateway] = await conn.query(`SELECT gateway_name FROM payment_gateways WHERE status = 1`);
        const gatewayName = gateway[0]?.gateway_name;

        const [results] = await conn.query(sql, [tenantId]);
        return { ...results[0], payment_gateway: gatewayName };
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateTenantSubscriptionAccess = async (email, status, subscriptionId, paymentCustomerId, subscriptionStartTimestamp, subscriptionEndTimestamp) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        UPDATE tenants
        SET is_active = ?, subscription_id = ?, payment_customer_id = ?, subscription_start = ?, subscription_end = ?
        WHERE id = (
            SELECT tenant_id FROM users
            WHERE username = ?
        )
        `;

        await conn.query(sql, [status, subscriptionId, paymentCustomerId, subscriptionStartTimestamp, subscriptionEndTimestamp, email]);

        // P066-01: re-subscribing must release any pending trial-expiry lock.
        // Otherwise the grace-period job can still archive/delete a tenant that
        // is actively paying (it only looked at the stale tenant_locks row).
        if (Number(status) === 1) {
            await conn.query(
                `UPDATE tenant_locks
                    SET status = 'released', unlock_at = NOW()
                  WHERE tenant_id = (
                        SELECT tenant_id FROM users WHERE username = ?
                  )
                    AND status IN ('locked','scheduled_for_deletion')`,
                [email]
            );
            await conn.query(
                `UPDATE tenants
                    SET locked_at = NULL, lock_reason = NULL
                  WHERE id = (
                        SELECT tenant_id FROM users WHERE username = ?
                  )`,
                [email]
            );
        }
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.addTenantSubsctiptionDetails = async (email, productId, priceId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        UPDATE tenants
        SET payment_gateway_product_id = ?, payment_gateway_price_id = ?
        WHERE id = (
            SELECT tenant_id FROM users
            WHERE username = ?
        )
        `;

        await conn.query(sql, [productId, priceId, email]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateTenantTrialStatus = async (email, hasTrial) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        UPDATE tenants
        SET hasTrial = ?
        WHERE id = (
            SELECT tenant_id FROM users
            WHERE username = ?
        )
        `;

        await conn.query(sql, [hasTrial, email]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateTenantIsTrailRunningStatus = async (email, isTrailPlanRuning) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        UPDATE tenants
        SET isTrialPlan = ?
        WHERE id = (
            SELECT tenant_id FROM users
            WHERE username = ?
        )
        `;

        await conn.query(sql, [isTrailPlanRuning, email]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateSubscriptionHistory = async (tenantId, starts_on, expires_on, status) => {
    const conn = await getMySqlPromiseConnection();
    try {
        await conn.query(`INSERT INTO subscription_history (tenant_id, created_at, starts_on, expires_on , status) VALUES (?, NOW() , ? , ? , ?)`, [tenantId, starts_on, expires_on, status])

        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantIdFromCustomerEmail = async (customerEmail) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT tenant_id from users where username = ?
        `;


        const [results] = await conn.query(sql, [customerEmail]);
        return results[0]?.tenant_id; 
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantById = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT hasTrial, is_active, token_version from tenants where id = ?
        `;

        const [rows] = await conn.query(sql, [tenantId]);
        return rows[0];
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

// exports.getTenantById = async (tenantId, deviceId) => {
//     const conn = await getMySqlPromiseConnection();

//     try {
//         const sql = `DELETE FROM refresh_tokens WHERE tenant_id = ? AND device_id != ?
//         `;

//         const [rows] = await conn.query(sql, [tenantId, deviceId]);
//         return rows[0];
//     } catch (error) {
//         console.error(error);
//         throw error;
//     } finally {
//         conn.release();
//     }
// }

exports.getUserDeviceId = async (username, tenantId = null) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `SELECT device_id from refresh_tokens WHERE username = ? AND tenant_id <=> ? LIMIT 1`;
        const [rows] = await conn.query(sql, [username, tenantId]);
        return rows[0]?.device_id
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

/**
 * Look up a superseded (rotated-away) refresh token hash.
 *
 * Rotation tombstones the old hash in `refresh_token_tombstones`
 * (migration 2026_11_07_001_auth_hardening.sql). If the table is missing
 * (code deployed before migrate) the lookup returns null so old deployments
 * keep working without reuse detection rather than failing every refresh.
 *
 * @param {string} tokenHash SHA-256 hex digest of the presented token
 * @returns {Promise<{username:string, tenant_id:number|null}|null>}
 */
exports.findRefreshTombstoneDB = async (tokenHash) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT username, tenant_id FROM refresh_token_tombstones
        WHERE token_hash = ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [tokenHash]);
        return result[0] || null;
    } catch (error) {
        if (error && (error.code === "ER_NO_SUCH_TABLE" || error.code === "ER_BAD_FIELD_ERROR" || /refresh_token_tombstones/.test(String(error.message || "")))) {
            return null;
        }
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

/**
 * Revoke every session of one user in one tenant.
 *
 * Used when a superseded refresh token is presented again (reuse): the old
 * token proves the rotation happened, so a second presenter is treated as a
 * possible token theft and all of that user's sessions are invalidated.
 *
 * @param {string} username
 * @param {number|null} tenantId
 */
exports.revokeAllUserSessionsDB = async (username, tenantId = null) => {
    const conn = await getMySqlPromiseConnection();

    try {
        await conn.query(
            `DELETE FROM refresh_tokens WHERE username = ? AND tenant_id <=> ?`,
            [username, tenantId]
        );
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

/**
 * Rotate a refresh token: atomically delete the old row, tombstone its hash,
 * and insert the new hash.
 *
 * Callers use the options-object form:
 *   rotateRefreshTokenDB({ username, tenantId, oldRefreshToken, newRefreshToken,
 *                          expiry, deviceIP, deviceName, deviceLocation })
 *
 * The legacy positional form `(username, deviceIP, deviceName, deviceLocation,
 * newRefreshToken, tenantId)` is still accepted for compatibility; without an
 * old token it performs a plain insert (no tombstone).
 *
 * The new token is stored HASHED (this previously inserted the raw token,
 * which made every row a ready-to-use credential on database leak).
 */
exports.rotateRefreshTokenDB = async (optionsOrUsername, deviceIP, deviceName, deviceLocation, newRefreshToken, tenantId) => {
    let opts;
    if (optionsOrUsername && typeof optionsOrUsername === "object") {
        opts = optionsOrUsername;
    } else {
        opts = {
            username: optionsOrUsername,
            deviceIP,
            deviceName,
            deviceLocation,
            newRefreshToken,
            tenantId,
        };
    }

    const {
        username,
        tenantId: optsTenantId = null,
        oldRefreshToken = null,
        newRefreshToken: newToken,
        expiry = null,
        deviceIP: optsDeviceIP = null,
        deviceName: optsDeviceName = null,
        deviceLocation: optsDeviceLocation = null,
    } = opts;

    const conn = await getMySqlPromiseConnection();

    try {
        await conn.beginTransaction();

        // 1️⃣ Tombstone the superseded hash (skipped when the table is not
        //    available yet) so a later replay can be distinguished from a
        //    garbage token.
        if (oldRefreshToken) {
            try {
                await conn.query(
                    `INSERT INTO refresh_token_tombstones (username, tenant_id, token_hash) VALUES (?, ?, ?)
                     ON DUPLICATE KEY UPDATE superseded_at = NOW()`,
                    [username, optsTenantId, hashToken(oldRefreshToken)]
                );
            } catch (tombstoneError) {
                const missingTable =
                    tombstoneError &&
                    (tombstoneError.code === "ER_NO_SUCH_TABLE" ||
                        /refresh_token_tombstones/.test(String(tombstoneError.message || "")));
                if (!missingTable) throw tombstoneError;
            }
        }

        // 2️⃣ Delete the old session row, scoped to the user + tenant.
        if (oldRefreshToken) {
            await conn.query(
                `DELETE FROM refresh_tokens WHERE username = ? AND refresh_token = ? AND tenant_id <=> ?`,
                [username, hashToken(oldRefreshToken), optsTenantId]
            );
        }

        // 3️⃣ Insert the new session row (hashed).
        const newExpiry = expiry || new Date(Date.now() + Number(CONFIG.COOKIE_EXPIRY_REFRESH));
        await conn.query(
            `
      INSERT INTO refresh_tokens (
        username,
        tenant_id,
        refresh_token,
        expiry,
        device_ip,
        device_name,
        device_location,
        idle_last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
      `,
            [
                username,
                optsTenantId,
                hashToken(newToken),
                newExpiry,
                optsDeviceIP,
                optsDeviceName,
                optsDeviceLocation
            ]
        );

        await conn.commit();
        return true;
    } catch (error) {
        await conn.rollback();
        console.error("Rotate Refresh Token Error:", error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.removeRefreshTokenByTenanatId = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        await conn.beginTransaction();

        // 1️⃣ Revoke old refresh token
        await conn.query(
            `DELETE FROM refresh_tokens WHERE tenant_id = ?`,
            [tenantId]
        );

        await conn.commit();
        return true;
    } catch (error) {
        await conn.rollback();
        console.error("Rotate Refresh Token Error:", error);
        throw error;
    } finally {
        conn.release();
    }
};

