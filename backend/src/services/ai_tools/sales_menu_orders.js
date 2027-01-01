"use strict";

/**
 * AI tools: sales, menu, and order read-only queries.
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
  /* ---------------------------------------------------------------- sales -- */
  {
    name: "sales_totals",
    description:
      "Revenue, net sales, tax, service charge, order count and average order value for a period.",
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

      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS invoice_count,
                COALESCE(SUM(i.sub_total), 0) AS net_sales,
                COALESCE(SUM(i.tax_total), 0) AS tax_total,
                COALESCE(SUM(i.service_charge_total), 0) AS service_charge_total,
                COALESCE(SUM(i.total), 0) AS revenue,
                COALESCE(AVG(i.total), 0) AS average_order_value
           FROM invoices i
          WHERE ${where.join(" AND ")}`,
        params
      );

      return {
        period: { type, from, to },
        invoice_count: num(row?.invoice_count),
        net_sales: num(row?.net_sales),
        tax_total: num(row?.tax_total),
        service_charge_total: num(row?.service_charge_total),
        revenue: num(row?.revenue),
        average_order_value: num(row?.average_order_value),
      };
    },
  },
  {
    name: "sales_by_day",
    description: "Daily revenue, order count and average ticket.",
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
        `SELECT DATE(i.created_at) AS day,
                COUNT(*) AS invoice_count,
                COALESCE(SUM(i.total), 0) AS revenue,
                COALESCE(AVG(i.total), 0) AS average_order_value
           FROM invoices i
          WHERE ${where.join(" AND ")}
          GROUP BY DATE(i.created_at)
          ORDER BY day DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          day: row.day,
          invoice_count: num(row.invoice_count),
          revenue: num(row.revenue),
          average_order_value: num(row.average_order_value),
        })),
      };
    },
  },
  {
    name: "sales_by_hour",
    description: "Revenue grouped by the hour of the day — used to find the rush windows.",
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
          ORDER BY hour ASC`,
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
  {
    name: "sales_by_order_type",
    description: "Revenue and order count per delivery type (dine-in, takeaway, delivery …).",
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
        `SELECT COALESCE(o.delivery_type, 'dine-in') AS order_type,
                COUNT(*) AS orders,
                COALESCE(SUM(i.total), 0) AS revenue
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY COALESCE(o.delivery_type, 'dine-in')
          ORDER BY revenue DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          order_type: row.order_type,
          orders: num(row.orders),
          revenue: num(row.revenue),
        })),
      };
    },
  },
  {
    name: "sales_by_table",
    description: "Revenue and order count per dining table.",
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
        `SELECT COALESCE(st.title, 'Unassigned') AS table_title,
                COUNT(*) AS orders,
                COALESCE(SUM(i.total), 0) AS revenue
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
           LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY COALESCE(st.title, 'Unassigned')
          ORDER BY revenue DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          table_title: row.table_title,
          orders: num(row.orders),
          revenue: num(row.revenue),
        })),
      };
    },
  },
  {
    name: "gross_and_net_sales",
    description: "Gross sales (before discounts) next to net sales, with the difference.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["oi.tenant_id = ?", "oi.status <> 'cancelled'"];
      const params = [ctx.tenantId];
      const range = dateFragments("oi.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const row = await runOne(
        ctx,
        `
          SELECT COALESCE(SUM(oi.price * oi.quantity), 0) AS gross_sales,
                 COUNT(DISTINCT oi.order_id) AS orders
            FROM order_items oi
           WHERE ${where.join(" AND ")}
        `,
        params
      );

      const gross = num(row?.gross_sales);
      const discounts = await runOne(
        ctx,
        `SELECT COALESCE(SUM(od.discount_amount), 0) AS discount_total
           FROM order_discounts od
           JOIN orders o ON o.id = od.order_id AND o.tenant_id = od.tenant_id
          WHERE od.tenant_id = ?`,
        [ctx.tenantId]
      );

      const grossMinor = money.toMinor(gross);
      const discountMinor = money.toMinor(num(discounts?.discount_total));
      return {
        period: { type, from, to },
        gross_sales: money.toMajor(grossMinor),
        discount_total: money.toMajor(discountMinor),
        net_sales: money.toMajor(grossMinor - discountMinor),
        orders: num(row?.orders),
      };
    },
  },

  /* ----------------------------------------------------------------- menu -- */
  {
    name: "top_selling_items",
    description: "The best selling menu items by quantity and revenue.",
    parameters: {
      type: "object",
      properties: {
        ...rangeProperties("The reporting period."),
        limit: { type: "integer", description: "How many items to return (1-50)." },
      },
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
        `
          SELECT mi.id AS item_id,
                 mi.title AS item,
                 COALESCE(c.title, 'Uncategorised') AS category,
                 COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
                 COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue,
                 COALESCE(mi.price, 0) AS current_price
            FROM order_items oi
            LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
            LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
           WHERE ${where.join(" AND ")}
           GROUP BY mi.id, mi.title, c.title, mi.price
           ORDER BY revenue DESC
           LIMIT ?
        `,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          item_id: num(row.item_id),
          item: row.item,
          category: row.category,
          quantity_sold: num(row.quantity_sold),
          revenue: num(row.revenue),
          current_price: num(row.current_price),
        })),
      };
    },
  },
  {
    name: "low_selling_items",
    description: "The menu items with the lowest movement in a period.",
    parameters: {
      type: "object",
      properties: {
        ...rangeProperties("The reporting period."),
        limit: { type: "integer", description: "How many items to return (1-50)." },
      },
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
        `
          SELECT mi.id AS item_id,
                 mi.title AS item,
                 COALESCE(c.title, 'Uncategorised') AS category,
                 COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
                 COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue
            FROM order_items oi
            LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
            LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
           WHERE ${where.join(" AND ")}
           GROUP BY mi.id, mi.title, c.title
           ORDER BY revenue ASC
           LIMIT ?
        `,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          item_id: num(row.item_id),
          item: row.item,
          category: row.category,
          quantity_sold: num(row.quantity_sold),
          revenue: num(row.revenue),
        })),
      };
    },
  },
  {
    name: "category_sales",
    description: "Revenue and quantity sold per menu category.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["oi.tenant_id = ?", "oi.status <> 'cancelled'"];
      const params = [ctx.tenantId];
      const range = dateFragments("oi.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const rows = await run(
        ctx,
        `
          SELECT COALESCE(c.title, 'Uncategorised') AS category,
                 COALESCE(SUM(oi.quantity), 0) AS quantity_sold,
                 COALESCE(SUM(oi.price * oi.quantity), 0) AS revenue
            FROM order_items oi
            LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
            LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
           WHERE ${where.join(" AND ")}
           GROUP BY COALESCE(c.title, 'Uncategorised')
           ORDER BY revenue DESC
        `,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          category: row.category,
          quantity_sold: num(row.quantity_sold),
          revenue: num(row.revenue),
        })),
      };
    },
  },
  {
    name: "menu_item_lookup",
    description: "Find menu items by name. Returns the id, the price and the category.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Part of the item name to search for." },
        limit: { type: "integer", description: "How many items to return (1-50)." },
      },
      required: ["query"],
    },
    handler: async (ctx, args) => {
      const term = String((args && args.query) || "").trim();
      if (!term) return { rows: [] };
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50);

      const rows = await run(
        ctx,
        `SELECT mi.id AS item_id,
                mi.title AS item,
                COALESCE(mi.price, 0) AS price,
                COALESCE(mi.net_price, 0) AS net_price,
                mi.is_enabled AS is_enabled,
                COALESCE(c.title, 'Uncategorised') AS category
           FROM menu_items mi
           LEFT JOIN categories c ON c.id = mi.category AND c.tenant_id = mi.tenant_id
          WHERE mi.tenant_id = ? AND LOWER(mi.title) LIKE ?
          ORDER BY mi.title ASC
          LIMIT ?`,
        [ctx.tenantId, `%${term.toLowerCase()}%`, limit]
      );

      return {
        query: term,
        rows: rows.map((row) => ({
          item_id: num(row.item_id),
          item: row.item,
          price: num(row.price),
          net_price: num(row.net_price),
          is_enabled: num(row.is_enabled),
          category: row.category,
        })),
      };
    },
  },
  {
    name: "menu_item_price",
    description:
      "The current price of a menu item together with the price it was last sold at and the difference in percent.",
    parameters: {
      type: "object",
      properties: {
        item_id: { type: "integer", description: "The menu item id." },
      },
      required: ["item_id"],
    },
    handler: async (ctx, args) => {
      const itemId = Number((args && args.item_id) || 0);
      if (!itemId) return { found: false };

      const item = await runOne(
        ctx,
        `SELECT mi.id AS item_id, mi.title AS item, COALESCE(mi.price, 0) AS price,
                COALESCE(mi.net_price, 0) AS net_price
           FROM menu_items mi
          WHERE mi.tenant_id = ? AND mi.id = ?
          LIMIT 1`,
        [ctx.tenantId, itemId]
      );
      if (!item) return { found: false, item_id: itemId };

      const lastSale = await runOne(
        ctx,
        `SELECT COALESCE(oi.price, 0) AS last_price, oi.date AS last_sold_at
           FROM order_items oi
          WHERE oi.tenant_id = ? AND oi.item_id = ? AND oi.status <> 'cancelled'
          ORDER BY oi.date DESC
          LIMIT 1`,
        [ctx.tenantId, itemId]
      );

      const price = num(item.price);
      const lastPrice = num(lastSale?.last_price);
      const differencePercent =
        lastPrice > 0 ? Math.round(((price - lastPrice) / lastPrice) * 10000) / 100 : 0;

      return {
        found: true,
        item_id: num(item.item_id),
        item: item.item,
        price,
        net_price: num(item.net_price),
        last_sold_price: lastPrice,
        last_sold_at: lastSale?.last_sold_at || null,
        difference_percent: differencePercent,
      };
    },
  },
  {
    name: "menu_price_audit",
    description:
      "Menu items whose current price differs from the price they were last sold at.",
    parameters: {
      type: "object",
      properties: {
        threshold_percent: {
          type: "number",
          description: "Only report items whose price moved by more than this percent.",
        },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const threshold = Number((args && args.threshold_percent) || 0);
      const rows = await run(
        ctx,
        `SELECT mi.id AS item_id,
                mi.title AS item,
                COALESCE(mi.price, 0) AS price,
                last_price.price AS last_price,
                last_price.last_sold_at
           FROM menu_items mi
           JOIN (
             SELECT oi.item_id,
                    oi.price AS price,
                    oi.date AS last_sold_at,
                    ROW_NUMBER() OVER (PARTITION BY oi.item_id ORDER BY oi.date DESC) AS rn
               FROM order_items oi
              WHERE oi.tenant_id = ? AND oi.status <> 'cancelled'
           ) last_price ON last_price.item_id = mi.id AND last_price.rn = 1
          WHERE mi.tenant_id = ?`,
        [ctx.tenantId, ctx.tenantId]
      );

      const out = [];
      for (const row of rows) {
        const price = num(row.price);
        const lastPrice = num(row.last_price);
        if (!lastPrice) continue;
        const differencePercent = Math.round(((price - lastPrice) / lastPrice) * 10000) / 100;
        if (Math.abs(differencePercent) <= threshold) continue;
        out.push({
          item_id: num(row.item_id),
          item: row.item,
          price,
          last_sold_price: lastPrice,
          difference_percent: differencePercent,
          last_sold_at: row.last_sold_at,
        });
      }

      return { threshold_percent: threshold, rows: out };
    },
  },

  /* --------------------------------------------------------------- orders -- */
  {
    name: "order_status_summary",
    description: "How many orders sit in each status (created, completed, cancelled).",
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
        `SELECT o.status AS status, COUNT(*) AS orders
           FROM orders o
          WHERE ${where.join(" AND ")}
          GROUP BY o.status`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({ status: row.status, orders: num(row.orders) })),
      };
    },
  },
  {
    name: "order_detail",
    description: "The full detail of one order: items, totals and payment status.",
    parameters: {
      type: "object",
      properties: {
        order_id: { type: "integer", description: "The order id." },
      },
      required: ["order_id"],
    },
    handler: async (ctx, args) => {
      const orderId = Number((args && args.order_id) || 0);
      if (!orderId) return { found: false };

      const order = await runOne(
        ctx,
        `SELECT o.id AS order_id, o.date, o.status, o.payment_status, o.delivery_type,
                o.token_no, o.created_by, COALESCE(i.total, 0) AS total,
                COALESCE(i.sub_total, 0) AS sub_total, COALESCE(i.tax_total, 0) AS tax_total,
                COALESCE(i.service_charge_total, 0) AS service_charge_total
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
          WHERE o.tenant_id = ? AND o.id = ?
          LIMIT 1`,
        [ctx.tenantId, orderId]
      );
      if (!order) return { found: false, order_id: orderId };

      const items = await run(
        ctx,
        `SELECT COALESCE(mi.title, 'Deleted item') AS item,
                oi.quantity, COALESCE(oi.price, 0) AS price, oi.status
           FROM order_items oi
           LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
          WHERE oi.tenant_id = ? AND oi.order_id = ?
          ORDER BY oi.id ASC`,
        [ctx.tenantId, orderId]
      );

      return {
        found: true,
        order_id: num(order.order_id),
        date: order.date,
        status: order.status,
        payment_status: order.payment_status,
        delivery_type: order.delivery_type,
        token_no: num(order.token_no),
        created_by: order.created_by,
        total: num(order.total),
        sub_total: num(order.sub_total),
        tax_total: num(order.tax_total),
        service_charge_total: num(order.service_charge_total),
        items: items.map((item) => ({
          item: item.item,
          quantity: num(item.quantity),
          price: num(item.price),
          status: item.status,
        })),
      };
    },
  },
  {
    name: "unpaid_orders",
    description: "Orders that are still waiting for their payment.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to, limit } = normaliseArgs(args);
      const where = ["o.tenant_id = ?", "o.payment_status = 'pending'"];
      const params = [ctx.tenantId];
      const range = dateFragments("o.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);
      params.push(limit);

      const rows = await run(
        ctx,
        `SELECT o.id AS order_id, o.date, o.status, o.token_no,
                COALESCE(i.total, 0) AS total
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
          WHERE ${where.join(" AND ")}
          ORDER BY o.date DESC
          LIMIT ?`,
        params
      );

      return {
        period: { type, from, to },
        count: rows.length,
        rows: rows.map((row) => ({
          order_id: num(row.order_id),
          date: row.date,
          status: row.status,
          token_no: num(row.token_no),
          total: num(row.total),
        })),
      };
    },
  },
  {
    name: "outstanding_payments",
    description: "Payments that are still pending, initiated or authorised.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "How many payments to return (1-100)." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const limit = Math.min(Math.max(Number((args && args.limit) || 20), 1), 100);
      const rows = await run(
        ctx,
        `SELECT p.id AS payment_id, p.order_id, p.invoice_id, p.method_type, p.gateway,
                COALESCE(p.amount, 0) AS amount, p.status, p.created_at
           FROM payments p
          WHERE p.tenant_id = ? AND p.status IN ('pending', 'initiated', 'authorized')
          ORDER BY p.created_at DESC
          LIMIT ?`,
        [ctx.tenantId, limit]
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          payment_id: num(row.payment_id),
          order_id: num(row.order_id),
          invoice_id: num(row.invoice_id),
          method_type: row.method_type,
          gateway: row.gateway,
          amount: num(row.amount),
          status: row.status,
          created_at: row.created_at,
        })),
      };
    },
  },
  {
    name: "table_turnover",
    description: "How often every table was used, with the revenue it produced.",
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
        `SELECT COALESCE(st.title, 'Unassigned') AS table_title,
                COUNT(*) AS orders,
                COALESCE(SUM(i.total), 0) AS revenue
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
           LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY COALESCE(st.title, 'Unassigned')
          ORDER BY revenue DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          table_title: row.table_title,
          orders: num(row.orders),
          revenue: num(row.revenue),
        })),
      };
    },
  },
  {
    name: "open_tables",
    description: "The tables that currently have an open order on them.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    handler: async (ctx) => {
      const rows = await run(
        ctx,
        `SELECT o.id AS order_id, COALESCE(st.title, 'Unassigned') AS table_title,
                o.status, o.payment_status, o.date, COALESCE(i.total, 0) AS total
           FROM orders o
           LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
           LEFT JOIN store_tables st ON st.id = o.table_id AND st.tenant_id = o.tenant_id
          WHERE o.tenant_id = ? AND o.status = 'created'
          ORDER BY o.date ASC`,
        [ctx.tenantId]
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          order_id: num(row.order_id),
          table_title: row.table_title,
          status: row.status,
          payment_status: row.payment_status,
          date: row.date,
          total: num(row.total),
        })),
      };
    },
  },
  {
    name: "kitchen_performance",
    description: "How many order lines are still created, preparing, completed or cancelled.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["oi.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("oi.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const rows = await run(
        ctx,
        `SELECT oi.status AS status, COUNT(*) AS item_lines
           FROM order_items oi
          WHERE ${where.join(" AND ")}
          GROUP BY oi.status`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({ status: row.status, item_lines: num(row.item_lines) })),
      };
    },
  },

];
