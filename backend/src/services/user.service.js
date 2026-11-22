const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { AppError } = require("../utils/errors");

// RBAC-18: there must be ONE canonical identity loader. `auth.middleware`
// historically called this local copy while `user.controller` called
// auth.service.getUserDB, giving two divergent views of the same principal
// (different columns, different `plan_features`/`planFeatures` spellings and
// different soft-deleted-plan filtering). Delegate to the canonical loader
// used at login/refresh so every caller sees the same authoritative row.
// Required lazily to avoid any load-order coupling between the two services.
exports.getUserDB = async (username, tenantId) => {
    const { getUserDB: getCanonicalUserDB } = require("./auth.service");
    const user = await getCanonicalUserDB(username, tenantId);
    if (!user) return user;

    // Backward-compatible alias: auth.middleware.authorize() reads
    // `plan_features`, while the canonical loader exposes the same plan data
    // as `planFeatures`. Keep both so no consumer depends on the spelling.
    if (user.plan_features === undefined) {
        user.plan_features = user.planFeatures;
    }
    return user;
};

exports.getAllUsersDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        SELECT 
            u.username, u.name, u.role, u.photo, u.designation, u.phone, u.email,
            r.id AS role_id, r.name AS role_name, r.slug AS role_slug
        FROM users u
        LEFT JOIN user_roles ur ON ur.username = u.username AND ur.tenant_id = u.tenant_id
        LEFT JOIN roles r ON r.id = ur.role_id AND r.tenant_id = u.tenant_id
        WHERE u.tenant_id = ?
        ORDER BY u.role, u.name;
        `;

        const [result] = await conn.query(sql, [tenantId]);
        return result;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.doUserExistDB = async (username, tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        SELECT username FROM users
        WHERE username = ? AND tenant_id = ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [username, tenantId]);
        return result.length == 1;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.addUserDB = async (tenantId, username, encryptedPassword, name, role, photo, designation, phone, email, scope) => {
    const conn = await getMySqlPromiseConnection();
    try {

        /* Q-05 (operator decision 2026-11-06): a tenant username matching a
           superadmin email is never allowed. SEC-01 already fixes
           privilege by token principal; this removes the ambiguity at
           creation time too. */
        const [superadmins] = await conn.query(
            `SELECT email FROM superadmins WHERE email = ? LIMIT 1`,
            [username]
        );
        if (superadmins.length) {
            throw AppError.conflict(
                "USERNAME_RESERVED",
                "That username is reserved and cannot be used for a tenant user"
            );
        }

        const sql = `
        INSERT INTO users
        (username, password, name, role, photo, designation, phone, email, tenant_id)
        VALUES
        (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;

        await conn.query(sql, [username, encryptedPassword, name, role, photo, designation, phone, email, tenantId]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.deleteUserDB = async (username, tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        await conn.query("DELETE FROM user_permissions WHERE username = ? AND tenant_id = ?", [username, tenantId]);
        await conn.query("DELETE FROM user_roles WHERE username = ? AND tenant_id = ?", [username, tenantId]);
        await conn.query("DELETE FROM refresh_tokens WHERE username = ? AND tenant_id = ?", [username, tenantId]);
        await conn.query("DELETE FROM users WHERE username = ? AND tenant_id = ?", [username, tenantId]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.deleteUserRefreshTokensDB = async (username, tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        DELETE FROM refresh_tokens WHERE username = ? AND tenant_id = ?;
        `;

        await conn.query(sql, [username, tenantId]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateUserDB = async (username, name, photo, designation, phone, email, scope, tenantId) => {
    // Note: scope parameter preserved for call-site backwards compatibility, but not written to DB
    const actualTenantId = tenantId !== undefined ? tenantId : scope;
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        UPDATE users
        SET
        name = ?, photo = ?, designation = ?, phone = ?, email = ?
        WHERE username = ? AND tenant_id = ?;
        `;

        await conn.query(sql, [name, photo, designation, phone, email, username, actualTenantId]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateUserPasswordDB = async (username, password, tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        UPDATE users
        SET
        password = ?
        WHERE username = ? AND tenant_id = ?;
        `;

        await conn.query(sql, [password, username, tenantId]);
        return;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};