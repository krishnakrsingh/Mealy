const bcrypt = require("bcryptjs");
const { getMySqlPromiseConnection } = require("../config/mysql.db")
const { encrypt, decrypt } = require("../utils/encryption");
const { doUserExistDB } = require('../services/user.service');
const { CONFIG } = require("../config");

const {
    ACTIVE_SUBSCRIPTION_STATUSES,
    toMonthlyAmount,
    isRevenueGenerating,
    computeMrr,
    buildSubscriptionRows,
    getFilterConditionForTenants,
    getFilterCondition,
} = require("./superadmin/pure");

exports.signInDB = async (username, password) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
        email, password, name
        FROM superadmins
        WHERE email = ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [username]);
        const user = result[0];

        if (!user) {
            return null;
        }

        const passwordMatch = await bcrypt.compare(password, user.password);
        if (passwordMatch) {
            return user;
        } else {
            return null;
        }

    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};
exports.getAdminUserDB = async (username) => {

    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
        email, password, name
        FROM superadmins
        WHERE email = ?
        LIMIT 1;
        `;

        const [result] = await conn.query(sql, [username]);
        const user = result[0];
        return user;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};


exports.getOrdersProcessedTodayDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            COUNT(*) AS todays_orders
        FROM
            orders
        WHERE
            DATE(\`date\`) = CURDATE()
        `;

        const [result] = await conn.query(sql, []);

        return result[0]?.todays_orders || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getSalesVolumeTodayDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            IFNULL(SUM(i.total * er.rate_to_usd),0) AS sales_volume_today
        FROM
            invoices i
            LEFT JOIN store_details sd ON i.tenant_id = sd.tenant_id
            LEFT JOIN exchange_rates er ON sd.currency = er.currency_code
        WHERE
            date(i.created_at) = CURDATE()
        `;

        const [result] = await conn.query(sql, []);

        return result[0]?.sales_volume_today || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

/**
 * Pure subscription / date-range helpers live in ./superadmin/pure
 * (Facade split, no logic change). Re-exported at the bottom of this file.
 */

/**
 * Read every subscription of the platform and turn it into the shape
 * `computeMrr` expects.
 *
 * The data comes from `subscription_history` (the current period of every
 * tenant), `plans` (the plan of the tenant) and `plan_prices` (the price of
 * that plan).
 */
exports.getSubscriptionRowsDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const [tenants] = await conn.query(
            `SELECT t.id AS tenant_id, t.name AS tenant_name, t.is_active,
                    t.payment_gateway_product_id, t.payment_gateway_price_id,
                    t.primary_currency, t.subscription_end,
                    p.id AS plan_id, p.title AS plan_title
               FROM tenants t
               LEFT JOIN plans p
                 ON p.payment_gateway_product_id = t.payment_gateway_product_id
                AND p.is_deleted = 0
              ORDER BY t.id`
        );

        const [history] = await conn.query(
            `SELECT sh.tenant_id, sh.starts_on, sh.expires_on, sh.status, sh.created_at
               FROM subscription_history sh
               INNER JOIN (
                   SELECT tenant_id, MAX(id) AS max_id
                     FROM subscription_history
                    GROUP BY tenant_id
               ) latest ON latest.max_id = sh.id`
        );

        const [prices] = await conn.query(
            `SELECT id, plan_id, country, currency, frequency, amount, payment_gateway_price_id, is_active, is_default
               FROM plan_prices`
        );

        const [rates] = await conn.query(
            `SELECT currency_code, rate_to_usd FROM exchange_rates`
        ).catch(() => [[]]);

        return buildSubscriptionRows({ tenants, history, prices, rates });
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

/**
 * The REAL MRR of the platform (computed from subscription_history + plan_prices
 * + plans), not a tenant count.
 */
exports.getMRRValueDB = async () => {
    const rows = await exports.getSubscriptionRowsDB();
    return computeMrr(rows).mrr;
};

/**
 * The REAL ARR of the platform.
 */
exports.getARRValueDB = async () => {
    const rows = await exports.getSubscriptionRowsDB();
    return computeMrr(rows).arr;
};

/**
 * The full revenue picture of the platform.
 */
exports.getRevenueMetricsDB = async (options = {}) => {
    const rows = await exports.getSubscriptionRowsDB();
    const metrics = computeMrr(rows, options);
    return { ...metrics, subscriptions: rows, generatedAt: new Date().toISOString() };
};

/**
 * The lifecycle of a tenant: the plan, the subscription history, the lock
 * state, the agent and the storage usage.
 */
exports.getTenantLifecycleDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const [tenants] = await conn.query(
            `SELECT t.id, t.name, t.is_active, t.isTrialPlan, t.hasTrial, t.subscription_id,
                    t.subscription_start, t.subscription_end, t.trial_ends_at, t.primary_currency,
                    t.payment_gateway_product_id, t.payment_gateway_price_id, t.lock_reason, t.locked_at,
                    t.created_at, t.account_id,
                    p.title AS plan_title, p.is_trial AS plan_is_trial
               FROM tenants t
               LEFT JOIN plans p
                 ON p.payment_gateway_product_id = t.payment_gateway_product_id
                AND p.is_deleted = 0
              WHERE t.id = ?
              LIMIT 1`,
            [tenantId]
        );
        if (!tenants || !tenants.length) return null;
        const tenant = tenants[0];

        const [history] = await conn.query(
            `SELECT id, created_at, starts_on, expires_on, status
               FROM subscription_history
              WHERE tenant_id = ?
              ORDER BY id DESC`,
            [tenantId]
        );

        const [locks] = await conn.query(
            `SELECT id, status, reason, locked_at, unlock_at, delete_scheduled_at, deleted_at, notified_at
               FROM tenant_locks WHERE tenant_id = ? ORDER BY id DESC`,
            [tenantId]
        );

        const [agent] = await conn.query(
            `SELECT a.id, a.name, a.email, at.assigned_at
               FROM agent_tenants at JOIN agents a ON a.id = at.agent_id
              WHERE at.tenant_id = ? AND at.unassigned_at IS NULL LIMIT 1`,
            [tenantId]
        );

        const [users] = await conn.query(
            `SELECT username, name, role, email, created_at FROM users WHERE tenant_id = ? ORDER BY username`,
            [tenantId]
        );

        return {
            tenant,
            subscriptionHistory: history,
            locks,
            agent: agent && agent.length ? agent[0] : null,
            users,
        };
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.computeMrr = computeMrr;
exports.toMonthlyAmount = toMonthlyAmount;
exports.isRevenueGenerating = isRevenueGenerating;
exports.ACTIVE_SUBSCRIPTION_STATUSES = ACTIVE_SUBSCRIPTION_STATUSES;

exports.getActiveTenantsDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            count(*) AS active_tenants
        FROM
            tenants
        WHERE
            is_active = 1
        `;

        const [result] = await conn.query(sql, []);
        return result[0]?.active_tenants || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}


exports.getInActiveTenantsDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            count(*) AS inactive_tenants
        FROM
            tenants
        WHERE
            is_active = 0
        `;

        const [result] = await conn.query(sql, []);

        return result[0]?.inactive_tenants || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}
exports.getAllTenantsDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            count(*) AS all_tenants
        FROM
            tenants
        `;

        const [result] = await conn.query(sql, []);

        return result[0]?.all_tenants || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantSubscriptionHistoryDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            id, tenant_id, created_at, starts_on, expires_on, status
        FROM
            subscription_history
        WHERE
            tenant_id = ?
        ORDER BY created_at DESC;
        `;

        const [result] = await conn.query(sql, [tenantId]);

        return result;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantTotalUsersDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            count(*) as total_users
        FROM
            users
        WHERE
            tenant_id = ?
        `;

        const [result] = await conn.query(sql, [tenantId]);

        return result[0]?.total_users || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantDetailsDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            id, name, is_active, created_at, subscription_id, payment_customer_id,
            subscription_start, subscription_end
        FROM
            tenants
        WHERE
            id = ?
        LIMIT 1
        `;

        const [result] = await conn.query(sql, [tenantId]);

        return result[0];
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantStoreDetailsDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            tenant_id, store_name, address, phone, email, currency, is_qr_menu_enabled, unique_qr_code
        FROM
            store_details
        WHERE
            tenant_id = ?
        LIMIT 1
        `;

        const [result] = await conn.query(sql, [tenantId]);

        return result[0];
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantsDB = async (page, perPage, search, status, type, from, to) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const currentPage = Math.max(parseInt(page) || 1, 1);
        const limit = Math.min(Math.max(parseInt(perPage) || 5, 1), 200);
        const offset = Math.max((currentPage - 1) * limit, 0);
        let queryParams = [];

        let query = `
            SELECT t.*, u.username AS email
            FROM tenants t
            LEFT JOIN users u ON t.id = u.tenant_id and u.role = 'admin'
            WHERE 1=1
        `;

        if (status == 'active') {
            query += " AND t.is_active = 1";
        } else if (status == 'inactive') {
            query += " AND t.is_active = 0";
        }

        if (search) {
            const searchParam = `%${search}%`;
            query += " AND (t.name LIKE ? OR u.username LIKE ?)";
            queryParams.push(searchParam, searchParam);
        }

        const { filter, params } = getFilterConditionForTenants('created_at', type, from, to)

        if (filter) {
            query += ` AND ${filter}`;
            queryParams.push(...params);
        }

        query += ` ORDER BY t.id DESC LIMIT ${limit} OFFSET ${offset}`;

        const [tenants] = await conn.execute(query, queryParams);

        const response = {
            tenants,
            currentPage,
            perPage: limit,
            // totalPages: Math.ceil((tenants.length) / limit),
            // totalTenants : tenants.length
        };

        return response;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.addTenantDB = async ({ name, email, password, isAdmin, isActive }) => {
    const conn = await getMySqlPromiseConnection();
    try {
        await conn.beginTransaction();

        const [tenantResult] = await conn.query(
            `INSERT INTO tenants (name, is_active) VALUES (?, ?)`,
            [name, isActive ? 1 : 0]
        );

        const tenantId = tenantResult.insertId;

        const userExist = await doUserExistDB(email);
        if (userExist) {
            throw ("User already exist! Try Different Email!");
        }

        const encryptedPassword = await bcrypt.hash(password, CONFIG.PASSWORD_SALT);

        const role = isAdmin ? 'admin' : 'user';

        const [userResult] = await conn.query(
            `INSERT INTO users (username, password, name, role , tenant_id) VALUES (?, ?, ?, ? , ?)`,
            [email, encryptedPassword, name, role, tenantId]
        );

        await conn.commit();

        return { tenantId, name, isActive, role };
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
};

exports.getTenantCntByIdDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            COUNT(*) as count
        FROM
            tenants
        WHERE
            id = ?
        `;

        const [result] = await conn.query(sql, [tenantId]);

        return result[0].count || null;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantDetailsByIdDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            t.is_active, u.username
        FROM
            tenants t JOIN users u
        ON
            t.id = u.tenant_id
        WHERE
            t.id = ?
        `;

        const [result] = await conn.query(sql, [tenantId]);

        return result[0] || null;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.updateTenantDB = async (tenantId, name, email, isActive, existingEmail) => {
    const conn = await getMySqlPromiseConnection();
    try {
        await conn.beginTransaction();

        const updateTenantSQL = `
        UPDATE tenants
        SET is_active = ?, name = ?
        WHERE id = ?;
        `;

        await conn.query(updateTenantSQL, [isActive, name, tenantId]);

        const [currentUser] = await conn.query('SELECT name, username FROM users WHERE tenant_id = ? and username = ?', [tenantId, existingEmail]);

        if (currentUser.length === 0) {
            throw new Error('User not found');
        }

        if (currentUser[0].name !== name) {
            const updateNameSql = `
                UPDATE users
                SET name = ?
                WHERE tenant_id = ? AND username = ?;
            `;

            await conn.query(updateNameSql, [name, tenantId, existingEmail]);
        }

        if (currentUser[0].username !== email) {
            const updateUsernameSql = `
                UPDATE users
                SET username = ?
                WHERE tenant_id = ? AND username = ?;
            `;

            await conn.query(updateUsernameSql, [email, tenantId, existingEmail]);
        }
        await conn.commit();
        return;
    } catch (error) {
        conn.rollback();
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.logoutAllUsersOfTenantDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        await conn.query('DELETE FROM refresh_tokens where tenant_id = ?', [tenantId]);
    } catch (error) {
        console.error('Error logging out all users:', error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.deleteTenantDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        await conn.query('DELETE FROM tenants where id = ?', [tenantId]);
    } catch (error) {
        console.error('Error deleting tenant : ', error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getRestaurantsTotalCustomersDB = async () => {
    const conn = await getMySqlPromiseConnection();

    try {
        const sql = `
        SELECT
            count(*) AS total_customers
        FROM
            customers
        `;

        const [result] = await conn.query(sql, []);

        return result[0]?.total_customers || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getTenantsDataByStatusDB = async (is_active) => {
    const conn = await getMySqlPromiseConnection();

    try {
        let sql = `
            SELECT t.*, u.username AS email
            FROM tenants t
            LEFT JOIN users u ON t.id = u.tenant_id AND u.role = 'admin'
        `;

        const params = [];

        if (is_active != null) {
            sql += ' WHERE t.is_active = ?';
            params.push(is_active);
        }

        const [result] = await conn.query(sql, params);

        return result;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getSuperAdminTopSellingItemsDB = async (type, from, to) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const { filter, params } = getFilterCondition('date', type, from, to);

        const sql = `
        SELECT
            trending_items.tenant_id,
            t.name as tenant_name,
            trending_items.item_id,
            mi.title,
            qty
        FROM (
            SELECT
                tenant_id,
                item_id,
                count(*) AS qty
            FROM
                order_items
            WHERE ${filter}
            GROUP BY
                item_id,
                tenant_id
            ORDER BY
                count(*)
                DESC
        ) AS trending_items
        INNER JOIN menu_items mi ON trending_items.item_id = mi.id
        INNER JOIN tenants t ON trending_items.tenant_id = t.id
        ORDER BY qty DESC
        LIMIT 50
        `;

        const [result] = await conn.query(sql, params);

        return result;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getSuperAdminSalesVolumeDB = async (type, from, to) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const { filter, params } = getFilterCondition('i.created_at', type, from, to);

        const sql = `
        SELECT
            IFNULL(SUM(i.total * er.rate_to_usd),0) AS sales_volume_today
        FROM
            invoices i
            LEFT JOIN store_details sd ON i.tenant_id = sd.tenant_id
            LEFT JOIN exchange_rates er ON sd.currency = er.currency_code
        WHERE
            ${filter}
        `;

        const [result] = await conn.query(sql, params);

        return result[0]?.sales_volume_today || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
}

exports.getSuperAdminOrdersProcessedDB = async (type, from, to) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const { filter, params } = getFilterCondition('date', type, from, to);

        const sql = `
        SELECT
            COUNT(*) AS orders
        FROM
            orders
        WHERE
            ${filter}
        `;

        const [result] = await conn.query(sql, params);

        return result[0]?.orders || 0;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.upsertGatewayDB = async (gatewayName, credentials) => {
    const conn = await getMySqlPromiseConnection();

    try {
        // const encrypted = encrypt(JSON.stringify(credentials));

        const sql = `
        INSERT INTO payment_gateways (gateway_name, credentials)
        VALUES (?, ?)
        ON DUPLICATE KEY UPDATE
          credentials = VALUES(credentials)
      `;

        await conn.query(sql, [
            gatewayName,
            JSON.stringify(credentials),
        ]);

        return true;
    } catch (err) {
        console.error("Upsert gateway error:", err);
        throw err;
    } finally {
        conn.release();
    }
};

exports.getGatewayDB = async (paymentGatewayName) => {
    const conn = await getMySqlPromiseConnection();

    try {
        const [rows] = await conn.query(
            "SELECT * FROM payment_gateways WHERE gateway_name = ? AND status = 1",
            [paymentGatewayName]
        );

        if (!rows.length) return null;

        return {
            id: rows[0].id,
            gateway_name: rows[0].gateway_name,
            status: rows[0].status,
            credentials: JSON.parse((rows[0].credentials)),
            created_at: rows[0].created_at,
        };
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.updateGatewayStatusDB = async (paymentGatewayName, status) => {
    const conn = await getMySqlPromiseConnection();

    try {
        await conn.beginTransaction();

        await conn.query(`UPDATE payment_gateways SET status = 0`);

        await conn.query(
            `
        INSERT INTO payment_gateways (gateway_name, status)
        VALUES (?, ?)
        ON DUPLICATE KEY UPDATE status = VALUES(status)
        `,
            [paymentGatewayName, status ? 1 : 0]
        );

        await conn.commit();
        return true;
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
};

exports.activatePaymentGatewayDB = async () => {
    const conn = await getMySqlPromiseConnection();
    try {
        const [rows] = await conn.query('SELECT id, gateway_name, status, credentials, created_at FROM payment_gateways WHERE status = 1');

        if (rows.length === 0) {
            return [];
        }

        return {
            id: rows[0]?.id,
            gateway_name: rows[0]?.gateway_name,
            status: rows[0]?.status,
            credentials: rows[0]?.credentials ? JSON.parse(rows[0]?.credentials) : null,
            created_at: rows[0]?.created_at,
        };
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getAllPaymentGatewaysDB = async () => {
    const conn = await getMySqlPromiseConnection();
    try {
        const [rows] = await conn.query('SELECT * FROM payment_gateways');
        return rows.map(row => ({
            id: row.id,
            gateway_name: row.gateway_name,
            status: row.status,
            credentials: row.credentials ? JSON.parse(row.credentials) : null,
            created_at: row.created_at,
        }));
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};
