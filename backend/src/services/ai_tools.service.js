// TRACKED WORK - DEBT-01 (facade reduction; NOT STARTED).
// Goal: move the DB-free `(ctx, args)` tool handlers and shared helpers
// (dateFragments, normaliseArgs, rangeProperties, num) into ./ai_tools/pure.js
// and leave re-exports here so registry call sites never change. Target:
// facade <= 400 lines plus a CI line-count budget.
// Gate: extend test/ai/ai_tools.test.js to cover the extracted helpers and a
// runTool() parity check before any code moves (coverage first).
// Status: needs a dedicated refactor change - whole-file rewrite and CI config
// are out of scope for this fix batch.
/**
 * Read-only AI tool registry.
 *
 * Every tool is a PURE function of `(ctx, args)`: it takes validated arguments
 * and returns structured data. The assistant is not allowed to answer with a
 * number that did not come out of one of these tools, so the registry is the
 * single source of truth for every figure the assistant can quote.
 *
 * `ctx.db` is injectable, so the whole registry can be exercised without a
 * database (see `test/ai/ai_tools.test.js`).
 *
 * SQL RULES: every statement is parameterised, every statement filters on
 * `tenant_id`, and the only interpolation is `where.join(" AND ")` over a list
 * of literal fragments.
 */

const { query, queryOne } = require("../db/pool");
const money = require("../utils/money");

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

/** The date windows the tools understand. */
const DATE_TYPES = [
  "today",
  "yesterday",
  "last_7days",
  "this_month",
  "last_month",
  "custom",
  "all",
];

/**
 * Build the WHERE fragments of a date window.
 *
 * The fragments are literal SQL, the values are bound parameters.
 *
 * @param {string} column the date column, e.g. "i.created_at"
 * @param {string} type one of {@link DATE_TYPES}
 * @param {string|null} from
 * @param {string|null} to
 * @returns {{fragments: string[], params: Array}}
 */
function dateFragments(column, type = "today", from = null, to = null) {
  const fragments = [];
  const params = [];

  switch (type) {
    case "custom":
      fragments.push(`DATE(${column}) >= ?`, `DATE(${column}) <= ?`);
      params.push(from, to);
      break;
    case "today":
      fragments.push(`DATE(${column}) = CURDATE()`);
      break;
    case "yesterday":
      fragments.push(`DATE(${column}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`);
      break;
    case "last_7days":
      fragments.push(
        `DATE(${column}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)`,
        `DATE(${column}) <= CURDATE()`
      );
      break;
    case "this_month":
      fragments.push(
        `YEAR(${column}) = YEAR(NOW())`,
        `MONTH(${column}) = MONTH(NOW())`
      );
      break;
    case "last_month":
      fragments.push(
        `MONTH(${column}) = MONTH(DATE_ADD(NOW(), INTERVAL -1 MONTH))`,
        `YEAR(${column}) = YEAR(DATE_ADD(NOW(), INTERVAL -1 MONTH))`
      );
      break;
    case "all":
      break;
    default:
      fragments.push(`DATE(${column}) = CURDATE()`);
      break;
  }

  return { fragments, params };
}

/**
 * Normalise the arguments of a tool call.
 * @param {object} args
 * @returns {{type:string, from:?string, to:?string, limit:number}}
 */
function normaliseArgs(args = {}) {
  const type = DATE_TYPES.includes(args.type) ? args.type : "today";
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 100);
  return {
    type,
    from: args.from || null,
    to: args.to || null,
    limit,
  };
}

/**
 * A date-range JSON schema fragment shared by the tools.
 * @param {string} description
 */
function rangeProperties(description) {
  return {
    type: { type: "string", enum: DATE_TYPES, description: "The period to report on." },
    from: { type: "string", description: "Start date (YYYY-MM-DD), only with type=custom." },
    to: { type: "string", description: "End date (YYYY-MM-DD), only with type=custom." },
  };
}

/**
 * The database handle of a context — injectable for the tests.
 * @param {object} ctx
 */
function dbOf(ctx) {
  return (ctx && ctx.db) || { query, queryOne };
}

/**
 * Run a tenant-scoped query.
 * @param {object} ctx
 * @param {string} sql
 * @param {Array} params
 */
async function run(ctx, sql, params) {
  return dbOf(ctx).query(sql, params);
}

/**
 * Run a tenant-scoped query and return the first row.
 * @param {object} ctx
 * @param {string} sql
 * @param {Array} params
 */
async function runOne(ctx, sql, params) {
  const rows = await run(ctx, sql, params);
  return rows && rows.length ? rows[0] : null;
}

/**
 * A number, never NaN.
 * @param {*} value
 */
function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/* -------------------------------------------------------------------------- */
/* The tools                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The registry. Every entry is `{ name, description, parameters, handler }`.
 */
const TOOLS = [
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

  /* ----------------------------------------------------------- accounting -- */
  {
    name: "payment_method_summary",
    description: "The revenue collected per payment method.",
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
        `SELECT COALESCE(pt.title, 'Unassigned') AS payment_type,
                COUNT(i.id) AS invoice_count,
                COALESCE(SUM(i.total), 0) AS total
           FROM invoices i
           LEFT JOIN payment_types pt ON pt.id = i.payment_type_id AND pt.tenant_id = i.tenant_id
          WHERE ${where.join(" AND ")}
          GROUP BY i.payment_type_id, pt.title
          ORDER BY total DESC`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          payment_type: row.payment_type,
          invoice_count: num(row.invoice_count),
          total: num(row.total),
        })),
      };
    },
  },
  {
    name: "tax_summary",
    description: "The tax collected in a period and the tax per rate.",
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
                COALESCE(SUM(i.tax_total), 0) AS tax_total,
                COALESCE(SUM(i.total), 0) AS revenue
           FROM invoices i
          WHERE ${where.join(" AND ")}`,
        params
      );

      const revenueMinor = money.toMinor(num(row?.revenue));
      const taxMinor = money.toMinor(num(row?.tax_total));

      return {
        period: { type, from, to },
        invoice_count: num(row?.invoice_count),
        tax_total: money.toMajor(taxMinor),
        revenue: money.toMajor(revenueMinor),
        tax_percentage:
          revenueMinor > 0 ? Math.round((taxMinor / revenueMinor) * 10000) / 100 : 0,
      };
    },
  },
  {
    name: "service_charge_summary",
    description: "The service charge collected in a period.",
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
        `SELECT COALESCE(SUM(i.service_charge_total), 0) AS service_charge_total,
                COALESCE(SUM(i.total), 0) AS revenue
           FROM invoices i
          WHERE ${where.join(" AND ")}`,
        params
      );

      const revenueMinor = money.toMinor(num(row?.revenue));
      const chargeMinor = money.toMinor(num(row?.service_charge_total));

      return {
        period: { type, from, to },
        service_charge_total: money.toMajor(chargeMinor),
        revenue: money.toMajor(revenueMinor),
        service_charge_percentage:
          revenueMinor > 0 ? Math.round((chargeMinor / revenueMinor) * 10000) / 100 : 0,
      };
    },
  },
  {
    name: "refund_summary",
    description: "The refunds of a period, grouped by status.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["r.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("r.created_at", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const rows = await run(
        ctx,
        `SELECT r.status AS status, COUNT(*) AS refund_count,
                COALESCE(SUM(r.amount), 0) AS refund_total
           FROM payment_refunds r
          WHERE ${where.join(" AND ")}
          GROUP BY r.status`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          status: row.status,
          refund_count: num(row.refund_count),
          refund_total: num(row.refund_total),
        })),
      };
    },
  },
  {
    name: "void_summary",
    description: "The cancelled orders and cancelled order lines of a period.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["oi.tenant_id = ?", "oi.status = 'cancelled'"];
      const params = [ctx.tenantId];
      const range = dateFragments("oi.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS cancelled_lines,
                COALESCE(SUM(oi.price * oi.quantity), 0) AS cancelled_value
           FROM order_items oi
          WHERE ${where.join(" AND ")}`,
        params
      );

      const orders = await runOne(
        ctx,
        `SELECT COUNT(*) AS cancelled_orders
           FROM orders o
          WHERE o.tenant_id = ? AND o.status = 'cancelled'`,
        [ctx.tenantId]
      );

      return {
        period: { type, from, to },
        cancelled_lines: num(row?.cancelled_lines),
        cancelled_value: num(row?.cancelled_value),
        cancelled_orders: num(orders?.cancelled_orders),
      };
    },
  },
  {
    name: "discount_usage",
    description: "The discounts applied in a period, with the amount and who applied them.",
    parameters: {
      type: "object",
      properties: {
        ...rangeProperties("The reporting period."),
        limit: { type: "integer", description: "How many discounts to return (1-100)." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to, limit } = normaliseArgs(args);
      const where = ["od.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("od.created_at", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);
      params.push(limit);

      const rows = await run(
        ctx,
        `SELECT od.id AS discount_id, od.order_id, od.type,
                COALESCE(od.value, 0) AS value,
                COALESCE(od.discount_amount, 0) AS discount_amount,
                od.created_by, od.approved_by, od.created_at
           FROM order_discounts od
          WHERE ${where.join(" AND ")}
          ORDER BY od.created_at DESC
          LIMIT ?`,
        params
      );

      return {
        period: { type, from, to },
        rows: rows.map((row) => ({
          discount_id: num(row.discount_id),
          order_id: num(row.order_id),
          type: row.type,
          value: num(row.value),
          discount_amount: num(row.discount_amount),
          created_by: row.created_by,
          approved_by: row.approved_by,
          created_at: row.created_at,
        })),
      };
    },
  },
  {
    name: "tips_summary",
    description: "The tips collected in a period and the tip percentage.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["p.tenant_id = ?", "p.status = 'captured'"];
      const params = [ctx.tenantId];
      const range = dateFragments("p.created_at", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS payment_count,
                COALESCE(SUM(p.tip_amount), 0) AS tip_total,
                COALESCE(SUM(p.amount), 0) AS payment_total
           FROM payments p
          WHERE ${where.join(" AND ")}`,
        params
      );

      const collectedMinor = money.toMinor(num(row?.payment_total));
      const tipMinor = money.toMinor(num(row?.tip_total));

      return {
        period: { type, from, to },
        payment_count: num(row?.payment_count),
        tip_total: money.toMajor(tipMinor),
        payment_total: money.toMajor(collectedMinor),
        tip_percentage:
          collectedMinor > 0 ? Math.round((tipMinor / collectedMinor) * 10000) / 100 : 0,
      };
    },
  },

  /* -------------------------------------------------------------- shifts -- */
  {
    name: "cash_session_status",
    description: "The open cash sessions with their float, the expected amount and the variance.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    handler: async (ctx) => {
      const rows = await run(
        ctx,
        `SELECT cs.id AS session_id, cs.username, cs.opened_at, cs.closed_at, cs.status,
                COALESCE(cs.opening_float, 0) AS opening_float,
                COALESCE(cs.expected_amount, 0) AS expected_amount,
                COALESCE(cs.actual_amount, 0) AS actual_amount,
                COALESCE(cs.variance_amount, 0) AS variance_amount
           FROM cash_sessions cs
          WHERE cs.tenant_id = ?
          ORDER BY cs.opened_at DESC
          LIMIT 25`,
        [ctx.tenantId]
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          session_id: num(row.session_id),
          username: row.username,
          opened_at: row.opened_at,
          closed_at: row.closed_at,
          status: row.status,
          opening_float: num(row.opening_float),
          expected_amount: num(row.expected_amount),
          actual_amount: num(row.actual_amount),
          variance_amount: num(row.variance_amount),
        })),
      };
    },
  },
  {
    name: "shift_status",
    description: "The shifts of the staff: who is on duty and for how long.",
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

      const rows = await run(
        ctx,
        `SELECT s.id AS shift_id, s.username, s.shift_date, s.started_at, s.ended_at, s.status,
                COALESCE(TIMESTAMPDIFF(MINUTE, s.started_at, COALESCE(s.ended_at, NOW())), 0) AS worked_minutes,
                COALESCE(s.expected_cash, 0) AS expected_cash,
                COALESCE(s.actual_cash, 0) AS actual_cash
           FROM shifts s
          WHERE ${where.join(" AND ")}
          ORDER BY s.started_at DESC
          LIMIT 50`,
        params
      );

      return {
        period: { type, from, to },
        count: rows.length,
        rows: rows.map((row) => ({
          shift_id: num(row.shift_id),
          username: row.username,
          shift_date: row.shift_date,
          started_at: row.started_at,
          ended_at: row.ended_at,
          status: row.status,
          worked_minutes: num(row.worked_minutes),
          expected_cash: num(row.expected_cash),
          actual_cash: num(row.actual_cash),
        })),
      };
    },
  },
  {
    name: "business_day_status",
    description: "The business day: is it open, since when, and how much was sold in it.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    handler: async (ctx) => {
      const row = await runOne(
        ctx,
        `SELECT bd.id AS business_day_id, bd.business_date, bd.opened_at, bd.closed_at, bd.status
           FROM business_days bd
          WHERE bd.tenant_id = ? AND bd.status = 'open'
          ORDER BY bd.business_date DESC
          LIMIT 1`,
        [ctx.tenantId]
      );

      return {
        found: Boolean(row),
        business_day_id: row ? num(row.business_day_id) : null,
        business_date: row?.business_date || null,
        opened_at: row?.opened_at || null,
        closed_at: row?.closed_at || null,
        status: row?.status || "closed",
      };
    },
  },
  {
    name: "daily_close_summary",
    description: "The end-of-day summary of the current business day.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    handler: async (ctx) => {
      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS invoice_count,
                COALESCE(SUM(i.total), 0) AS revenue,
                COALESCE(SUM(i.tax_total), 0) AS tax_total,
                COALESCE(SUM(i.service_charge_total), 0) AS service_charge_total,
                COALESCE(AVG(i.total), 0) AS average_order_value
           FROM invoices i
          WHERE i.tenant_id = ? AND DATE(i.created_at) = CURDATE()`,
        [ctx.tenantId]
      );

      return {
        invoice_count: num(row?.invoice_count),
        revenue: num(row?.revenue),
        tax_total: num(row?.tax_total),
        service_charge_total: num(row?.service_charge_total),
        average_order_value: num(row?.average_order_value),
      };
    },
  },

  /* -------------------------------------------------------- reservations -- */
  {
    name: "reservations_today",
    description: "The reservations booked for today.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
    handler: async (ctx) => {
      const rows = await run(
        ctx,
        `SELECT r.id AS reservation_id, r.guest_name AS customer_name,
                COALESCE(r.people_count, 0) AS people_count,
                r.booking_date, r.booking_time, r.status,
                COALESCE(st.title, 'Unassigned') AS table_title
           FROM reservations r
           LEFT JOIN store_tables st ON st.id = r.table_id AND st.tenant_id = r.tenant_id
          WHERE r.tenant_id = ? AND DATE(r.booking_date) = CURDATE()
          ORDER BY r.booking_time ASC`,
        [ctx.tenantId]
      );

      return {
        count: rows.length,
        rows: rows.map((row) => ({
          reservation_id: num(row.reservation_id),
          customer_name: row.customer_name,
          people_count: num(row.people_count),
          booking_date: row.booking_date,
          booking_time: row.booking_time,
          status: row.status,
          table_title: row.table_title,
        })),
      };
    },
  },
  {
    name: "reservations_upcoming",
    description: "The reservations of the next days.",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "How many days to look ahead (1-30)." },
        limit: { type: "integer", description: "How many reservations to return (1-100)." },
      },
      required: [],
    },
    handler: async (ctx, args) => {
      const days = Math.min(Math.max(Number((args && args.days) || 3, 1), 1), 30);
      const limit = Math.min(Math.max(Number((args && args.limit) || 25), 1), 100);
      const rows = await run(
        ctx,
        `SELECT r.id AS reservation_id, r.guest_name AS customer_name,
                COALESCE(r.people_count, 0) AS people_count,
                r.booking_date, r.booking_time, r.status
           FROM reservations r
          WHERE r.tenant_id = ?
            AND DATE(r.booking_date) >= CURDATE()
            AND DATE(r.booking_date) <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
          ORDER BY r.booking_date ASC, r.booking_time ASC
          LIMIT ?`,
        [ctx.tenantId, days, limit]
      );

      return {
        days,
        count: rows.length,
        rows: rows.map((row) => ({
          reservation_id: num(row.reservation_id),
          customer_name: row.customer_name,
          people_count: num(row.people_count),
          booking_date: row.booking_date,
          booking_time: row.booking_time,
          status: row.status,
        })),
      };
    },
  },
  {
    name: "feedback_summary",
    description: "The average feedback scores and how many feedbacks there were.",
    parameters: {
      type: "object",
      properties: rangeProperties("The reporting period."),
      required: [],
    },
    handler: async (ctx, args) => {
      const { type, from, to } = normaliseArgs(args);
      const where = ["f.tenant_id = ?"];
      const params = [ctx.tenantId];
      const range = dateFragments("f.date", type, from, to);
      where.push(...range.fragments);
      params.push(...range.params);

      const row = await runOne(
        ctx,
        `SELECT COUNT(*) AS feedback_count,
                COALESCE(AVG(f.average_rating), 0) AS average_rating,
                COALESCE(AVG(f.food_quality_rating), 0) AS food_quality_rating,
                COALESCE(AVG(f.service_rating), 0) AS service_rating,
                COALESCE(AVG(f.ambiance_rating), 0) AS ambiance_rating,
                COALESCE(AVG(f.recommend_rating), 0) AS recommend_rating
           FROM feedbacks f
          WHERE ${where.join(" AND ")}`,
        params
      );

      return {
        period: { type, from, to },
        feedback_count: num(row?.feedback_count),
        average_rating: num(row?.average_rating),
        food_quality_rating: num(row?.food_quality_rating),
        service_rating: num(row?.service_rating),
        ambiance_rating: num(row?.ambiance_rating),
        recommend_rating: num(row?.recommend_rating),
      };
    },
  },
];

/** The tools indexed by name. */
const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

/**
 * The tool definitions in the OpenAI-compatible format.
 * @param {Array<string>} [names] restrict the list
 * @returns {Array<object>}
 */
function toToolDefinitions(names = null) {
  const list = names && names.length ? names.map((name) => TOOL_MAP.get(name)).filter(Boolean) : TOOLS;
  return list.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

/**
 * Run one tool by name.
 *
 * @param {string} name
 * @param {object} ctx
 * @param {object} args
 * @returns {Promise<{ok:boolean, tool:string, data:*, error:?string}>}
 */
async function runTool(name, ctx, args = {}) {
  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return { ok: false, tool: name, data: null, error: `Unknown tool "${name}"` };
  }
  try {
    const data = await tool.handler(ctx, args || {});
    return { ok: true, tool: name, data };
  } catch (error) {
    return { ok: false, tool: name, data: null, error: error.message };
  }
}

/**
 * The catalogue of the tools — used by the tools endpoint and by the tests.
 * @returns {Array<{name:string, description:string, parameters:object}>}
 */
function listTools() {
  return TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

module.exports = {
  TOOLS,
  TOOL_MAP,
  DATE_TYPES,
  dateFragments,
  normaliseArgs,
  toToolDefinitions,
  runTool,
  listTools,
};
