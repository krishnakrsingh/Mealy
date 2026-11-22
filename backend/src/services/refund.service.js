/**
 * Refunds and credit notes.
 *
 * Workflow: `requested` -> `approved` -> `completed` (or `rejected` / `failed`).
 *
 * Completing a refund:
 *   - reverses the inventory deduction of the sold items
 *   - updates the invoice status (refunded / partially_paid)
 *   - issues a credit note (an invoice with `is_credit_note = 1`)
 *   - writes an `order_events` row and an `audit_logs` row
 *
 * A refund that was only REQUESTED or APPROVED never moves money: the payment
 * keeps its captured amount until the refund is completed.
 */

const { AppError } = require("../utils/errors");
const { restoreStockForItems } = require("./void.service");
const { PAYMENT_STATUS } = require("./payment_provider.service");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so this module stays
 * importable without a database.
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

let _paymentService = null;
function paymentService() {
  if (!_paymentService) _paymentService = require("./payment.service");
  return _paymentService;
}

const REFUND_STATUSES = Object.freeze([
  "requested",
  "approved",
  "rejected",
  "processing",
  "completed",
  "failed",
]);

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

exports.getRefundsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["r.tenant_id = ?"];
  const params = [tenantId];
  if (filters.status) {
    where.push("r.status = ?");
    params.push(filters.status);
  }
  if (filters.payment_id) {
    where.push("r.payment_id = ?");
    params.push(filters.payment_id);
  }
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  return query(
    `SELECT r.*, p.amount AS payment_amount, p.status AS payment_status, p.method_type,
            p.gateway, p.invoice_id, p.order_id, pm.title AS payment_method_title
       FROM payment_refunds r
       JOIN payments p ON p.id = r.payment_id AND p.tenant_id = r.tenant_id
       LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY r.id DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
};

exports.getRefundDB = async (tenantId, refundId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT r.*, p.amount AS payment_amount, p.status AS payment_status, p.method_type, p.gateway
       FROM payment_refunds r
       JOIN payments p ON p.id = r.payment_id AND p.tenant_id = r.tenant_id
      WHERE r.id = ? AND r.tenant_id = ?`,
    [refundId, tenantId]
  );
  if (!row) throw AppError.notFound("REFUND_NOT_FOUND", "Refund not found");
  return row;
};

/* -------------------------------------------------------------------------- */
/* Request                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Request a refund.
 */
exports.requestRefundDB = async (tenantId, paymentId, payload = {}) => {
  const { withTransaction } = pool();
  const { amount_minor = null, reason = null, username = null, client_request_id = null } = payload;

  const result = await withTransaction(async (conn) => {
    const locked = await lockRows(
      conn,
      `SELECT * FROM payments WHERE id = ? AND tenant_id = ?`,
      [paymentId, tenantId]
    );
    const payment = locked[0];
    if (!payment) throw AppError.notFound("PAYMENT_NOT_FOUND", "Payment not found");

    if (![PAYMENT_STATUS.CAPTURED, PAYMENT_STATUS.SETTLED, PAYMENT_STATUS.PARTIALLY_REFUNDED].includes(payment.status)) {
      throw AppError.conflict(
        "PAYMENT_NOT_REFUNDABLE",
        `A payment with status "${payment.status}" cannot be refunded`
      );
    }

    const paid = Math.round(Number(payment.amount || 0) * 100);
    const alreadyRefunded = Math.round(Number(payment.refunded_amount || 0) * 100);
    const refundable = paid - alreadyRefunded;
    if (refundable <= 0) {
      throw AppError.conflict("PAYMENT_FULLY_REFUNDED", "This payment has already been fully refunded");
    }

    const amount = amount_minor === null || amount_minor === undefined ? refundable : Math.round(Number(amount_minor));
    if (amount <= 0) throw AppError.badRequest("INVALID_AMOUNT", "The refund amount must be greater than zero");
    if (amount > refundable) {
      throw AppError.badRequest(
        "REFUND_EXCEEDS_PAYMENT",
        `The refund amount cannot exceed ${(refundable / 100).toFixed(2)}`
      );
    }

    /* Idempotency on the client request id, scoped to THIS payment. The same
       client_request_id reused on a different payment must not collide: without
       the payment_id predicate that request would silently return another
       payment's refund and perform no refund at all. */
    if (client_request_id) {
      const [existing] = await conn.query(
        `SELECT * FROM payment_refunds WHERE tenant_id = ? AND gateway_refund_id = ? AND payment_id = ?`,
        [tenantId, client_request_id, paymentId]
      );
      if (existing.length) return { refund: existing[0], idempotent: true };
    }

    let ins;
    try {
      [ins] = await conn.query(
        `INSERT INTO payment_refunds (payment_id, tenant_id, amount, reason, status, requested_by, gateway_refund_id)
         VALUES (?, ?, ?, ?, 'requested', ?, ?)`,
        [paymentId, tenantId, amount / 100, reason, username, client_request_id]
      );
    } catch (error) {
      /* A concurrent request with the same (tenant, payment, client_request_id)
         may have inserted first. The UNIQUE key keeps that safe; return the
         winner's row as an idempotent hit rather than surfacing an error. */
      if (error && error.code === "ER_DUP_ENTRY" && client_request_id) {
        const [dup] = await conn.query(
          `SELECT * FROM payment_refunds WHERE tenant_id = ? AND gateway_refund_id = ? AND payment_id = ?`,
          [tenantId, client_request_id, paymentId]
        );
        if (dup.length) return { refund: dup[0], idempotent: true };
      }
      throw error;
    }
    const [refundRows] = await conn.query(
      `SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`,
      [ins.insertId, tenantId]
    );

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, after_data)
       VALUES (?, ?, ?, 'refund.requested', ?, ?, ?)`,
      [
        tenantId,
        payment.order_id,
        payment.invoice_id,
        username,
        reason,
        JSON.stringify({ refund_id: ins.insertId, amount_minor: amount }),
      ]
    );

    return { refund: refundRows[0], idempotent: false };
  });

  if (!result.idempotent) {
    events().emit("refund.requested", {
      tenant_id: tenantId,
      refund_id: result.refund.id,
      payment_id: paymentId,
      amount_minor: Math.round(Number(result.refund.amount || 0) * 100),
    });
  }

  return result;
};

/* -------------------------------------------------------------------------- */
/* Approve / reject                                                            */
/* -------------------------------------------------------------------------- */

exports.approveRefundDB = async (tenantId, refundId, payload = {}) => {
  const { withTransaction } = pool();
  const { username = null } = payload;

  const refund = await withTransaction(async (conn) => {
    const locked = await lockRows(
      conn,
      `SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`,
      [refundId, tenantId]
    );
    const row = locked[0];
    if (!row) throw AppError.notFound("REFUND_NOT_FOUND", "Refund not found");
    if (row.status !== "requested") {
      throw AppError.conflict("REFUND_NOT_PENDING", `The refund is already ${row.status}`);
    }

    await conn.query(
      `UPDATE payment_refunds SET status = 'approved', approved_by = ?, approved_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [username, refundId, tenantId]
    );

    const [updated] = await conn.query(`SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`, [
      refundId,
      tenantId,
    ]);
    return updated;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.APPROVAL,
        entity: "payment_refund",
        entity_id: refundId,
        summary: `Approved refund #${refundId}`,
        before: { status: "requested" },
        after: { status: "approved" },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("refund.approved", { tenant_id: tenantId, refund_id: refundId });
  return refund;
};

exports.rejectRefundDB = async (tenantId, refundId, payload = {}) => {
  const { withTransaction } = pool();
  const { username = null, reason = null } = payload;

  const refund = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`,
      [refundId, tenantId]
    );
    const row = rows[0];
    if (!row) throw AppError.notFound("REFUND_NOT_FOUND", "Refund not found");
    if (!["requested", "approved"].includes(row.status)) {
      throw AppError.conflict("REFUND_NOT_PENDING", `The refund is already ${row.status}`);
    }

    await conn.query(
      `UPDATE payment_refunds SET status = 'rejected', reason = COALESCE(?, reason), approved_by = ?, approved_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [reason, username, refundId, tenantId]
    );

    const [updated] = await conn.query(`SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`, [
      refundId,
      tenantId,
    ]);
    return updated;
  });

  events().emit("refund.rejected", { tenant_id: tenantId, refund_id: refundId, reason });
  return refund;
};

/* -------------------------------------------------------------------------- */
/* Complete                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Allocate the next invoice id (the `invoices` table has no auto increment).
 */
async function allocateInvoiceId(conn, tenantId) {
  const seqRows = await lockRows(
    conn,
    `SELECT sequence_no FROM invoice_sequences WHERE tenant_id = ? LIMIT 1`,
    [tenantId]
  );
  const [maxRows] = await conn.query(
    `SELECT COALESCE(MAX(id), 0) AS max_id FROM invoices WHERE tenant_id = ?`,
    [tenantId]
  );
  const next =
    Math.max(Number(seqRows[0]?.sequence_no || 0), Number(maxRows[0]?.max_id || 0)) + 1;
  await conn.query(
    `INSERT INTO invoice_sequences (tenant_id, sequence_no) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE sequence_no = VALUES(sequence_no)`,
    [tenantId, next]
  );
  return next;
}

/**
 * Complete an approved refund: the money goes back, the stock comes back, the
 * invoice is updated and a credit note is issued.
 */
exports.completeRefundDB = async (tenantId, refundId, payload = {}) => {
  const { withTransaction } = pool();
  const { username = null } = payload;

  /* ---------------------------------------------------------------------- */
  /* Phase 1 — validate and claim the refund as `processing`, then COMMIT.   */
  /* No external gateway call is made inside this transaction.               */
  /* ---------------------------------------------------------------------- */
  const claimed = await withTransaction(async (conn) => {
    const locked = await lockRows(
      conn,
      `SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`,
      [refundId, tenantId]
    );
    const refund = locked[0];
    if (!refund) throw AppError.notFound("REFUND_NOT_FOUND", "Refund not found");
    if (refund.status === "completed") {
      return { refund, idempotent: true };
    }
    if (refund.status !== "approved" && refund.status !== "processing") {
      throw AppError.conflict(
        "REFUND_NOT_APPROVED",
        `The refund must be approved before it can be completed (current status: ${refund.status})`
      );
    }

    const lockedPayments = await lockRows(
      conn,
      `SELECT * FROM payments WHERE id = ? AND tenant_id = ?`,
      [refund.payment_id, tenantId]
    );
    const payment = lockedPayments[0];
    if (!payment) throw AppError.notFound("PAYMENT_NOT_FOUND", "Payment not found");

    const amount = Math.round(Number(refund.amount || 0) * 100);
    const paid = Math.round(Number(payment.amount || 0) * 100);
    const alreadyRefunded = Math.round(Number(payment.refunded_amount || 0) * 100);
    if (alreadyRefunded + amount > paid) {
      throw AppError.badRequest(
        "REFUND_EXCEEDS_PAYMENT",
        "The refund would exceed the amount that was paid"
      );
    }

    /* Claim the refund before any money moves so a crash can be resumed. */
    await conn.query(
      `UPDATE payment_refunds SET status = 'processing' WHERE id = ? AND tenant_id = ?`,
      [refundId, tenantId]
    );

    return {
      gatewayPaymentId: payment.gateway_payment_id,
      gateway: payment.gateway,
      methodType: payment.method_type,
      existingGatewayRefundId: refund.gateway_refund_id,
      needsGateway: !!(payment.gateway && payment.gateway !== "none" && payment.method_type !== "cash"),
      amount,
      idempotent: false,
    };
  });

  if (claimed.idempotent) {
    return { refund: claimed.refund, idempotent: true };
  }

  /* ---------------------------------------------------------------------- */
  /* Phase 2 — call the gateway OUTSIDE any transaction with a deterministic */
  /* idempotency key, then persist the gateway id immediately so a crash can */
  /* be resumed without charging the customer again.                         */
  /* ---------------------------------------------------------------------- */
  let gatewayRefundId = claimed.existingGatewayRefundId || null;
  if (claimed.needsGateway && !gatewayRefundId) {
    const provider = await paymentService().resolveProvider(tenantId, {
      gateway: claimed.gateway,
      gateway_mode: "live",
    });
    try {
      const gatewayResult = await provider.refund(
        claimed.gatewayPaymentId,
        claimed.amount,
        { idempotencyKey: `refund:${refundId}` }
      );
      gatewayRefundId =
        gatewayResult?.refundId ??
        gatewayResult?.gatewayRefundId ??
        gatewayResult?.raw?.id ??
        null;
    } catch (error) {
      await withTransaction(async (conn) => {
        await conn.query(
          `UPDATE payment_refunds SET status = 'failed' WHERE id = ? AND tenant_id = ?`,
          [refundId, tenantId]
        );
      });
      throw AppError.badRequest(
        "GATEWAY_REFUND_FAILED",
        `The gateway refused the refund: ${error.message}`
      );
    }

    if (gatewayRefundId) {
      await withTransaction(async (conn) => {
        await conn.query(
          `UPDATE payment_refunds SET gateway_refund_id = ? WHERE id = ? AND tenant_id = ?`,
          [gatewayRefundId, refundId, tenantId]
        );
      });
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Phase 3 — finalise the ledger in a NEW short transaction, re-reading    */
  /* rows with FOR UPDATE. No external calls happen in this transaction.     */
  /* ---------------------------------------------------------------------- */
  const result = await withTransaction(async (conn) => {
    const locked = await lockRows(
      conn,
      `SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`,
      [refundId, tenantId]
    );
    const refund = locked[0];
    if (!refund) throw AppError.notFound("REFUND_NOT_FOUND", "Refund not found");
    if (refund.status === "completed") {
      return { refund, idempotent: true };
    }
    if (refund.status !== "approved" && refund.status !== "processing") {
      throw AppError.conflict(
        "REFUND_NOT_APPROVED",
        `The refund must be approved before it can be completed (current status: ${refund.status})`
      );
    }

    const lockedPayments = await lockRows(
      conn,
      `SELECT * FROM payments WHERE id = ? AND tenant_id = ?`,
      [refund.payment_id, tenantId]
    );
    const payment = lockedPayments[0];
    if (!payment) throw AppError.notFound("PAYMENT_NOT_FOUND", "Payment not found");

    const amount = Math.round(Number(refund.amount || 0) * 100);
    const paid = Math.round(Number(payment.amount || 0) * 100);
    const alreadyRefunded = Math.round(Number(payment.refunded_amount || 0) * 100);
    if (alreadyRefunded + amount > paid) {
      throw AppError.badRequest(
        "REFUND_EXCEEDS_PAYMENT",
        "The refund would exceed the amount that was paid"
      );
    }

    /* The gateway refund (if any) was executed in phase 2, outside any
       transaction. `gatewayRefundId` reaches here from that phase via the
       closure above; no external call happens inside this transaction. */

    const newRefunded = alreadyRefunded + amount;
    const fullyRefunded = newRefunded >= paid;

    await conn.query(
      `UPDATE payments SET refunded_amount = ?, status = ? WHERE id = ? AND tenant_id = ?`,
      [
        newRefunded / 100,
        fullyRefunded ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.PARTIALLY_REFUNDED,
        payment.id,
        tenantId,
      ]
    );

    await conn.query(
      `UPDATE payment_refunds
          SET status = 'completed', completed_at = NOW(), gateway_refund_id = COALESCE(?, gateway_refund_id)
        WHERE id = ? AND tenant_id = ?`,
      [gatewayRefundId, refundId, tenantId]
    );

    /* Restore the stock of the sold items — proportionally for a partial
       refund. A partial refund used to restore ALL stock, which overstates
       the remaining sale; the restored quantity is now the refund fraction
       (amount / amount paid) of each line, so successive partial refunds
       sum to a full restore when the payment is fully refunded. */
    let movements = [];
    if (payment.invoice_id) {
      const [itemRows] = await conn.query(
        `SELECT oi.* FROM order_items oi
           JOIN orders o ON o.id = oi.order_id AND o.tenant_id = oi.tenant_id
          WHERE o.invoice_id = ? AND oi.tenant_id = ? AND oi.status <> 'voided'`,
        [payment.invoice_id, tenantId]
      );
      const fraction = paid > 0 ? Math.min(amount / paid, 1) : 1;
      const restoreRows =
        fraction >= 1
          ? itemRows
          : itemRows.map((row) => ({
              ...row,
              quantity: Number(row.quantity || 0) * fraction,
              })) .filter((row) => Number(row.quantity) > 0);
      movements = await restoreStockForItems(conn, tenantId, restoreRows, {
        note: `Refund #${refundId} of invoice #${payment.invoice_id}`,
        username,
      });
    }

    /* update the invoice */
    let creditNote = null;
    if (payment.invoice_id) {
      const lockedInvoices = await lockRows(
        conn,
        `SELECT * FROM invoices WHERE id = ? AND tenant_id = ?`,
        [payment.invoice_id, tenantId]
      );
      const invoice = lockedInvoices[0];
      if (invoice) {
        const [paidRows] = await conn.query(
          `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments
            WHERE invoice_id = ? AND tenant_id = ? AND status IN ('captured','settled','authorized')`,
          [payment.invoice_id, tenantId]
        );
        const remaining = Math.round(Number(paidRows[0]?.paid || 0) * 100);
        const total = Math.round(Number(invoice.total || 0) * 100);
        const status = remaining <= 0 ? "refunded" : "partially_paid";
        await conn.query(
          `UPDATE invoices SET paid_amount = ?, status = ? WHERE id = ? AND tenant_id = ?`,
          [remaining / 100, status, invoice.id, tenantId]
        );

        /* issue the credit note */
        const creditId = await allocateInvoiceId(conn, tenantId);
        const [creditIns] = await conn.query(
          `INSERT INTO invoices
             (id, sub_total, tax_total, service_charge_total, total, tenant_id, payment_type_id, created_by,
              outlet_id, discount_total, tip_total, rounding_amount, business_date, status, paid_amount,
              parent_invoice_id, notes, bill_number, is_credit_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?, 1)`,
          [
            creditId,
            -(amount / 100),
            0,
            0,
            -(amount / 100),
            tenantId,
            invoice.payment_type_id,
            username,
            invoice.outlet_id,
            0,
            0,
            0,
            invoice.business_date,
            invoice.id,
            `Credit note for refund #${refundId} of invoice #${invoice.id}`,
            `${invoice.bill_number || invoice.id}/CN${refundId}`,
          ]
        );
        creditNote = creditIns.insertId;
      }
    }

    if (payment.order_id) {
      const [orderRows] = await conn.query(
        `SELECT oi.id FROM order_items oi WHERE oi.order_id = ? AND oi.tenant_id = ?`,
        [payment.order_id, tenantId]
      );
      void orderRows;
      await conn.query(
        `UPDATE orders SET payment_status = 'refunded' WHERE id = ? AND tenant_id = ? AND payment_status IN ('paid','partial')`,
        [payment.order_id, tenantId]
      );
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, reason, after_data)
       VALUES (?, ?, ?, 'payment.refunded', ?, ?, ?)`,
      [
        tenantId,
        payment.order_id,
        payment.invoice_id,
        username,
        refund.reason,
        JSON.stringify({
          refund_id: refundId,
          amount_minor: amount,
          credit_note_id: creditNote,
          stock_restored: movements.length,
        }),
      ]
    );

    const [updated] = await conn.query(`SELECT * FROM payment_refunds WHERE id = ? AND tenant_id = ?`, [
      refundId,
      tenantId,
    ]);

    return { refund: updated, payment, credit_note_id: creditNote, movements, idempotent: false };
  });

  if (!result.idempotent) {
    try {
      await audit().record(
        {
          action: audit().ACTIONS.REFUND,
          entity: "payment_refund",
          entity_id: refundId,
          summary: `Completed refund #${refundId}`,
          before: { status: "approved" },
          after: {
            status: "completed",
            amount_minor: Math.round(Number(result.refund.amount || 0) * 100),
            credit_note_id: result.credit_note_id,
          },
        },
        { tenant_id: tenantId, username }
      );
    } catch (e) {
      /* audit must not break the operation */
    }

    events().emit("payment.refunded", {
      tenant_id: tenantId,
      refund_id: refundId,
      payment_id: result.payment.id,
      invoice_id: result.payment.invoice_id,
      amount_minor: Math.round(Number(result.refund.amount || 0) * 100),
      credit_note_id: result.credit_note_id,
    });
  }

  return result;
};

exports.allocateInvoiceId = allocateInvoiceId;
exports.REFUND_STATUSES = REFUND_STATUSES;
