/**
 * Tips.
 *
 * A tip can be:
 *   - a preset percentage of the bill
 *   - a fixed amount
 *   - derived from an overpayment (the customer hands over more than the due)
 *
 * Tips are also collected into a pool that is distributed to the staff. The
 * pool is split with `money.allocate`, so the distributed amounts always sum
 * exactly to the pool.
 */

const { AppError } = require("../utils/errors");
const { percentOf, allocate } = require("../utils/money");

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

const TIP_TYPES = Object.freeze(["percent", "amount", "overpayment"]);

/* -------------------------------------------------------------------------- */
/* Invoice tips                                                                */
/* -------------------------------------------------------------------------- */

exports.getInvoiceTipsDB = async (tenantId, invoiceId) => {
  const { query } = pool();
  return query(
    `SELECT * FROM invoice_tips WHERE tenant_id = ? AND invoice_id = ? ORDER BY id ASC`,
    [tenantId, invoiceId]
  );
};

/**
 * Add a tip to an invoice.
 *
 * @param {number} tenantId
 * @param {number} invoiceId
 * @param {object} payload { type, value, payment_id, username }
 */
exports.addTipDB = async (tenantId, invoiceId, payload = {}) => {
  const { withTransaction } = pool();
  const { type = "amount", value = 0, payment_id = null, username = null, tendered_minor = null } =
    payload;

  const result = await withTransaction(async (conn) => {
    const invoiceRows = await lockRows(
        conn,
        `SELECT * FROM invoices WHERE id = ? AND tenant_id = ?`,
        [invoiceId, tenantId]
      );
    const invoice = invoiceRows[0];
    if (!invoice) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");
    if (invoice.is_credit_note) {
      throw AppError.badRequest("INVOICE_NOT_CREDIT_NOTE", "A credit note cannot have a tip");
    }

    const total = Math.round(Number(invoice.total || 0) * 100);
    let tipMinor = 0;

    if (type === "percent") {
      const percent = Number(value) || 0;
      if (percent < 0 || percent > 100) {
        throw AppError.badRequest("VALIDATION_ERROR", "The tip percentage must be between 0 and 100");
      }
      tipMinor = percentOf(total, percent);
    } else if (type === "amount") {
      tipMinor = Math.round(Number(value) || 0);
    } else if (type === "overpayment") {
      const tendered = Math.round(Number(tendered_minor ?? value) || 0);
      const paid = await conn.query(
        `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments
          WHERE invoice_id = ? AND tenant_id = ? AND status IN ('captured','settled','authorized')`,
        [invoiceId, tenantId]
      );
      const due = total - Math.round(Number(paid[0]?.paid || 0) * 100);
      tipMinor = Math.max(0, tendered - due);
    } else {
      throw AppError.badRequest("VALIDATION_ERROR", `tip type must be one of ${TIP_TYPES.join(", ")}`);
    }

    if (tipMinor <= 0) {
      throw AppError.badRequest("INVALID_TIP_AMOUNT", "The tip amount must be greater than zero");
    }

    /* the tip is payable on top of the bill */
    const newTipTotal = Number(invoice.tip_total || 0) + tipMinor / 100;
    const newTotal = Number(invoice.total || 0) + tipMinor / 100;

    await conn.query(
      `UPDATE invoices SET tip_total = ?, total = ? WHERE id = ? AND tenant_id = ?`,
      [newTipTotal, newTotal, invoiceId, tenantId]
    );

    if (payment_id) {
      const paymentRows = await lockRows(
        conn,
        `SELECT * FROM payments WHERE id = ? AND tenant_id = ?`,
        [payment_id, tenantId]
      );
      const payment = paymentRows[0];
      if (!payment) throw AppError.notFound("PAYMENT_NOT_FOUND", "Payment not found");

      /* The tip must be booked against the payment that actually funds THIS
         invoice. Without this check a payment_id belonging to another invoice
         of the same tenant could be inflated while the tip is recorded here. */
      if (Number(payment.invoice_id) !== Number(invoiceId)) {
        throw AppError.badRequest(
          "PAYMENT_INVOICE_MISMATCH",
          "The payment does not belong to this invoice"
        );
      }

      /* Only a payment that has actually captured funds may absorb a tip. */
      if (!["captured", "settled", "authorized"].includes(payment.status)) {
        throw AppError.conflict(
          "PAYMENT_NOT_CAPTURED",
          `A payment with status "${payment.status}" cannot carry a tip`
        );
      }

      /* Belt-and-suspenders: even if the checks above are ever bypassed, the
         UPDATE can only touch a payment that funds this invoice. */
      await conn.query(
        `UPDATE payments SET tip_amount = tip_amount + ?, amount = amount + ?
          WHERE id = ? AND tenant_id = ? AND invoice_id = ?`,
        [tipMinor / 100, tipMinor / 100, payment_id, tenantId, invoiceId]
      );
    }

    const [ins] = await conn.query(
      `INSERT INTO invoice_tips (tenant_id, invoice_id, payment_id, tip_type, tip_value, tip_amount, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, invoiceId, payment_id, type, Number(value) || 0, tipMinor / 100, username]
    );

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, after_data)
       VALUES (?, ?, ?, 'tip.added', ?, ?)`,
      [
        tenantId,
        null,
        invoiceId,
        username,
        JSON.stringify({ tip_minor: tipMinor, type }),
      ]
    );

    const [tipRows] = await conn.query(`SELECT * FROM invoice_tips WHERE id = ? AND tenant_id = ?`, [
      ins.insertId,
      tenantId,
    ]);

    return { tip: tipRows[0], invoice_total_minor: Math.round(newTotal * 100) };
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.PAYMENT,
        entity: "invoice",
        entity_id: invoiceId,
        summary: `Tip added to invoice #${invoiceId}`,
        after: { tip_minor: Math.round(Number(result.tip.tip_amount || 0) * 100) },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("tip.added", {
    tenant_id: tenantId,
    invoice_id: invoiceId,
    tip_minor: Math.round(Number(result.tip.tip_amount || 0) * 100),
  });

  return result;
};

/* -------------------------------------------------------------------------- */
/* Tip pool                                                                    */
/* -------------------------------------------------------------------------- */

exports.getTipDistributionsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["td.tenant_id = ?"];
  const params = [tenantId];
  if (filters.business_date) {
    where.push("td.business_date = ?");
    params.push(filters.business_date);
  }
  if (filters.status) {
    where.push("td.status = ?");
    params.push(filters.status);
  }
  const rows = await query(
    `SELECT td.* FROM tip_distributions td WHERE ${where.join(" AND ")} ORDER BY td.id DESC LIMIT 200`,
    params
  );

  const distributions = [];
  for (const row of rows) {
    const entries = await query(
      `SELECT * FROM tip_distribution_entries WHERE tip_distribution_id = ? AND tenant_id = ? ORDER BY id ASC`,
      [row.id, tenantId]
    );
    distributions.push({ ...row, entries });
  }
  return distributions;
};

/**
 * Create a tip pool and distribute it to the staff.
 *
 * The pool is split with `money.allocate`, so the entries always sum exactly to
 * the pool total.
 *
 * @param {number} tenantId
 * @param {object} payload { business_date, shift_id, pool_minor, allocations: [{ employee_id, username, weight }] }
 */
exports.createTipDistributionDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const {
    business_date,
    shift_id = null,
    pool_minor = 0,
    allocations = [],
    username = null,
  } = payload;

  const poolTotal = Math.round(Number(pool_minor) || 0);
  if (poolTotal <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "The tip pool must be greater than zero");
  }
  if (!allocations || !allocations.length) {
    throw AppError.badRequest("VALIDATION_ERROR", "At least one allocation is required");
  }
  if (!business_date) {
    throw AppError.badRequest("VALIDATION_ERROR", "business_date is required");
  }

  const result = await withTransaction(async (conn) => {
    const [ins] = await conn.query(
      `INSERT INTO tip_distributions (tenant_id, shift_id, business_date, tip_pool_total, status, created_by)
       VALUES (?, ?, ?, ?, 'draft', ?)`,
      [tenantId, shift_id, business_date, poolTotal / 100, username]
    );
    const distributionId = ins.insertId;

    const weights = allocations.map((a) => Math.max(0, Number(a.weight ?? 1)));
    const amounts = allocate(poolTotal, weights);

    for (let i = 0; i < allocations.length; i++) {
      const allocation = allocations[i];
      await conn.query(
        `INSERT INTO tip_distribution_entries
           (tip_distribution_id, employee_id, username, amount, weight, tenant_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          distributionId,
          allocation.employee_id ?? 0,
          allocation.username ?? null,
          amounts[i] / 100,
          weights[i],
          tenantId,
        ]
      );
    }

    const [rows] = await conn.query(
      `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    const entries = await conn.query(
      `SELECT * FROM tip_distribution_entries WHERE tip_distribution_id = ? AND tenant_id = ? ORDER BY id ASC`,
      [distributionId, tenantId]
    );

    return { distribution: rows[0], entries };
  });

  events().emit("tip.distributed", {
    tenant_id: tenantId,
    // Use the id from the INSERT; a re-read can legitimately return no row
    // under a stub/transaction shim and must not turn a successful write
    // into a 500.
    distribution_id: distributionId ?? result?.distribution?.id,
    pool_minor: poolTotal,
  });

  return result;
};

exports.approveTipDistributionDB = async (tenantId, distributionId, payload = {}) => {
  const { withTransaction } = pool();
  const { username = null } = payload;

  const distribution = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`,
        [distributionId, tenantId]
      );
    const row = rows[0];
    if (!row) throw AppError.notFound("TIP_DISTRIBUTION_NOT_FOUND", "Tip distribution not found");
    if (row.status !== "draft") {
      throw AppError.conflict("TIP_DISTRIBUTION_NOT_DRAFT", `The distribution is already ${row.status}`);
    }
    await conn.query(
      `UPDATE tip_distributions SET status = 'approved' WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    const [updated] = await conn.query(`SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`, [
      distributionId,
      tenantId,
    ]);
    return updated;
  });

  events().emit("tip.distribution_approved", {
    tenant_id: tenantId,
    distribution_id: distributionId,
  });
  void username;
  return distribution;
};

exports.markTipDistributionPaidDB = async (tenantId, distributionId, payload = {}) => {
  const { withTransaction } = pool();
  const { username = null } = payload;

  const distribution = await withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`,
        [distributionId, tenantId]
      );
    const row = rows[0];
    if (!row) throw AppError.notFound("TIP_DISTRIBUTION_NOT_FOUND", "Tip distribution not found");
    if (row.status !== "approved") {
      throw AppError.conflict(
        "TIP_DISTRIBUTION_NOT_APPROVED",
        `The distribution must be approved first (current status: ${row.status})`
      );
    }
    await conn.query(
      `UPDATE tip_distributions SET status = 'paid' WHERE id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    await conn.query(
      `UPDATE tip_distribution_entries SET paid_at = NOW() WHERE tip_distribution_id = ? AND tenant_id = ?`,
      [distributionId, tenantId]
    );
    const [updated] = await conn.query(`SELECT * FROM tip_distributions WHERE id = ? AND tenant_id = ?`, [
      distributionId,
      tenantId,
    ]);
    return updated;
  });

  void username;
  return distribution;
};

exports.TIP_TYPES = TIP_TYPES;
