/**
 * Deposits / prepayments (features 1.25 + 7.10).
 *
 * A deposit is taken at booking or order time, shown on the bill, deducted
 * from the due amount and refundable. Reservation deposits are reconciled
 * when the guest's order is paid.
 *
 * The money itself is recorded through the payment service
 * (`payment.service.recordDeposit`) so the cash session and the invoice stay
 * in sync — this module only owns the deposit ledger.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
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

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/** The amount still due on a bill after its deposits (minor units). */
function computeDue(totalMinor, depositMinor) {
  const total = Math.max(0, Math.round(Number(totalMinor) || 0));
  const deposits = Math.max(0, Math.round(Number(depositMinor) || 0));
  return Math.max(0, total - deposits);
}

/**
 * Reconcile the deposits of an order at payment time.
 *
 * @param {Array} deposits  [{ id, amount, status }] — held deposits of the order
 * @param {number} paidMinor  how much was paid on the bill (minor units)
 * @returns {{ applied_ids: number[], applied_minor: number, overpaid_minor: number }}
 */
function reconcileDeposits(deposits, paidMinor) {
  /* Callers once did `rows[0]` on a mysql2 result (an array), handing us a
     single row instead of the list and silently reconciling nothing. Accept
     both shapes: a single held row is treated as a one-element list. */
  const list = deposits === null || deposits === undefined
    ? []
    : Array.isArray(deposits) ? deposits : [deposits];
  const held = list.filter((d) => String(d.status) === "held");
  const paid = Math.max(0, Math.round(Number(paidMinor) || 0));
  let appliedMinor = 0;
  const appliedIds = [];
  let budget = paid;
  for (const deposit of held) {
    const amount = Math.round(Number(deposit.amount || 0) * 100);
    if (amount <= 0) continue;
    if (budget >= amount) {
      appliedIds.push(Number(deposit.id));
      appliedMinor += amount;
      budget -= amount;
    }
  }
  return {
    applied_ids: appliedIds,
    applied_minor: appliedMinor,
    overpaid_minor: Math.max(0, paid - appliedMinor),
  };
}

/* ========================================================================== */
/* DB                                                                         */
/* ========================================================================== */

/**
 * Record a deposit on an order OR a reservation. When an invoice (or the
 * order's invoice) is known the money is recorded through the payment
 * service; otherwise only the ledger row exists until the guest's order is
 * created (reservation prepayment).
 */
exports.createDepositDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const {
    order_id = null,
    reservation_id = null,
    amount_minor = 0,
    method_type = "cash",
    payment_method_id = null,
    note = null,
  } = payload;

  const amount = Math.round(Number(amount_minor) || 0);
  if (amount <= 0) throw AppError.badRequest("VALIDATION_ERROR", "The deposit amount must be positive");
  if (!order_id && !reservation_id) {
    throw AppError.badRequest("VALIDATION_ERROR", "An order_id or a reservation_id is required");
  }

  const result = await withTransaction(async (conn) => {
    let invoiceId = null;
    if (order_id) {
      const [orderRows] = await conn.query(
        `SELECT id, invoice_id, deposit_total FROM orders WHERE id = ? AND tenant_id = ? FOR UPDATE`,
        [order_id, tenantId]
      );
      const order = orderRows[0];
      if (!order) throw AppError.notFound("ORDER_NOT_FOUND", "Order not found");
      invoiceId = order.invoice_id ?? null;
    } else {
      const [reservationRows] = await conn.query(
        `SELECT id FROM reservations WHERE id = ? AND tenant_id = ?`,
        [reservation_id, tenantId]
      );
      if (!reservationRows.length) {
        throw AppError.notFound("RESERVATION_NOT_FOUND", "Reservation not found");
      }
    }

    /* the money path: a real payment row when we have an invoice to attach to */
    let paymentId = null;
    if (invoiceId) {
      const paymentService = require("./payment.service");
      const payment = await paymentService.recordDeposit(tenantId, {
        conn,
        invoice_id: invoiceId,
        order_id,
        payment_method_id,
        amount_minor: amount,
        username,
      });
      paymentId = payment?.id ?? null;
    }

    const [ins] = await conn.query(
      `INSERT INTO order_deposits
         (tenant_id, order_id, reservation_id, invoice_id, payment_id, amount, method_type,
          status, note, received_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'held', ?, ?)`,
      [tenantId, order_id, reservation_id, invoiceId, paymentId, money.toMajor(amount), method_type, note, username]
    );

    if (order_id) {
      await conn.query(
        `UPDATE orders SET deposit_total = COALESCE(deposit_total, 0) + ? WHERE id = ? AND tenant_id = ?`,
        [money.toMajor(amount), order_id, tenantId]
      );
    }

    const [rows] = await conn.query(`SELECT * FROM order_deposits WHERE id = ? AND tenant_id = ?`, [
      ins.insertId,
      tenantId,
    ]);
    return rows[0];
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.PAYMENT,
        entity: "order_deposit",
        entity_id: result.id,
        summary: `Deposit of ${(Number(result.amount) || 0).toFixed(2)} recorded`,
        after: { order_id, reservation_id, amount: result.amount, method_type },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("deposit.recorded", {
    tenant_id: tenantId,
    deposit_id: result.id,
    order_id,
    reservation_id,
    amount_minor: amount,
  });

  return result;
};

exports.listDepositsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.order_id) {
    where.push("order_id = ?");
    params.push(Number(filters.order_id));
  }
  if (filters.reservation_id) {
    where.push("reservation_id = ?");
    params.push(Number(filters.reservation_id));
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  return query(
    `SELECT * FROM order_deposits WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`,
    params
  );
};

/**
 * Refund a held deposit.
 */
exports.refundDepositDB = async (tenantId, depositId, payload = {}, username = null) => {
  const { withTransaction, queryOne } = pool();
  const { reason = null } = payload;

  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM order_deposits WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [depositId, tenantId]
    );
    const deposit = rows[0];
    if (!deposit) throw AppError.notFound("DEPOSIT_NOT_FOUND", "Deposit not found");
    if (deposit.status !== "held") {
      throw AppError.conflict("DEPOSIT_NOT_REFUNDABLE", "Only a held deposit can be refunded");
    }

    await conn.query(
      `UPDATE order_deposits SET status = 'refunded', refunded_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [depositId, tenantId]
    );
    if (deposit.order_id) {
      await conn.query(
        `UPDATE orders SET deposit_total = GREATEST(COALESCE(deposit_total, 0) - ?, 0)
          WHERE id = ? AND tenant_id = ?`,
        [Number(deposit.amount) || 0, deposit.order_id, tenantId]
      );
    }
    if (deposit.payment_id) {
      events().emit("deposit.refund_requested", {
        tenant_id: tenantId,
        deposit_id: depositId,
        payment_id: deposit.payment_id,
        amount_minor: Math.round(Number(deposit.amount || 0) * 100),
        reason,
      });
    }

    const [updated] = await conn.query(`SELECT * FROM order_deposits WHERE id = ? AND tenant_id = ?`, [depositId, tenantId]);
    return updated[0];
  });
};

/**
 * Reconcile the deposits of an order when the guest's bill is paid: the held
 * deposits that the payment covers become `applied`. Reservation deposits are
 * linked to the order here (`reservation_id` -> first order of the guest).
 */
exports.reconcileOrderDepositsDB = async (tenantId, orderId, paidMinor = null, username = null) => {
  const { withTransaction } = pool();
  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM order_deposits WHERE tenant_id = ? AND (order_id = ?) AND status = 'held' FOR UPDATE`,
      [tenantId, orderId]
    );
    /* mysql2 returns [rows, fields]: the destructured `rows` already IS the
       array of held deposits. `rows[0]` here used to take only the first
       deposit row object, so reconcileDeposits saw a non-array and applied
       nothing. */
    const held = rows || [];

    let paid = paidMinor;
    if (paid === null || paid === undefined) {
      const [paidRows] = await conn.query(
        `SELECT COALESCE(SUM(p.amount), 0) AS paid
           FROM payments p
           JOIN orders o ON o.invoice_id = p.invoice_id AND o.tenant_id = p.tenant_id
          WHERE o.id = ? AND o.tenant_id = ? AND p.status IN ('captured','settled')`,
        [orderId, tenantId]
      );
      paid = Math.round(Number(paidRows[0]?.paid || 0) * 100);
    }

    const plan = reconcileDeposits(held, paid);
    for (const id of plan.applied_ids) {
      await conn.query(
        `UPDATE order_deposits SET status = 'applied', applied_at = NOW() WHERE id = ? AND tenant_id = ?`,
        [id, tenantId]
      );
    }

    /* reservation deposits that were never linked to an order: attach them */
    const [orderRows] = await conn.query(
      `SELECT reservation_id FROM orders WHERE id = ? AND tenant_id = ?`,
      [orderId, tenantId]
    );
    const reservationId = orderRows[0]?.reservation_id ?? null;
    if (reservationId) {
      await conn.query(
        `UPDATE order_deposits SET order_id = ? WHERE tenant_id = ? AND reservation_id = ? AND order_id IS NULL`,
        [orderId, tenantId, reservationId]
      );
    }

    events().emit("deposit.reconciled", {
      tenant_id: tenantId,
      order_id: orderId,
      applied_minor: plan.applied_minor,
      applied_count: plan.applied_ids.length,
    });

    return plan;
  });
};

exports.computeDue = computeDue;
exports.reconcileDeposits = reconcileDeposits;

/* ========================================================================== */
/* Event subscribers                                                          */
/* ========================================================================== */

/**
 * Reconcile the deposits of an order whenever a payment is captured on it:
 * the held deposits the payment covers become `applied`, and reservation
 * deposits get linked to the guest's order.
 */
function registerEventSubscribers() {
  try {
    const eventsSvc = require("./events.service");
    eventsSvc.on("payment.captured", async (payload = {}) => {
      if (!payload?.tenant_id || !payload?.order_id) return;
      try {
        await exports.reconcileOrderDepositsDB(
          payload.tenant_id,
          payload.order_id,
          Math.round(Number(payload.amount_minor) || 0),
          "system"
        );
      } catch (error) {
        /* reconciliation must not break the payment path */
      }
    }, { name: "deposit-payment-reconcile", priority: 150 });
  } catch (error) {
    /* event bus unavailable in some test contexts */
  }
}

registerEventSubscribers();
