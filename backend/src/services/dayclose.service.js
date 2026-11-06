/**
 * Day close (Z-report).
 *
 * Closes a business day: it aggregates the sales, taxes, discounts, tips and
 * the payment mix of the day, marks the business day closed and stores the
 * summary so the report cannot be produced twice with different numbers.
 */

const { AppError } = require("../utils/errors");
const { getBusinessDate } = require("./business_day.service");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so the pure helpers of this
 * module stay importable without a database.
 */
function lockRows(conn, sql, params = []) {
  return pool().lockRows(conn, sql, params);
}



let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
}

/**
 * Compute the totals of a business day.
 *
 * @param {number} tenantId
 * @param {object} params { outlet_id, business_date }
 */
exports.getDaySummaryDB = async (tenantId, params = {}) => {
  const { query, queryOne } = pool();
  const { outlet_id = null, business_date } = params;

  if (!business_date) {
    throw AppError.badRequest("VALIDATION_ERROR", "business_date is required");
  }

  const outletFilter = outlet_id === null || outlet_id === undefined ? "" : " AND outlet_id = ?";

  const invoiceTotals = await queryOne(
    `SELECT COUNT(*) AS invoice_count,
            COALESCE(SUM(sub_total), 0) AS sub_total,
            COALESCE(SUM(tax_total), 0) AS tax_total,
            COALESCE(SUM(discount_total), 0) AS discount_total,
            COALESCE(SUM(tip_total), 0) AS tip_total,
            COALESCE(SUM(service_charge_total), 0) AS service_charge_total,
            COALESCE(SUM(total), 0) AS gross_total,
            COALESCE(SUM(paid_amount), 0) AS paid_total
       FROM invoices
      WHERE tenant_id = ? AND business_date = ? AND is_credit_note = 0 AND status <> 'cancelled'${outletFilter}`,
    outlet_id === null || outlet_id === undefined
      ? [tenantId, business_date]
      : [tenantId, business_date, outlet_id]
  );

  const creditNotes = await queryOne(
    `SELECT COUNT(*) AS credit_note_count, COALESCE(SUM(total), 0) AS credit_total
       FROM invoices
      WHERE tenant_id = ? AND business_date = ? AND is_credit_note = 1${outletFilter}`,
    outlet_id === null || outlet_id === undefined
      ? [tenantId, business_date]
      : [tenantId, business_date, outlet_id]
  );

  const orderTotals = await queryOne(
    `SELECT COUNT(*) AS order_count FROM orders
      WHERE tenant_id = ? AND business_date = ?${outletFilter}`,
    outlet_id === null || outlet_id === undefined
      ? [tenantId, business_date]
      : [tenantId, business_date, outlet_id]
  );

  const paymentMix = await query(
    `SELECT p.method_type, p.gateway, COUNT(*) AS payment_count,
            COALESCE(SUM(p.amount), 0) AS total_amount,
            COALESCE(SUM(p.tip_amount), 0) AS total_tip
       FROM payments p
       LEFT JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = p.tenant_id
      WHERE p.tenant_id = ?
        AND (p.invoice_id IS NULL OR (i.business_date = ?${outletFilter}))
        AND p.status IN ('captured','settled')
      GROUP BY p.method_type, p.gateway
      ORDER BY total_amount DESC`,
    outlet_id === null || outlet_id === undefined
      ? [tenantId, business_date]
      : [tenantId, business_date, outlet_id]
  );

  const discounts = await queryOne(
    `SELECT COUNT(*) AS discount_count, COALESCE(SUM(discount_amount), 0) AS discount_total
       FROM order_discounts od
       LEFT JOIN orders o ON o.id = od.order_id AND o.tenant_id = od.tenant_id
      WHERE od.tenant_id = ? AND o.business_date = ?${outletFilter}`,
    outlet_id === null || outlet_id === undefined
      ? [tenantId, business_date]
      : [tenantId, business_date, outlet_id]
  );

  const voids = await queryOne(
    `SELECT COUNT(*) AS void_count
       FROM order_events oe
       LEFT JOIN orders o ON o.id = oe.order_id AND o.tenant_id = oe.tenant_id
      WHERE oe.tenant_id = ? AND oe.event_type IN ('order.voided','order_item.voided')
        AND o.business_date = ?${outletFilter}`,
    outlet_id === null || outlet_id === undefined
      ? [tenantId, business_date]
      : [tenantId, business_date, outlet_id]
  );

  const refunds = await queryOne(
    `SELECT COUNT(*) AS refund_count, COALESCE(SUM(r.amount), 0) AS refund_total
       FROM payment_refunds r
       JOIN payments p ON p.id = r.payment_id AND p.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.status = 'completed'
        AND DATE(p.created_at) = ?`,
    [tenantId, business_date]
  );

  const cashSession = await queryOne(
    `SELECT id, username, opened_at, closed_at, expected_amount, actual_amount, variance_amount
       FROM cash_sessions
      WHERE tenant_id = ? AND status = 'closed' AND DATE(opened_at) = ?
      ORDER BY id DESC LIMIT 1`,
    [tenantId, business_date]
  );

  const gross = Number(invoiceTotals?.gross_total || 0);
  const paid = Number(invoiceTotals?.paid_total || 0);

  return {
    business_date,
    outlet_id,
    invoices: {
      count: Number(invoiceTotals?.invoice_count || 0),
      sub_total: Number(invoiceTotals?.sub_total || 0),
      tax_total: Number(invoiceTotals?.tax_total || 0),
      discount_total: Number(invoiceTotals?.discount_total || 0),
      tip_total: Number(invoiceTotals?.tip_total || 0),
      service_charge_total: Number(invoiceTotals?.service_charge_total || 0),
      gross_total: gross,
      paid_total: paid,
      outstanding_total: Math.round((gross - paid) * 100) / 100,
    },
    orders: { count: Number(orderTotals?.order_count || 0) },
    credits: {
      count: Number(creditNotes?.credit_note_count || 0),
      total: Number(creditNotes?.credit_total || 0),
    },
    discounts: {
      count: Number(discounts?.discount_count || 0),
      total: Number(discounts?.discount_total || 0),
    },
    refunds: {
      count: Number(refunds?.refund_count || 0),
      total: Number(refunds?.refund_total || 0),
    },
    voids: { count: Number(voids?.void_count || 0) },
    payment_mix: paymentMix.map((row) => ({
      method_type: row.method_type,
      gateway: row.gateway,
      payment_count: Number(row.payment_count || 0),
      total_amount: Number(row.total_amount || 0),
      total_tip: Number(row.total_tip || 0),
    })),
    cash_session: cashSession || null,
  };
};

/**
 * Close the business day and store the Z-report.
 */
exports.closeBusinessDayDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const {
    outlet_id = null,
    business_date = null,
    actual_cash = null,
    variance_reason = null,
    username = null,
    at = null,
  } = payload;

  const resolved = business_date
    ? { business_date }
    : await getBusinessDate(tenantId, outlet_id, at || new Date());

  const result = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM business_days
        WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR outlet_id IS NULL)
        LIMIT 1`,
        [tenantId, resolved.business_date, outlet_id]
      );
    const businessDay = rows[0];

    if (businessDay && businessDay.status === "closed") {
      throw AppError.conflict(
        "BUSINESS_DAY_ALREADY_CLOSED",
        `The business day ${resolved.business_date} is already closed`
      );
    }

    /* the summary is computed on the pool (read only) */
    const summary = await exports.getDaySummaryDB(tenantId, {
      outlet_id,
      business_date: resolved.business_date,
    });

    if (actual_cash !== null && actual_cash !== undefined) {
      const expectedCash =
        Number(
          summary.payment_mix
            .filter((row) => row.method_type === "cash")
            .reduce((acc, row) => acc + row.total_amount, 0)
        ) || 0;
      summary.cash_reconciliation = {
        expected: Math.round(expectedCash * 100) / 100,
        actual: Number(actual_cash),
        variance: Math.round((Number(actual_cash) - expectedCash) * 100) / 100,
        reason: variance_reason,
      };
    }

    if (businessDay) {
      await conn.query(
        `UPDATE business_days
            SET status = 'closed', closed_at = NOW(), closed_by = ?, summary = ?
          WHERE id = ? AND tenant_id = ?`,
        [username, JSON.stringify(summary), businessDay.id, tenantId]
      );
    } else {
      await conn.query(
        `INSERT INTO business_days
           (tenant_id, outlet_id, business_date, status, opened_at, opened_by, closed_at, closed_by, summary)
         VALUES (?, ?, ?, 'closed', NOW(), ?, NOW(), ?, ?)`,
        [tenantId, outlet_id, resolved.business_date, username, username, JSON.stringify(summary)]
      );
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, event_type, actor, reason, after_data)
       VALUES (?, 'business_day.closed', ?, ?, ?)`,
      [tenantId, username, `closed ${resolved.business_date}`, JSON.stringify(summary)]
    );

    return { business_date: resolved.business_date, summary };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "business_day",
        entity_id: result.business_date,
        summary: `Business day ${result.business_date} closed`,
        after: result.summary.invoices,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("business_day.closed", {
    tenant_id: tenantId,
    business_date: result.business_date,
    summary: result.summary.invoices,
  });

  return result;
};

exports.getBusinessDayStatusDB = async (tenantId, params = {}) => {
  const { queryOne } = pool();
  const { outlet_id = null, business_date } = params;
  const row = await queryOne(
    `SELECT * FROM business_days
      WHERE tenant_id = ? AND business_date = ? AND (outlet_id = ? OR outlet_id IS NULL)
      LIMIT 1`,
    [tenantId, business_date, outlet_id]
  );
  return row || { business_date, status: "open", summary: null };
};
