"use strict";

/**
 * AI tools: accounting, shifts, and reservations read-only queries.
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
