const { getMySqlPromiseConnection } = require("../config/mysql.db")

exports.getTodaysOrdersCountDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        SELECT
            count(*) AS todays_orders
        FROM
            orders
        WHERE
            DATE(\`date\`) = CURDATE() AND tenant_id = ?
        `;
    
        const [result] = await conn.query(sql, [tenantId]);
        return result[0].todays_orders;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getTodaysNewCustomerCountDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            count(*) AS new_customers_count
        FROM
            customers
        WHERE
            DATE(created_at) = CURDATE() AND tenant_id = ?
        `;
    
        const [result] = await conn.query(sql, [tenantId]);
        return result[0].new_customers_count;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getTodaysRepeatCustomerCountDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        SELECT
            COUNT(distinct customer_id) as todays_repeat_customers
        FROM
            orders
        WHERE
            DATE(\`date\`) = CURDATE()
            AND customer_type = 'CUSTOMER' AND tenant_id = ?;
        `;
    
        const [result] = await conn.query(sql, [tenantId]);

        return result[0].todays_repeat_customers;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getTodaysTopSellingItemsDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {

        const sql = `
        SELECT
            mi.*,
            oi_c.orders_count
        FROM
            menu_items mi
            INNER JOIN (
                SELECT
                    item_id,
                    SUM(quantity) AS orders_count
                FROM
                    order_items
                WHERE
                    status <> 'cancelled'
                    AND DATE(\`date\`) = CURDATE()
                    AND tenant_id = ?
                GROUP BY
                    item_id
                LIMIT 50) oi_c ON mi.id = oi_c.item_id
        WHERE tenant_id = ?
        ORDER BY
            oi_c.orders_count DESC;
        `;
    
        const [result] = await conn.query(sql, [tenantId, tenantId]);
        return result;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

// ─── NEW: Advanced Analytics Queries ─────────────────────────────

exports.getTodaysRevenueDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            COALESCE(SUM(total), 0) AS total_revenue,
            COALESCE(SUM(sub_total), 0) AS net_sales,
            COALESCE(SUM(tax_total), 0) AS tax_total,
            COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
            COALESCE(AVG(total), 0) AS average_order_value,
            COUNT(*) AS invoice_count
        FROM invoices
        WHERE DATE(created_at) = CURDATE() AND tenant_id = ?
        `;
        const [result] = await conn.query(sql, [tenantId]);
        return result[0];
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getYesterdaysRevenueDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            COALESCE(SUM(total), 0) AS total_revenue,
            COALESCE(AVG(total), 0) AS average_order_value,
            COUNT(*) AS invoice_count
        FROM invoices
        WHERE DATE(created_at) = DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND tenant_id = ?
        `;
        const [result] = await conn.query(sql, [tenantId]);
        return result[0];
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getYesterdaysOrdersCountDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT COUNT(*) AS orders_count
        FROM orders
        WHERE DATE(\`date\`) = DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND tenant_id = ?
        `;
        const [result] = await conn.query(sql, [tenantId]);
        return result[0].orders_count;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getYesterdaysNewCustomerCountDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT COUNT(*) AS new_customers_count
        FROM customers
        WHERE DATE(created_at) = DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND tenant_id = ?
        `;
        const [result] = await conn.query(sql, [tenantId]);
        return result[0].new_customers_count;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

exports.getRevenueTrendDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            DATE(created_at) AS date,
            COALESCE(SUM(total), 0) AS revenue,
            COUNT(*) AS invoice_count
        FROM invoices
        WHERE tenant_id = ? AND DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
        GROUP BY DATE(created_at)
        ORDER BY date ASC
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

exports.getSalesByHourDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            HOUR(created_at) AS hour,
            COALESCE(SUM(total), 0) AS revenue,
            COUNT(*) AS orders
        FROM invoices
        WHERE tenant_id = ? AND DATE(created_at) = CURDATE()
        GROUP BY HOUR(created_at)
        ORDER BY hour ASC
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

exports.getOrdersByTypeDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            COALESCE(NULLIF(delivery_type, ''), 'Unassigned') AS order_type,
            COUNT(*) AS count
        FROM orders
        WHERE tenant_id = ? AND DATE(\`date\`) = CURDATE()
        GROUP BY COALESCE(NULLIF(delivery_type, ''), 'Unassigned')
        ORDER BY count DESC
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

exports.getPaymentMixDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            COALESCE(pt.title, 'Unassigned') AS payment_type,
            COUNT(i.id) AS count,
            COALESCE(SUM(i.total), 0) AS total
        FROM invoices i
        LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
        WHERE i.tenant_id = ? AND DATE(i.created_at) = CURDATE()
        GROUP BY i.payment_type_id, pt.title
        ORDER BY total DESC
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

exports.getLowStockAlertsDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            id, title, quantity, unit, min_quantity_threshold, status
        FROM inventory_items
        WHERE tenant_id = ?
            AND quantity <= min_quantity_threshold
        ORDER BY
            CASE status WHEN 'out' THEN 1 WHEN 'low' THEN 2 ELSE 3 END,
            quantity ASC
        LIMIT 6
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

exports.getRecentFeedbackDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT
            f.id,
            f.average_rating,
            f.food_quality_rating,
            f.service_rating,
            f.staff_behavior_rating,
            f.ambiance_rating,
            f.recommend_rating,
            f.remarks,
            f.date,
            COALESCE(c.name, f.phone, 'Guest') AS customer_name
        FROM feedbacks f
        LEFT JOIN customers c ON c.phone = f.phone AND c.tenant_id = f.tenant_id
        WHERE f.tenant_id = ?
        ORDER BY f.date DESC
        LIMIT 5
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

exports.getCancelledOrdersCountDB = async (tenantId) => {
    const conn = await getMySqlPromiseConnection();
    try {
        const sql = `
        SELECT COUNT(*) AS cancelled_count
        FROM orders
        WHERE tenant_id = ? AND status = 'cancelled' AND DATE(\`date\`) = CURDATE()
        `;
        const [result] = await conn.query(sql, [tenantId]);
        return result[0].cancelled_count;
    } catch (error) {
        console.error(error);
        throw error;
    } finally {
        conn.release();
    }
};

// ═══════════════════════════════════════════════════════════════════════════
// A8 — Dashboard v2
//
// Every function below is additive: the existing dashboard response fields
// stay untouched and these are simply added next to them.
// ═══════════════════════════════════════════════════════════════════════════

const DASHBOARD_V2_QUERIES = [
    /**
     * Today's revenue against the daily target stored in `tenant_settings`
     * under `revenue_target`. A missing target is reported as `null` rather
     * than zero so the UI can tell "no target" from "target not reached".
     */
    async function getRevenueVsTargetDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [revenueRows] = await conn.query(
                `
        SELECT
            COALESCE(SUM(total), 0) AS revenue,
            COALESCE(SUM(discount_total), 0) AS discounts,
            COALESCE(SUM(sub_total), 0) AS net_sales,
            COUNT(*) AS invoices
        FROM invoices
        WHERE tenant_id = ? AND DATE(created_at) = CURDATE()
        `,
                [tenantId]
            );
            const [targetRows] = await conn.query(
                `
        SELECT setting_value
        FROM tenant_settings
        WHERE tenant_id = ? AND setting_key = 'revenue_target'
        LIMIT 1
        `,
                [tenantId]
            );

            const revenue = Number(revenueRows[0]?.revenue || 0);
            const rawTarget = targetRows[0]?.setting_value;
            const target = rawTarget === null || rawTarget === undefined || rawTarget === ""
                ? null
                : Number(rawTarget);

            return {
                revenue,
                target,
                achievementPercent:
                    target && target > 0 ? Number(((revenue / target) * 100).toFixed(2)) : null,
                discounts: Number(revenueRows[0]?.discounts || 0),
                netSales: Number(revenueRows[0]?.net_sales || 0),
                invoices: Number(revenueRows[0]?.invoices || 0),
            };
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The average order value of the last 14 days. */
    async function getAovTrendDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [result] = await conn.query(
                `
        SELECT
            DATE(created_at) AS date,
            COALESCE(AVG(total), 0) AS average_order_value,
            COALESCE(SUM(total), 0) AS revenue,
            COUNT(*) AS invoices
        FROM invoices
        WHERE tenant_id = ?
            AND DATE(created_at) >= DATE_SUB(CURDATE(), INTERVAL 13 DAY)
        GROUP BY DATE(created_at)
        ORDER BY date ASC
        `,
                [tenantId]
            );
            return result;
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The net revenue after the discounts of the current month. */
    async function getNetRevenueAfterDiscountsDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [result] = await conn.query(
                `
        SELECT
            COALESCE(SUM(sub_total + COALESCE(discount_total, 0)), 0) AS gross_sales,
            COALESCE(SUM(discount_total), 0) AS discounts,
            COALESCE(SUM(sub_total), 0) AS net_revenue,
            COALESCE(SUM(tax_total), 0) AS tax_total,
            COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
            COALESCE(SUM(total), 0) AS gross_collected,
            COUNT(*) AS invoices
        FROM invoices
        WHERE tenant_id = ?
            AND YEAR(created_at) = YEAR(NOW())
            AND MONTH(created_at) = MONTH(NOW())
        `,
                [tenantId]
            );
            return result[0];
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The best selling categories of the current month. */
    async function getTopCategoriesDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [result] = await conn.query(
                `
        SELECT
            COALESCE(c.title, 'Uncategorized') AS category,
            COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
            COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue,
            COUNT(DISTINCT oi.item_id) AS distinct_items
        FROM order_items oi
        LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
        LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
        WHERE oi.tenant_id = ?
            AND oi.status <> 'cancelled'
            AND YEAR(oi.date) = YEAR(NOW())
            AND MONTH(oi.date) = MONTH(NOW())
        GROUP BY c.id, c.title
        ORDER BY revenue DESC
        LIMIT 10
        `,
                [tenantId]
            );
            return result;
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The best selling modifiers / addons. */
    async function getTopModifiersDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [addonRows] = await conn.query(
                `
        SELECT
            COALESCE(mia.title, 'Addon') AS modifier,
            'addon' AS modifier_type,
            COUNT(*) AS occurrences,
            COALESCE(SUM(mia.price), 0) AS revenue
        FROM order_items oi
        INNER JOIN menu_item_addons mia ON mia.tenant_id = oi.tenant_id AND mia.item_id = oi.item_id
        WHERE oi.tenant_id = ?
            AND oi.status <> 'cancelled'
            AND DATE(oi.date) = CURDATE()
        GROUP BY mia.id, mia.title
        ORDER BY revenue DESC
        LIMIT 10
        `,
                [tenantId]
            );
            const [variantRows] = await conn.query(
                `
        SELECT
            COALESCE(miv.title, 'Variant') AS modifier,
            'variant' AS modifier_type,
            COUNT(*) AS occurrences,
            COALESCE(SUM(miv.price), 0) AS revenue
        FROM order_items oi
        INNER JOIN menu_item_variants miv ON miv.tenant_id = oi.tenant_id AND miv.item_id = oi.item_id
        WHERE oi.tenant_id = ?
            AND oi.status <> 'cancelled'
            AND DATE(oi.date) = CURDATE()
        GROUP BY miv.id, miv.title
        ORDER BY revenue DESC
        LIMIT 10
        `,
                [tenantId]
            );
            return [...addonRows, ...variantRows].sort(
                (a, b) => Number(b.revenue || 0) - Number(a.revenue || 0)
            );
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** Orders per weekday and hour — the heatmap of the last 30 days. */
    async function getHourlyHeatmapDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [result] = await conn.query(
                `
        SELECT
            DAYOFWEEK(i.created_at) AS weekday,
            DAYNAME(i.created_at) AS weekday_name,
            HOUR(i.created_at) AS hour,
            COUNT(*) AS orders,
            COALESCE(SUM(i.total), 0) AS revenue
        FROM invoices i
        WHERE tenant_id = ?
            AND DATE(i.created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
        GROUP BY DAYOFWEEK(i.created_at), DAYNAME(i.created_at), HOUR(i.created_at)
        ORDER BY weekday, hour
        `,
                [tenantId]
            );
            return result;
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The money that is still owed to the restaurant or by the restaurant. */
    async function getOutstandingAmountsDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [unpaidRows] = await conn.query(
                `
        SELECT
            COUNT(*) AS invoices,
            COALESCE(SUM(total - COALESCE(paid_amount, 0)), 0) AS amount
        FROM invoices
        WHERE tenant_id = ?
            AND status IN ('open', 'partially_paid')
        `,
                [tenantId]
            );
            const [refundRows] = await conn.query(
                `
        SELECT
            COUNT(*) AS refunds,
            COALESCE(SUM(amount), 0) AS amount
        FROM payment_refunds
        WHERE tenant_id = ? AND status IN ('requested', 'approved', 'processing')
        `,
                [tenantId]
            );
            const [giftCardRows] = await conn.query(
                `
        SELECT
            COUNT(*) AS cards,
            COALESCE(SUM(balance), 0) AS amount
        FROM gift_cards
        WHERE tenant_id = ? AND status = 'active' AND balance > 0
        `,
                [tenantId]
            );
            const [cashSessionRows] = await conn.query(
                `
        SELECT
            COUNT(*) AS sessions,
            COALESCE(SUM(COALESCE(expected_amount, 0) - COALESCE(actual_amount, 0)), 0) AS amount
        FROM cash_sessions
        WHERE tenant_id = ? AND status = 'open'
        `,
                [tenantId]
            );

            return {
                unpaidInvoices: {
                    count: Number(unpaidRows[0]?.invoices || 0),
                    amount: Number(unpaidRows[0]?.amount || 0),
                },
                pendingRefunds: {
                    count: Number(refundRows[0]?.refunds || 0),
                    amount: Number(refundRows[0]?.amount || 0),
                },
                giftCardLiability: {
                    count: Number(giftCardRows[0]?.cards || 0),
                    amount: Number(giftCardRows[0]?.amount || 0),
                },
                openCashSessions: {
                    count: Number(cashSessionRows[0]?.sessions || 0),
                    variance: Number(cashSessionRows[0]?.amount || 0),
                },
            };
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The stock batches that expire soon. */
    async function getExpiringBatchesDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [result] = await conn.query(
                `
        SELECT
            sb.id,
            sb.batch_code,
            sb.quantity_remaining,
            sb.unit_cost,
            sb.expires_at,
            sb.status,
            ii.title AS item,
            ii.unit
        FROM stock_batches sb
        INNER JOIN inventory_items ii ON ii.id = sb.inventory_item_id AND ii.tenant_id = sb.tenant_id
        WHERE sb.tenant_id = ?
            AND sb.expires_at IS NOT NULL
            AND sb.expires_at <= DATE_ADD(NOW(), INTERVAL 30 DAY)
            AND sb.quantity_remaining > 0
            AND sb.status = 'active'
        ORDER BY sb.expires_at ASC
        LIMIT 20
        `,
                [tenantId]
            );
            return result;
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The approvals waiting for an administrator. */
    async function getPendingApprovalsDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [discounts] = await conn.query(
                `
        SELECT COUNT(*) AS count FROM discount_approvals WHERE tenant_id = ? AND status = 'pending'
        `,
                [tenantId]
            );
            const [refunds] = await conn.query(
                `
        SELECT COUNT(*) AS count FROM payment_refunds WHERE tenant_id = ? AND status = 'requested'
        `,
                [tenantId]
            );
            const [leave] = await conn.query(
                `
        SELECT COUNT(*) AS count FROM leave_requests WHERE tenant_id = ? AND status = 'pending'
        `,
                [tenantId]
            );
            const [purchaseOrders] = await conn.query(
                `
        SELECT COUNT(*) AS count FROM purchase_orders WHERE tenant_id = ? AND status = 'pending_approval'
        `,
                [tenantId]
            );

            return {
                discountApprovals: Number(discounts[0]?.count || 0),
                refundApprovals: Number(refunds[0]?.count || 0),
                leaveApprovals: Number(leave[0]?.count || 0),
                purchaseOrderApprovals: Number(purchaseOrders[0]?.count || 0),
                total:
                    Number(discounts[0]?.count || 0) +
                    Number(refunds[0]?.count || 0) +
                    Number(leave[0]?.count || 0) +
                    Number(purchaseOrders[0]?.count || 0),
            };
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The business day of today. */
    async function getBusinessDayStatusDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [result] = await conn.query(
                `
        SELECT
            bd.id,
            bd.outlet_id,
            bd.business_date,
            bd.opened_at,
            bd.closed_at,
            bd.opened_by,
            bd.closed_by,
            bd.status
        FROM business_days bd
        WHERE bd.tenant_id = ?
            AND bd.business_date = CURDATE()
        ORDER BY bd.id DESC
        LIMIT 1
        `,
                [tenantId]
            );
            return result[0] || null;
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },

    /** The consolidated view of every outlet. */
    async function getOutletConsolidationDB(tenantId) {
        const conn = await getMySqlPromiseConnection();
        try {
            const [outlets] = await conn.query(
                `
        SELECT id, name, code, currency, is_active
        FROM outlets
        WHERE tenant_id = ?
        ORDER BY is_default DESC, id ASC
        `,
                [tenantId]
            );
            const [todayRows] = await conn.query(
                `
        SELECT
            COALESCE(i.outlet_id, 0) AS outlet_id,
            COUNT(*) AS invoices,
            COALESCE(SUM(i.total), 0) AS revenue
        FROM invoices i
        WHERE i.tenant_id = ? AND DATE(i.created_at) = CURDATE()
        GROUP BY i.outlet_id
        `,
                [tenantId]
            );
            const [monthRows] = await conn.query(
                `
        SELECT
            COALESCE(i.outlet_id, 0) AS outlet_id,
            COUNT(*) AS invoices,
            COALESCE(SUM(i.total), 0) AS revenue
        FROM invoices i
        WHERE i.tenant_id = ?
            AND YEAR(i.created_at) = YEAR(NOW())
            AND MONTH(i.created_at) = MONTH(NOW())
        GROUP BY i.outlet_id
        `,
                [tenantId]
            );
            const [orderRows] = await conn.query(
                `
        SELECT
            COALESCE(o.outlet_id, 0) AS outlet_id,
            COUNT(*) AS orders
        FROM orders o
        WHERE o.tenant_id = ? AND DATE(o.date) = CURDATE()
        GROUP BY o.outlet_id
        `,
                [tenantId]
            );

            const todayByOutlet = new Map(todayRows.map((row) => [Number(row.outlet_id), row]));
            const monthByOutlet = new Map(monthRows.map((row) => [Number(row.outlet_id), row]));
            const ordersByOutlet = new Map(orderRows.map((row) => [Number(row.outlet_id), row]));

            const rows = outlets.map((outlet) => {
                const today = todayByOutlet.get(Number(outlet.id));
                const month = monthByOutlet.get(Number(outlet.id));
                const orders = ordersByOutlet.get(Number(outlet.id));
                return {
                    outletId: outlet.id,
                    name: outlet.name,
                    code: outlet.code,
                    currency: outlet.currency,
                    isActive: Number(outlet.is_active) === 1,
                    todayInvoices: Number(today?.invoices || 0),
                    todayRevenue: Number(today?.revenue || 0),
                    todayOrders: Number(orders?.orders || 0),
                    monthInvoices: Number(month?.invoices || 0),
                    monthRevenue: Number(month?.revenue || 0),
                };
            });

            const unassigned = {
                outletId: 0,
                name: "Unassigned outlet",
                code: null,
                currency: null,
                isActive: true,
                todayInvoices: Number(todayByOutlet.get(0)?.invoices || 0),
                todayRevenue: Number(todayByOutlet.get(0)?.revenue || 0),
                todayOrders: Number(ordersByOutlet.get(0)?.orders || 0),
                monthInvoices: Number(monthByOutlet.get(0)?.invoices || 0),
                monthRevenue: Number(monthByOutlet.get(0)?.revenue || 0),
            };
            if (unassigned.todayInvoices || unassigned.monthInvoices) rows.push(unassigned);

            return {
                outlets: rows,
                totals: {
                    outlets: rows.length,
                    todayRevenue: rows.reduce((sum, row) => sum + row.todayRevenue, 0),
                    todayOrders: rows.reduce((sum, row) => sum + row.todayOrders, 0),
                    monthRevenue: rows.reduce((sum, row) => sum + row.monthRevenue, 0),
                },
            };
        } catch (error) {
            console.error(error);
            throw error;
        } finally {
            conn.release();
        }
    },
];

DASHBOARD_V2_QUERIES.forEach((fn) => {
    exports[fn.name] = fn;
});

/**
 * Everything the dashboard v2 adds, in one call.
 * A failing sub-query degrades to `null` instead of breaking the whole page.
 * @param {number} tenantId
 */
exports.getDashboardV2DB = async (tenantId) => {
    const keys = DASHBOARD_V2_QUERIES.map((fn) => fn.name);
    const results = await Promise.all(
        DASHBOARD_V2_QUERIES.map((fn) =>
            fn(tenantId).catch((error) => {
                console.error(`[dashboard] ${fn.name} failed:`, error.message);
                return null;
            })
        )
    );

    const payload = {};
    keys.forEach((key, index) => {
      // `getRevenueVsTargetDB` -> `revenueVsTarget`
      payload[key.replace(/^get/, "").replace(/DB$/, "")] = results[index];
    });
    return payload;
};
