"use strict";

/**
 * AI tools: customers, inventory, and workforce read-only queries.
 * Extracted from ai_tools.service.js (DEBT-01).
 */

const money = require("../../utils/money");
const {
  dateFragments,
  normaliseArgs,
  rangeProperties,
  run,
  runOne,
  num,
} = require("./pure");

module.exports = [
  /* ------------------------------------------------------------ customers -- */
  {
    name: "customer_lookup",
    description: "Find a customer by phone number or name.",
    parameters: {
      type: "object",
      properties: {
        phone: { type: "string", description: "The phone number of the customer." },
        name: { type: "string", description: "The name of the customer." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const phone = String((args && args.phone) || "").trim();
      const name = String((args && args.name) || "").trim();
      if (!phone && !name) return { rows: [] };

      const where = ["c.tenant_id = ?"];
      const params = [ctx.tenantId];
      if (phone) {
        where.push("c.phone = ?");
        params.push(phone);
      }
      if (name) {
        where.push("LOWER(c.name) LIKE ?");
        params.push(`%${name.toLowerCase()}%`);
      }

      const rows = await run(
        ctx,
        `SELECT c.phone, c.name, c.email, c.is_member, c.created_at,
                COALESCE(spent.total_spend, 0) AS total_spend,
                COALESCE(spent.visits, 0) AS visits
           FROM customers c
           LEFT JOIN (
             SELECT o.customer_id,
                    SUM(i.total) AS total_spend,
                    COUNT(*) AS visits
               FROM orders o
               JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
              WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER'
              GROUP BY o.customer_id
           ) spent ON spent.customer_id = c.phone
          WHERE ${where.join(" AND ")}
          LIMIT 25`,
        [ctx.tenantId, ...params]
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          phone: row.phone,
          name: row.name,
          email: row.email,
          is_member: num(row.is_member),
          created_at: row.created_at,
          total_spend: num(row.total_spend),
          visits: num(row.visits),
        })),
      };
    },
  },
  {
    name: "top_customers",
    description: "The customers who spent the most in a period.",
    parameters: {
      type: "object",
      properties: {
        ...rangeProperties("The reporting period."),
        limit: { type: "integer", description: "How many customers to return (1-50)." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to, limit } = normaliseArgs(args);
      const where = ["o.tenant_id = ?", "o.customer_type = 'CUSTOMER'"];
      const params = [ctx.tenantId];
      const range = dateFragments("o.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);
      params.push(limit);

      const rows = await run(
        ctx,
        `SELECT COALESCE(c.name, o.customer_id) AS customer,
                o.customer_id AS customer_id,
                COUNT(*) AS visits,
                COALESCE(SUM(i.total), 0) AS total_spend,
                COALESCE(AVG(i.total), 0) AS average_order_value
           FROM orders o
           JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
           LEFT JOIN customers c ON c.phone = o.customer_id AND c.tenant_id = o.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY o.customer_id, c.name
          ORDER BY total_spend DESC
          LIMIT ?`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          customer: row.customer,
          customer_id: row.customer_id,
          visits: num(row.visits),
          total_spend: num(row.total_spend),
          average_order_value: num(row.average_order_value),
        })),
      };
    },
  },
  {
    name: "customer_summary",
    description: "Total, new and returning customers in a period.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["c.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("c.created_at", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS total_customers,
                SUM(CASE WHEN c.is_member = 1 THEN 1 ELSE 0 END) AS member_customers
           FROM customers c
          WHERE ${where.join(" AND ")}`,
        params
      );

      const orders = await runOne(
        ctx,
        `SELECT COUNT(DISTINCT o.customer_id) AS returning_customers
           FROM orders o
          WHERE o.tenant_id = ? AND o.customer_type = 'CUSTOMER'`,
        [ctx.tenantId]
      );

      return {
        period: { type, from, to },
        total_customers: num(row?.total_customers),
        member_customers: num(row?.member_customers),
        returning_customers: num(orders?.returning_customers),
      };
    },
  },
  {
    name: "customer_credit_status",
    description:
      "The outstanding balance and the credit limit of a customer, and whether the limit is exceeded.",
    parameters: {
      type: "object",
      properties: {
        phone: { type: "string", description: "The phone number of the customer." },
        credit_limit: {
          type: "number",
          description: "The credit limit to test the outstanding balance against.",
        },
      },
      required: ["phone"],
    },
    handler: async (ctx, args) => {
      const phone = String((args && args.phone) || "").trim();
      if (!phone) return { found: false };

      const customer = await runOne(
        ctx,
        `SELECT c.phone, c.name FROM customers c WHERE c.tenant_id = ? AND c.phone = ? LIMIT 1`,
        [ctx.tenantId, phone]
      );
      if (!customer) return { found: false, phone };

      const outstanding = await runOne(
        ctx,
        `SELECT COALESCE(SUM(i.total), 0) AS outstanding
           FROM orders o
           JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
          WHERE o.tenant_id = ? AND o.customer_id = ? AND o.payment_status = 'pending'`,
        [ctx.tenantId, phone]
      );

      const balance = num(outstanding?.outstanding);
      const limit = Number((args && args.credit_limit) || 0);

      return {
        found: true,
        phone,
        name: customer.name,
        outstanding_balance: balance,
        credit_limit: limit,
        exceeds_credit_limit: limit > 0 && balance > limit,
      };
    },
  },

  /* ------------------------------------------------------------ inventory -- */
  {
    name: "stock_levels",
    description: "The current stock of the inventory items.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Part of the item name to search for." },
        limit: { type: "integer", description: "How many items to return (1-100)." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const term = String((args && args.query) || "").trim();
      const limit = Math.min(Math.max(Number((args && args.limit) || 20), 1), 100);
      const where = ["inv.tenant_id = ?"];
      const params = [ctx.tenantId];
      if (term) {
        where.push("LOWER(inv.title) LIKE ?");
        params.push(`%${term.toLowerCase()}%`);
      }
      params.push(limit);

      const rows = await run(
        ctx,
        `SELECT inv.id AS inventory_item_id, inv.title, inv.unit,
                COALESCE(inv.quantity, 0) AS quantity,
                COALESCE(inv.min_quantity_threshold, 0) AS min_quantity_threshold,
                inv.status
           FROM inventory_items inv
          WHERE ${where.join(" AND ")}
          ORDER BY inv.title ASC
          LIMIT ?`,
        params
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          inventory_item_id: num(row.inventory_item_id),
          title: row.title,
          unit: row.unit,
          quantity: num(row.quantity),
          min_quantity_threshold: num(row.min_quantity_threshold),
          status: row.status,
        })),
      };
    },
  },
  {
    name: "low_stock",
    description: "The inventory items that are below their minimum threshold.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "How many items to return (1-100)." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const limit = Math.min(Math.max(Number((args && args.limit) || 20), 1), 100);
      const rows = await run(
        ctx,
        `SELECT inv.id AS inventory_item_id, inv.title, inv.unit,
                COALESCE(inv.quantity, 0) AS quantity,
                COALESCE(inv.min_quantity_threshold, 0) AS min_quantity_threshold,
                COALESCE(inv.min_quantity_threshold, 0) - COALESCE(inv.quantity, 0) AS shortage
           FROM inventory_items inv
          WHERE inv.tenant_id = ? AND COALESCE(inv.quantity, 0) < COALESCE(inv.min_quantity_threshold, 0)
          ORDER BY shortage DESC
          LIMIT ?`,
        [ctx.tenantId, limit]
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          inventory_item_id: num(row.inventory_item_id),
          title: row.title,
          unit: row.unit,
          quantity: num(row.quantity),
          min_quantity_threshold: num(row.min_quantity_threshold),
          shortage: num(row.shortage),
        })),
      };
    },
  },
  {
    name: "inventory_summary",
    description: "How many inventory items exist, how many are low and how many are out of stock.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    handler: async (ctx) => {
      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS item_count,
                SUM(CASE WHEN COALESCE(inv.quantity, 0) < COALESCE(inv.min_quantity_threshold, 0) THEN 1 ELSE 0 END) AS low_stock_count,
                SUM(CASE WHEN COALESCE(inv.quantity, 0) <= 0 THEN 1 ELSE 0 END) AS out_of_stock_count
           FROM inventory_items inv
          WHERE inv.tenant_id = ?`,
        [ctx.tenantId]
      );

      return {
        item_count: num(row?.item_count),
        low_stock_count: num(row?.low_stock_count),
        out_of_stock_count: num(row?.out_of_stock_count),
      };
    },
  },
  {
    name: "recipe_usage",
    description: "The ingredients that the sold menu items consumed, estimated from the recipes.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to, limit } = normaliseArgs(args);
      const where = ["oi.tenant_id = ?", "oi.status <> 'cancelled'"];
      const params = [ctx.tenantId];
      const range = dateFragments("oi.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);
      params.push(limit);

      const rows = await run(
        ctx,
        `SELECT inv.title AS ingredient,
                COALESCE(SUM(r.quantity * oi.quantity), 0) AS estimated_usage
           FROM order_items oi
           JOIN menu_item_recipes r ON r.menu_item_id = oi.item_id AND r.tenant_id = oi.tenant_id
           JOIN inventory_items inv ON inv.id = r.inventory_item_id AND inv.tenant_id = r.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY inv.title
          ORDER BY estimated_usage DESC
          LIMIT ?`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          ingredient: row.ingredient,
          estimated_usage: num(row.estimated_usage),
        })),
      };
    },
  },

  /* ------------------------------------------------------------ workforce -- */
  {
    name: "labour_cost",
    description: "The labour cost and the labour cost percentage of the revenue.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["s.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("s.shift_date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const shifts = await runOne(
        ctx,
        `SELECT COUNT(*) AS shift_count,
                COUNT(DISTINCT s.username) AS staff_count,
                COALESCE(SUM(TIMESTAMPDIFF(MINUTE, s.started_at, COALESCE(s.ended_at, NOW()))), 0) AS worked_minutes
           FROM shifts s
          WHERE ${where.join(" AND ")}`,
        params
      );

      const sales = await runOne(
        ctx,
        `SELECT COALESCE(SUM(i.total), 0) AS revenue
           FROM invoices i
          WHERE i.tenant_id = ? AND DATE(i.created_at) = CURDATE()`,
        [ctx.tenantId]
      );

      return {
        period: { type, from, to },
        shift_count: num(shifts?.shift_count),
        staff_count: num(shifts?.staff_count),
        worked_minutes: num(shifts?.worked_minutes),
        today_revenue: num(sales?.revenue),
      };
    },
  },
  {
    name: "attendance_summary",
    description: "Attendance of the staff: present, late and absent days.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["a.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("a.attendance_date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const rows = await run(
        ctx,
        `SELECT a.status AS status, COUNT(*) AS entries
           FROM attendance_entries a
          WHERE ${where.join(" AND ")}
          GROUP BY a.status`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({ status: row.status, entries: num(row.entries) })),
      };
    },
  },
  {
    name: "waiter_performance",
    description: "Sales, order count and tips of every waiter.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["o.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("o.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const rows = await run(
        ctx,
        `SELECT COALESCE(o.created_by, 'Unknown') AS staff_name,
                COUNT(*) AS orders,
                COALESCE(SUM(i.total), 0) AS revenue,
                COALESCE(AVG(i.total), 0) AS average_order_value
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY COALESCE(o.created_by, 'Unknown')
          ORDER BY revenue DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          staff_name: row.staff_name,
          orders: num(row.orders),
          revenue: num(row.revenue),
          average_order_value: num(row.average_order_value),
        })),
      };
    },
  },
  {
    name: "peak_hours",
    description: "The busiest hours of the day with the order count and the revenue.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["i.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("i.created_at", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const rows = await run(
        ctx,
        `SELECT LPAD(HOUR(i.created_at), 2, '0') AS hour,
                COUNT(*) AS invoice_count,
                COALESCE(SUM(i.total), 0) AS revenue
           FROM invoices i
          WHERE ${where.join(" AND ")}
          GROUP BY LPAD(HOUR(i.created_at), 2, '0')
          ORDER BY invoice_count DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          hour: row.hour,
          invoice_count: num(row.invoice_count),
          revenue: num(row.revenue),
        })),
      };
    },
  },

];
