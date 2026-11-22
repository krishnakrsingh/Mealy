/**
 * Payments.
 *
 * A single invoice can be paid with several payments (split tender). The
 * legacy `invoices.payment_type_id` column is kept in sync for backward
 * compatibility, but the `payments` table is the source of truth.
 *
 * RULES
 *   - every amount is an integer number of minor units
 *   - every create is idempotent (Idempotency-Key header / client_request_id)
 *   - every create runs in a transaction and locks the invoice row
 *   - a payment that was only `initiated` is NEVER reported as settled
 */

const { AppError } = require("../utils/errors");
const {
  PAYMENT_STATUS,
  CAPTURED_STATUSES,
  SETTLED_STATUSES,
  getProvider,
  hmacSha256,
  safeEqual,
  isFresh,
} = require("./payment_provider.service");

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

let _crypto = null;
function credentialCrypto() {
  if (!_crypto) _crypto = require("../utils/crypto");
  return _crypto;
}

const METHOD_TYPES = Object.freeze([
  "cash",
  "card",
  "upi",
  "netbanking",
  "wallet",
  "gift_card",
  "credit",
  "online",
  "aggregator",
  "other",
]);

/* -------------------------------------------------------------------------- */
/* Payment methods                                                             */
/* -------------------------------------------------------------------------- */

exports.getPaymentMethodsDB = async (tenantId, includeInactive = false) => {
  const { query } = pool();
  const filter = includeInactive ? "" : " AND is_active = 1";
  return query(
    `SELECT * FROM payment_methods WHERE tenant_id = ?${filter} ORDER BY sort_order ASC, id ASC`,
    [tenantId]
  );
};

exports.getPaymentMethodDB = async (tenantId, methodId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM payment_methods WHERE id = ? AND tenant_id = ?`,
    [methodId, tenantId]
  );
  if (!row) throw AppError.notFound("PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
  return row;
};

exports.savePaymentMethodDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    title,
    code,
    method_type = "cash",
    gateway = null,
    gateway_mode = "sandbox",
    icon = null,
    is_active = true,
    is_refundable = true,
    allow_partial = true,
    sort_order = 100,
    legacy_payment_type_id = null,
  } = payload || {};

  if (!title) throw AppError.badRequest("VALIDATION_ERROR", "title is required");
  if (!code) throw AppError.badRequest("VALIDATION_ERROR", "code is required");
  if (!METHOD_TYPES.includes(method_type)) {
    throw AppError.badRequest("VALIDATION_ERROR", `method_type must be one of ${METHOD_TYPES.join(", ")}`);
  }

  if (id) {
    await query(
      `UPDATE payment_methods SET title = ?, code = ?, method_type = ?, gateway = ?, gateway_mode = ?,
              icon = ?, is_active = ?, is_refundable = ?, allow_partial = ?, sort_order = ?,
              legacy_payment_type_id = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        title,
        code,
        method_type,
        gateway,
        gateway_mode,
        icon,
        is_active ? 1 : 0,
        is_refundable ? 1 : 0,
        allow_partial ? 1 : 0,
        sort_order,
        legacy_payment_type_id,
        id,
        tenantId,
      ]
    );
    return id;
  }

  const rows = await query(
    `INSERT INTO payment_methods
       (tenant_id, title, code, method_type, gateway, gateway_mode, icon, is_active,
        is_refundable, allow_partial, sort_order, legacy_payment_type_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      title,
      code,
      method_type,
      gateway,
      gateway_mode,
      icon,
      is_active ? 1 : 0,
      is_refundable ? 1 : 0,
      allow_partial ? 1 : 0,
      sort_order,
      legacy_payment_type_id,
    ]
  );
  return rows.insertId;
};

exports.deletePaymentMethodDB = async (tenantId, methodId) => {
  const { query, queryOne } = pool();
  const used = await queryOne(
    `SELECT COUNT(*) AS total FROM payments WHERE tenant_id = ? AND payment_method_id = ?`,
    [tenantId, methodId]
  );
  if (Number(used?.total || 0) > 0) {
    throw AppError.conflict(
      "PAYMENT_METHOD_IN_USE",
      "This payment method already has payments and cannot be deleted. Deactivate it instead."
    );
  }
  await query(`DELETE FROM payment_methods WHERE id = ? AND tenant_id = ?`, [methodId, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* Gateway credentials (BYOK, encrypted)                                        */
/* -------------------------------------------------------------------------- */

/**
 * Read the decrypted credentials of a gateway. NEVER expose the result to the
 * browser — only the `configured` / `mode` metadata.
 */
exports.getGatewayCredentialsDB = async (tenantId, gateway) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT * FROM gateway_credentials WHERE tenant_id = ? AND gateway = ?`,
    [tenantId, gateway]
  );
  if (!row || !row.credentials) return null;
  try {
    const decrypted = credentialCrypto().decrypt(JSON.parse(row.credentials));
    return {
      id: row.id,
      gateway: row.gateway,
      mode: row.mode,
      is_active: row.is_active,
      credentials: decrypted,
    };
  } catch (error) {
    console.error("[payments] could not decrypt gateway credentials:", error.message);
    return null;
  }
};

/** Metadata only — no secrets. */
exports.getGatewayCredentialsMetaDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT id, gateway, mode, is_active, last_verified_at, created_at, updated_at,
            CASE WHEN credentials IS NULL OR credentials = '' THEN 0 ELSE 1 END AS configured
       FROM gateway_credentials WHERE tenant_id = ? ORDER BY gateway ASC`,
    [tenantId]
  );
};

exports.saveGatewayCredentialsDB = async (tenantId, gateway, credentials, mode = "sandbox") => {
  const { query, queryOne } = pool();
  if (!gateway) throw AppError.badRequest("VALIDATION_ERROR", "gateway is required");
  if (!credentialCrypto().isConfigured()) {
    throw AppError.internal(
      "CREDENTIAL_ENCRYPTION_NOT_CONFIGURED",
      "CREDENTIAL_ENCRYPTION_KEY is not configured on the server"
    );
  }
  const encrypted = credentialCrypto().encrypt(JSON.stringify(credentials || {}));
  const payload = JSON.stringify(encrypted);

  const existing = await queryOne(
    `SELECT id FROM gateway_credentials WHERE tenant_id = ? AND gateway = ?`,
    [tenantId, gateway]
  );
  if (existing) {
    await query(
      `UPDATE gateway_credentials SET credentials = ?, mode = ?, is_active = 1, updated_at = NOW() WHERE id = ? AND tenant_id = ?`,
      [payload, mode, existing.id, tenantId]
    );
    return existing.id;
  }
  const rows = await query(
    `INSERT INTO gateway_credentials (tenant_id, gateway, credentials, mode, is_active) VALUES (?, ?, ?, ?, 1)`,
    [tenantId, gateway, payload, mode]
  );
  return rows.insertId;
};

exports.deleteGatewayCredentialsDB = async (tenantId, gateway) => {
  const { query } = pool();
  await query(`DELETE FROM gateway_credentials WHERE tenant_id = ? AND gateway = ?`, [tenantId, gateway]);
  return true;
};

/**
 * Build the provider for a payment method. Falls back to the sandbox provider
 * when the gateway has no credentials — the payment then simply stays
 * `initiated` until it is confirmed by the gateway.
 */
exports.resolveProvider = async (tenantId, paymentMethod, options = {}) => {
  const gateway = paymentMethod?.gateway;
  if (!gateway || gateway === "none") {
    return getProvider("sandbox", { mode: "sandbox" });
  }
  const record = await exports.getGatewayCredentialsDB(tenantId, gateway);
  if (!record) {
    throw AppError.badRequest(
      "GATEWAY_CREDENTIALS_MISSING",
      `No credentials configured for gateway "${gateway}"`
    );
  }
  return getProvider(gateway, {
    mode: record.mode || paymentMethod.gateway_mode || "sandbox",
    credentials: record.credentials,
    ...options,
  });
};

/* -------------------------------------------------------------------------- */
/* Legacy payment type mapping                                                 */
/* -------------------------------------------------------------------------- */

async function resolveLegacyPaymentTypeId(conn, tenantId, paymentMethod) {
  if (!paymentMethod) return null;
  if (paymentMethod.legacy_payment_type_id) return paymentMethod.legacy_payment_type_id;

  const [rows] = await conn.query(
    `SELECT id FROM payment_types WHERE tenant_id = ? AND code = ? LIMIT 1`,
    [tenantId, paymentMethod.code]
  );
  if (rows[0]) return rows[0].id;

  /* create the legacy row so the old reports keep working */
  const [ins] = await conn.query(
    `INSERT INTO payment_types (title, is_active, tenant_id, icon, code, method_type, gateway, is_refundable, sort_order)
     VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    [
      paymentMethod.title,
      tenantId,
      paymentMethod.icon || null,
      paymentMethod.code,
      paymentMethod.method_type,
      paymentMethod.gateway || null,
      paymentMethod.is_refundable ? 1 : 0,
      paymentMethod.sort_order ?? 100,
    ]
  );
  return ins.insertId;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Sum the payments that count towards "money received" for an invoice.
 */
function isCountedAsPaid(status) {
  return CAPTURED_STATUSES.includes(status);
}

async function findOpenCashSession(conn, tenantId, username) {
  const [rows] = await conn.query(
    `SELECT id FROM cash_sessions
      WHERE tenant_id = ? AND username = ? AND status = 'open'
      ORDER BY id DESC LIMIT 1`,
    [tenantId, username]
  );
  return rows[0]?.id ?? null;
}

/* -------------------------------------------------------------------------- */
/* Create payment                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Record a payment against an invoice.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {number} payload.invoice_id
 * @param {number} [payload.order_id]
 * @param {number} payload.payment_method_id
 * @param {number} payload.amount_minor     amount tendered (may include the tip)
 * @param {number} [payload.tip_minor]
 * @param {number} [payload.change_minor]
 * @param {string} [payload.status]          default "captured" for cash, "initiated" for gateways
 * @param {string} [payload.idempotency_key]
 * @param {string} [payload.username]
 */
exports.createPaymentDB = async (tenantId, payload = {}) => {
  const { withTransaction } = pool();
  const {
    conn: existingConn = null,
    invoice_id = null,
    order_id = null,
    payment_method_id = null,
    amount_minor = 0,
    tip_minor = 0,
    change_minor = 0,
    status = null,
    currency = "INR",
    idempotency_key = null,
    gateway_payment_id = null,
    gateway_order_id = null,
    gateway_signature = null,
    gateway_response = null,
    failure_reason = null,
    username = null,
    cash_session_id = null,
  } = payload;

  /* tip / change are integer minor units >= 0. null/undefined/"" mean 0
     (the historical default); anything else must already be an integer —
     silently rounding 10.9 to 11 would misstate the tip. */
  function assertMinor(name, value) {
    if (value === null || value === undefined || value === "") return 0;
    const n = Number(value);
    if (!Number.isInteger(n)) {
      throw AppError.badRequest(
        "INVALID_AMOUNT",
        `${name} must be an integer number of minor units`
      );
    }
    if (n < 0) {
      throw AppError.badRequest("INVALID_AMOUNT", `${name} cannot be negative`);
    }
    return n;
  }
  const amount = assertMinor("amount_minor", amount_minor);
  const tip = assertMinor("tip_minor", tip_minor);
  const change = assertMinor("change_minor", change_minor);

  if (!invoice_id && !order_id) {
    throw AppError.badRequest("VALIDATION_ERROR", "An invoice or an order is required");
  }
  if (amount < 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "Payment amount cannot be negative");
  }
  if (amount <= 0 && tip <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "Payment amount must be greater than zero");
  }
  if (tip > amount) {
    throw AppError.badRequest(
      "TIP_EXCEEDS_AMOUNT",
      "The tip cannot exceed the payment amount"
    );
  }

  /* When a connection is supplied the caller owns the transaction. */
  const run = (fn) => (existingConn ? fn(existingConn) : withTransaction(fn));

  const result = await run(async (conn) => {
    /* idempotency */
    if (idempotency_key) {
      const existing = await lockRows(
        conn,
        `SELECT * FROM payments WHERE tenant_id = ? AND idempotency_key = ?`,
        [tenantId, idempotency_key]
      );
      if (existing.length) {
        return { payment: existing[0], idempotent: true };
      }
    }

    let invoice = null;
    if (invoice_id) {
      /* `lockRows` already returns the row list; wrapping it again made
         `invoice.id` undefined, so neither the overpayment cap nor the
         invoice total sync ever saw a real invoice. */
      const lockedRows = await lockRows(
        conn,
        `SELECT * FROM invoices WHERE id = ? AND tenant_id = ?`,
        [invoice_id, tenantId]
      );
      invoice = lockedRows[0] || null;
      if (!invoice) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");
    }

    /* the payment method */
    let paymentMethod = null;
    if (payment_method_id) {
      const [rows] = await conn.query(
        `SELECT * FROM payment_methods WHERE id = ? AND tenant_id = ?`,
        [payment_method_id, tenantId]
      );
      paymentMethod = rows[0] || null;
    }

    const methodType = paymentMethod?.method_type || "cash";
    const finalStatus =
      status ||
      (methodType === "cash" || !paymentMethod?.gateway
        ? PAYMENT_STATUS.CAPTURED
        : PAYMENT_STATUS.INITIATED);

    /* how much is still due? */
    let dueMinor = 0;
    if (invoice) {
      const [paidRows] = await conn.query(
        `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments
          WHERE invoice_id = ? AND tenant_id = ? AND status IN ('captured','settled','authorized')`,
        [invoice_id, tenantId]
      );
      const paid = Math.round(Number(paidRows[0]?.paid || 0) * 100);
      const invoiceTotal = Math.round(Number(invoice.total || 0) * 100);
      dueMinor = invoiceTotal - paid;
    }

    let finalTip = tip;
    let appliedAmount = amount - tip;
    if (appliedAmount < 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "The payment amount is invalid");
    }

    if (dueMinor > 0 && appliedAmount > dueMinor) {
      /* Overpayment on an invoice: the excess is treated as tip. This is
         unrelated to `allow_partial` (which governs whether a payment may
         be partial — see below); overpaying with a stated non-zero tip used
         to be rejected for methods with allow_partial = 0, which conflated
         two different rules. */
      const excess = appliedAmount - dueMinor;
      finalTip += excess;
      appliedAmount = dueMinor;
    }
    /* allow_partial gates PARTIAL payments only: a method that disallows it
       must settle the full amount due in one payment. */
    if (
      dueMinor > 0 &&
      appliedAmount > 0 &&
      appliedAmount < dueMinor &&
      paymentMethod?.allow_partial === 0
    ) {
      throw AppError.badRequest(
        "PARTIAL_NOT_ALLOWED",
        "This payment method does not allow partial payments"
      );
    }
    if (appliedAmount < 0) {
      throw AppError.badRequest("INVALID_AMOUNT", "The payment amount is invalid");
    }

    const legacyPaymentTypeId = await resolveLegacyPaymentTypeId(conn, tenantId, paymentMethod);
    const sessionId =
      cash_session_id ?? (methodType === "cash" ? await findOpenCashSession(conn, tenantId, username) : null);

    const [ins] = await conn.query(
      `INSERT INTO payments
         (tenant_id, invoice_id, order_id, payment_method_id, method_type, gateway, amount,
          change_amount, tip_amount, currency, status, gateway_payment_id, gateway_order_id,
          gateway_signature, gateway_response, idempotency_key, failure_reason, created_by,
          cash_session_id, paid_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        invoice_id,
        order_id,
        payment_method_id,
        methodType,
        paymentMethod?.gateway || null,
        appliedAmount / 100,
        change / 100,
        finalTip / 100,
        currency,
        finalStatus,
        gateway_payment_id,
        gateway_order_id,
        gateway_signature,
        gateway_response ? JSON.stringify(gateway_response) : null,
        idempotency_key,
        failure_reason,
        username,
        sessionId,
        appliedAmount / 100,
      ]
    );
    const paymentId = ins.insertId;

    /* keep the invoice in sync */
    if (invoice) {
      await syncInvoiceTotals(conn, tenantId, invoice.id, legacyPaymentTypeId);
    }
    if (order_id) {
      await syncOrderPaymentStatus(conn, tenantId, order_id);
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, after_data)
       VALUES (?, ?, ?, 'payment.created', ?, ?)`,
      [
        tenantId,
        order_id,
        invoice_id,
        username,
        JSON.stringify({
          payment_id: paymentId,
          amount_minor: appliedAmount,
          tip_minor: finalTip,
          status: finalStatus,
          method_type: methodType,
        }),
      ]
    );

    const [rows] = await conn.query(`SELECT * FROM payments WHERE id = ? AND tenant_id = ?`, [
      paymentId,
      tenantId,
    ]);

    return { payment: rows[0], idempotent: false };
  });

  const payment = result.payment;

  if (!result.idempotent) {
    try {
      await audit().record(
        {
          action: audit().ACTIONS.PAYMENT,
          entity: "payment",
          entity_id: payment.id,
          summary: `Payment of ${(Number(payment.amount) || 0).toFixed(2)} recorded`,
          after: {
            status: payment.status,
            amount: payment.amount,
            tip_amount: payment.tip_amount,
            invoice_id: payment.invoice_id,
          },
        },
        { tenant_id: tenantId, username }
      );
    } catch (e) {
      /* audit must not break the operation */
    }

    events().emit(
      payment.status === PAYMENT_STATUS.CAPTURED || payment.status === PAYMENT_STATUS.SETTLED
        ? "payment.captured"
        : "payment.initiated",
      {
        tenant_id: tenantId,
        payment_id: payment.id,
        invoice_id: payment.invoice_id,
        order_id: payment.order_id,
        amount_minor: Math.round(Number(payment.amount || 0) * 100),
        tip_minor: Math.round(Number(payment.tip_amount || 0) * 100),
        status: payment.status,
      }
    );
  }

  return { payment, idempotent: result.idempotent };
};

/**
 * Recompute the paid amount + status of an invoice and sync the legacy
 * `payment_type_id` column.
 */
async function syncInvoiceTotals(conn, tenantId, invoiceId, legacyPaymentTypeId = null) {
  const [rows] = await conn.query(
    `SELECT COALESCE(SUM(amount), 0) AS paid,
            COALESCE(SUM(tip_amount), 0) AS tips,
            COUNT(*) AS payment_count
       FROM payments
      WHERE invoice_id = ? AND tenant_id = ? AND status IN ('captured','settled','authorized')`,
    [invoiceId, tenantId]
  );
  const paid = Number(rows[0]?.paid || 0);
  const tips = Number(rows[0]?.tips || 0);

  const [invoiceRows] = await conn.query(
    `SELECT total, discount_total, tip_total, is_credit_note FROM invoices WHERE id = ? AND tenant_id = ?`,
    [invoiceId, tenantId]
  );
  const invoice = invoiceRows[0];
  if (!invoice) return;

  const total = Number(invoice.total || 0);
  let status = "open";
  if (paid <= 0) status = "open";
  else if (paid + 1e-9 >= total) status = "paid";
  else status = "partially_paid";

  await conn.query(
    `UPDATE invoices SET paid_amount = ?, status = ?, tip_total = ?${
      legacyPaymentTypeId ? ", payment_type_id = ?" : ""
    } WHERE id = ? AND tenant_id = ?`,
    legacyPaymentTypeId
      ? [paid, status, tips, legacyPaymentTypeId, invoiceId, tenantId]
      : [paid, status, tips, invoiceId, tenantId]
  );

  /* the orders covered by this invoice */
  const [orderRows] = await conn.query(
    `SELECT id FROM orders WHERE invoice_id = ? AND tenant_id = ?`,
    [invoiceId, tenantId]
  );
  for (const order of orderRows) {
    await syncOrderPaymentStatus(conn, tenantId, order.id);
  }
}

async function syncOrderPaymentStatus(conn, tenantId, orderId) {
  /* A payment may settle the whole invoice instead of naming one order. In
     that case every order on the invoice is settled by it, so the sum must
     include invoice-level payments — the old query only looked at
     `payments.order_id` and left those orders pending forever. */
  const [rows] = await conn.query(
    `SELECT COALESCE(SUM(p.amount), 0) AS paid
       FROM payments p
       JOIN orders o ON o.id = ? AND o.tenant_id = ?
      WHERE p.tenant_id = ?
        AND p.status IN ('captured','settled','authorized')
        AND (
          p.order_id = o.id
          OR (p.order_id IS NULL AND p.invoice_id IS NOT NULL AND p.invoice_id = o.invoice_id)
        )`,
    [orderId, tenantId, tenantId]
  );
  const paid = Number(rows[0]?.paid || 0);
  const [orderRows] = await conn.query(
    `SELECT i.total FROM orders o LEFT JOIN invoices i ON i.id = o.invoice_id AND i.tenant_id = o.tenant_id
      WHERE o.id = ? AND o.tenant_id = ?`,
    [orderId, tenantId]
  );
  const total = Number(orderRows[0]?.total || 0);
  let status = "pending";
  if (total > 0 && paid + 1e-9 >= total) status = "paid";
  else if (paid > 0) status = "partial";
  await conn.query(
    `UPDATE orders SET payment_status = ? WHERE id = ? AND tenant_id = ?`,
    [status, orderId, tenantId]
  );

  /* The verdict is returned so a caller can act on it (an order is only
     completed when it is paid). Callers that ignore it are unaffected. */
  return status;
}

exports.syncInvoiceTotals = syncInvoiceTotals;
exports.syncOrderPaymentStatus = syncOrderPaymentStatus;

/* -------------------------------------------------------------------------- */
/* Update / read payments                                                      */
/* -------------------------------------------------------------------------- */

exports.getPaymentsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["p.tenant_id = ?"];
  const params = [tenantId];
  if (filters.invoice_id) {
    where.push("p.invoice_id = ?");
    params.push(filters.invoice_id);
  }
  if (filters.order_id) {
    where.push("p.order_id = ?");
    params.push(filters.order_id);
  }
  if (filters.status) {
    where.push("p.status = ?");
    params.push(filters.status);
  }
  if (filters.method_type) {
    where.push("p.method_type = ?");
    params.push(filters.method_type);
  }
  if (filters.from) {
    where.push("p.created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("p.created_at <= ?");
    params.push(filters.to);
  }
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  return query(
    `SELECT p.*, pm.title AS payment_method_title, i.bill_number, i.total AS invoice_total
       FROM payments p
       LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id
       LEFT JOIN invoices i ON i.id = p.invoice_id AND i.tenant_id = p.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY p.id DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
};

exports.getInvoicePaymentsDB = async (tenantId, invoiceId) => {
  const { query } = pool();
  return query(
    `SELECT p.*, pm.title AS payment_method_title
       FROM payments p
       LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id
      WHERE p.invoice_id = ? AND p.tenant_id = ?
      ORDER BY p.id ASC`,
    [invoiceId, tenantId]
  );
};

exports.getPaymentDB = async (tenantId, paymentId) => {
  const { queryOne } = pool();
  const row = await queryOne(`SELECT * FROM payments WHERE id = ? AND tenant_id = ?`, [
    paymentId,
    tenantId,
  ]);
  if (!row) throw AppError.notFound("PAYMENT_NOT_FOUND", "Payment not found");
  return row;
};

/**
 * Move a payment to a new status (gateway confirmation, settlement, failure).
 */
exports.updatePaymentStatusDB = async (tenantId, paymentId, status, extra = {}) => {
  const { withTransaction } = pool();
  const {
    gateway_payment_id = null,
    gateway_order_id = null,
    gateway_signature = null,
    gateway_response = null,
    failure_reason = null,
    settled_at = null,
    username = null,
  } = extra;

  const result = await withTransaction(async (conn) => {
    const locked = await lockRows(
      conn,
      `SELECT * FROM payments WHERE id = ? AND tenant_id = ?`,
      [paymentId, tenantId]
    );
    const payment = locked[0];
    if (!payment) throw AppError.notFound("PAYMENT_NOT_FOUND", "Payment not found");

    const sets = ["status = ?"];
    const params = [status];
    if (gateway_payment_id) {
      sets.push("gateway_payment_id = ?");
      params.push(gateway_payment_id);
    }
    if (gateway_order_id) {
      sets.push("gateway_order_id = ?");
      params.push(gateway_order_id);
    }
    if (gateway_signature) {
      sets.push("gateway_signature = ?");
      params.push(gateway_signature);
    }
    if (gateway_response) {
      sets.push("gateway_response = ?");
      params.push(JSON.stringify(gateway_response));
    }
    if (failure_reason) {
      sets.push("failure_reason = ?");
      params.push(failure_reason);
    }
    if (settled_at) {
      sets.push("settled_at = ?");
      params.push(settled_at);
    }
    params.push(paymentId, tenantId);
    await conn.query(`UPDATE payments SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, params);

    if (payment.invoice_id) {
      const [methodRows] = await conn.query(
        `SELECT pm.* FROM payments p JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id WHERE p.id = ? AND p.tenant_id = ?`,
        [paymentId, tenantId]
      );
      const legacyId = await resolveLegacyPaymentTypeId(conn, tenantId, methodRows[0] || null);
      await syncInvoiceTotals(conn, tenantId, payment.invoice_id, legacyId);
    }
    if (payment.order_id) {
      await syncOrderPaymentStatus(conn, tenantId, payment.order_id);
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, before_data, after_data)
       VALUES (?, ?, ?, 'payment.status_changed', ?, ?, ?)`,
      [
        tenantId,
        payment.order_id,
        payment.invoice_id,
        username,
        JSON.stringify({ status: payment.status }),
        JSON.stringify({ status }),
      ]
    );

    const [updated] = await conn.query(`SELECT * FROM payments WHERE id = ? AND tenant_id = ?`, [
      paymentId,
      tenantId,
    ]);
    return updated;
  });

  events().emit(`payment.${result.status}`, {
    tenant_id: tenantId,
    payment_id: result.id,
    invoice_id: result.invoice_id,
    order_id: result.order_id,
    status: result.status,
    amount_minor: Math.round(Number(result.amount || 0) * 100),
  });

  return result;
};

/**
 * A gateway webhook changed a payment. Idempotent: the event id is recorded
 * in `payment_webhook_events`, so a replayed webhook is a no-op.
 */
exports.processWebhookEventDB = async (tenantId, gateway, event, rawPayload = {}) => {
  const { withTransaction } = pool();
  const eventId = event.eventId || `${gateway}:${event.gatewayPaymentId || "unknown"}:${Date.now()}`;

  const outcome = await withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM payment_webhook_events WHERE tenant_id = ? AND gateway = ? AND event_id = ?`,
      [tenantId, gateway, eventId]
    );
    if (existing.length) {
      return { duplicate: true, event_id: eventId };
    }

    await conn.query(
      `INSERT INTO payment_webhook_events (tenant_id, gateway, event_id, event_type, payload, status)
       VALUES (?, ?, ?, ?, ?, 'processing')`,
      [tenantId, gateway, eventId, event.event || "unknown", JSON.stringify(rawPayload).slice(0, 60000)]
    );

    let payment = null;
    if (event.gatewayPaymentId) {
      const locked = await lockRows(
        conn,
        `SELECT * FROM payments WHERE tenant_id = ? AND gateway = ? AND gateway_payment_id = ?`,
        [tenantId, gateway, event.gatewayPaymentId]
      );
      payment = locked[0] || null;
    }
    if (!payment && event.gatewayOrderId) {
      const locked = await lockRows(
        conn,
        `SELECT * FROM payments WHERE tenant_id = ? AND gateway = ? AND gateway_order_id = ?`,
        [tenantId, gateway, event.gatewayOrderId]
      );
      payment = locked[0] || null;
    }

    if (!payment) {
      await conn.query(
        `UPDATE payment_webhook_events SET status = 'unmatched', processed_at = NOW() WHERE tenant_id = ? AND gateway = ? AND event_id = ?`,
        [tenantId, gateway, eventId]
      );
      return { duplicate: false, unmatched: true, event_id: eventId };
    }

    const target = mapWebhookStatus(event);
    const sets = ["status = ?"];
    const params = [target];
    if (target === PAYMENT_STATUS.SETTLED) {
      sets.push("settled_at = ?");
      params.push(new Date());
    }
    params.push(payment.id, tenantId);
    await conn.query(`UPDATE payments SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, params);

    if (payment.invoice_id) {
      const [methodRows] = await conn.query(
        `SELECT pm.* FROM payments p JOIN payment_methods pm ON pm.id = p.payment_method_id AND pm.tenant_id = p.tenant_id WHERE p.id = ? AND p.tenant_id = ?`,
        [payment.id, tenantId]
      );
      const legacyId = await resolveLegacyPaymentTypeId(conn, tenantId, methodRows[0] || null);
      await syncInvoiceTotals(conn, tenantId, payment.invoice_id, legacyId);
    }
    if (payment.order_id) {
      await syncOrderPaymentStatus(conn, tenantId, payment.order_id);
    }

    await conn.query(
      `INSERT INTO order_events (tenant_id, order_id, invoice_id, event_type, actor, before_data, after_data)
       VALUES (?, ?, ?, 'payment.webhook', 'gateway', ?, ?)`,
      [
        tenantId,
        payment.order_id,
        payment.invoice_id,
        JSON.stringify({ status: payment.status }),
        JSON.stringify({ status: target, event: event.event }),
      ]
    );

    await conn.query(
      `UPDATE payment_webhook_events SET status = 'processed', processed_at = NOW() WHERE tenant_id = ? AND gateway = ? AND event_id = ?`,
      [tenantId, gateway, eventId]
    );

    return { duplicate: false, unmatched: false, event_id: eventId, payment_id: payment.id, status: target };
  });

  if (!outcome.duplicate && outcome.payment_id) {
    events().emit(`payment.${outcome.status}`, {
      tenant_id: tenantId,
      payment_id: outcome.payment_id,
      status: outcome.status,
    });
  }

  return outcome;
};

/**
 * Map a gateway event to our payment status. Only a real settlement event may
 * produce `settled`.
 */
function mapWebhookStatus(event) {
  const name = String(event?.event || "").toLowerCase();
  const entityStatus = String(event?.status || "").toLowerCase();
  if (name.includes("settled") || entityStatus === "settled") return PAYMENT_STATUS.SETTLED;
  if (name.includes("refund")) return PAYMENT_STATUS.REFUNDED;
  if (name.includes("failed")) return PAYMENT_STATUS.FAILED;
  if (name.includes("captured") || name.includes("paid") || entityStatus === "captured") {
    return PAYMENT_STATUS.CAPTURED;
  }
  if (name.includes("authorized") || entityStatus === "authorized") return PAYMENT_STATUS.AUTHORIZED;
  return PAYMENT_STATUS.INITIATED;
}

/**
 * Verify a webhook signature using the tenant credentials.
 * @returns {Promise<boolean>}
 */
exports.verifyWebhookSignature = async (tenantId, gateway, rawBody, signature, timestamp = null) => {
  const record = await exports.getGatewayCredentialsDB(tenantId, gateway);
  if (!record) return false;
  const provider = getProvider(gateway, {
    mode: record.mode,
    credentials: record.credentials,
  });
  if (typeof provider.verifyWebhookSignature !== "function") return false;
  return provider.verifyWebhookSignature({ rawBody, signature, timestamp });
};

exports.getPaymentSummaryDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.from) {
    where.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("created_at <= ?");
    params.push(filters.to);
  }
  const rows = await query(
    `SELECT method_type, gateway, status,
            COUNT(*) AS payment_count,
            COALESCE(SUM(amount), 0) AS total_amount,
            COALESCE(SUM(tip_amount), 0) AS total_tip,
            COALESCE(SUM(refunded_amount), 0) AS total_refunded
       FROM payments
      WHERE ${where.join(" AND ")}
      GROUP BY method_type, gateway, status
      ORDER BY method_type ASC`,
    params
  );
  return rows;
};

/* -------------------------------------------------------------------------- */
/* Deposits (feature 1.25/7.10 — added by B11, thin wrapper over createPayment) */
/* -------------------------------------------------------------------------- */

/**
 * Record a deposit / prepayment as a captured payment. A deposit is an
 * ordinary captured payment (so the invoice paid-amount and the cash session
 * stay in sync); the deposit ledger in `order_deposits` references it.
 *
 * @param {number} tenantId
 * @param {object} payload { invoice_id?, order_id?, amount_minor, payment_method_id?, username?, conn? }
 */
exports.recordDeposit = async (tenantId, payload = {}) => {
  const { conn = null, amount_minor = 0, ...rest } = payload;
  const result = await exports.createPaymentDB(tenantId, {
    ...rest,
    conn,
    amount_minor: Math.round(Number(amount_minor) || 0),
    status: "captured",
  });
  return result.payment;
};

exports.PAYMENT_STATUS = PAYMENT_STATUS;
exports.SETTLED_STATUSES = SETTLED_STATUSES;
exports.CAPTURED_STATUSES = CAPTURED_STATUSES;
exports.isCountedAsPaid = isCountedAsPaid;
exports.mapWebhookStatus = mapWebhookStatus;
exports.METHOD_TYPES = METHOD_TYPES;
exports.hmacSha256 = hmacSha256;
exports.safeEqual = safeEqual;
exports.isFresh = isFresh;
