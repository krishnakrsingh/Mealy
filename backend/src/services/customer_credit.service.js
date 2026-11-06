/**
 * Customer credit ledger.
 *
 * A restaurant may let a regular customer pay later. Every movement of that
 * credit is a row in `customer_credit_transactions`:
 *   - `issued`    — the credit was granted,
 *   - `repaid`    — the customer paid part of it back,
 *   - `adjusted`  — a correction,
 *   - `written_off` — the credit was given up.
 *
 * `checkCustomerCredit(customerPhone, amount, tenantId)` is the service the POS
 * payment path calls before it accepts a credit sale.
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

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The kinds of credit movement. */
const CREDIT_TRANSACTION_TYPES = ["issued", "repaid", "adjusted", "written_off"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The balance of a credit ledger.
 *
 * `issued` and `adjusted` (when positive) increase the debt, `repaid` and
 * `written_off` reduce it.
 *
 * @param {Array<object>} transactions
 * @returns {{balance_minor:number, limit_minor:number, issued_minor:number, repaid_minor:number}}
 */
function computeCreditBalance(transactions) {
  const list = Array.isArray(transactions) ? transactions : [];
  let balanceMinor = 0;
  let issuedMinor = 0;
  let repaidMinor = 0;
  let limitMinor = 0;

  for (const transaction of list) {
    const amount = Math.round(Number(transaction.amount_minor ?? transaction.amount) || 0);
    const type = String(transaction.transaction_type || "issued");

    if (type === "issued") {
      issuedMinor += amount;
      balanceMinor += amount;
    } else if (type === "repaid") {
      repaidMinor += amount;
      balanceMinor -= amount;
    } else if (type === "written_off") {
      balanceMinor -= amount;
    } else if (type === "adjusted") {
      balanceMinor += amount;
    }

    if (transaction.credit_limit !== undefined && transaction.credit_limit !== null) {
      limitMinor = money.toMinor(transaction.credit_limit);
    }
  }

  return { balance_minor: balanceMinor, limit_minor: limitMinor, issued_minor: issuedMinor, repaid_minor: repaidMinor };
}

/**
 * Does the customer have enough credit?
 *
 * @param {{balanceMinor:number, limitMinor:number, incomingMinor:number}} input
 * @returns {{allowed:boolean, available_minor:number, overByMinor:number, message:string}}
 */
function evaluateCredit(input = {}) {
  const balance = Math.round(Number(input.balanceMinor) || 0);
  const limit = Math.round(Number(input.limitMinor) || 0);
  const incoming = Math.round(Number(input.incomingMinor) || 0);

  const availableMinor = limit <= 0 ? 0 : Math.max(0, limit - balance);

  if (limit <= 0) {
    return {
      allowed: false,
      available_minor: 0,
      over_by_minor: incoming,
      message: "No credit limit is set for this customer",
    };
  }

  if (incoming > availableMinor) {
    return {
      allowed: false,
      available_minor: availableMinor,
      over_by_minor: incoming - availableMinor,
      message: `The customer exceeds the credit limit by ${money.format(incoming - availableMinor)}`,
    };
  }

  return {
    allowed: true,
    available_minor: availableMinor,
    over_by_minor: 0,
    message: "Within the credit limit",
  };
}

/**
 * Validate a credit transaction.
 * @param {object} payload
 */
function validateCreditTransaction(payload = {}) {
  const type = String(payload.transaction_type || "");
  if (!CREDIT_TRANSACTION_TYPES.includes(type)) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      `transaction_type must be one of ${CREDIT_TRANSACTION_TYPES.join(", ")}`
    );
  }
  if (!payload.customer_phone) {
    throw AppError.badRequest("VALIDATION_ERROR", "The customer phone is required");
  }
  if (!payload.transaction_date) {
    throw AppError.badRequest("VALIDATION_ERROR", "The transaction date is required");
  }

  const amount = payload.amount_minor !== undefined && payload.amount_minor !== null
    ? Math.round(Number(payload.amount_minor))
    : money.toMinor(payload.amount || 0);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "The credit amount must be greater than zero");
  }

  return {
    transaction_type: type,
    amount_minor: amount,
    customer_phone: String(payload.customer_phone),
    customer_id: payload.customer_id ? Number(payload.customer_id) : null,
    customer_name: payload.customer_name || null,
    credit_limit: payload.credit_limit === undefined || payload.credit_limit === null
      ? null
      : money.toMinor(payload.credit_limit),
    transaction_date: String(payload.transaction_date).slice(0, 10),
    reference: payload.reference || null,
    memo: payload.memo || null,
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The credit transactions of a customer.
 * @param {number} tenantId
 * @param {string} customerPhone
 */
exports.listCreditTransactionsDB = async (tenantId, customerPhone) => {
  const { query } = pool();
  const rows = await query(
    `SELECT * FROM customer_credit_transactions
      WHERE tenant_id = ? AND customer_phone = ?
      ORDER BY transaction_date ASC, id ASC`,
    [tenantId, customerPhone]
  );
  return rows.map((row) => ({ ...row, amount_minor: money.toMinor(row.amount) }));
};

/**
 * The current credit position of a customer.
 * @param {number} tenantId
 * @param {string} customerPhone
 */
exports.getCustomerCreditDB = async (tenantId, customerPhone) => {
  const transactions = await exports.listCreditTransactionsDB(tenantId, customerPhone);
  const totals = computeCreditBalance(transactions);
  return {
    customer_phone: customerPhone,
    balance: money.toMajor(totals.balance_minor),
    balance_minor: totals.balance_minor,
    credit_limit: money.toMajor(totals.limit_minor),
    credit_limit_minor: totals.limit_minor,
    available: money.toMajor(Math.max(0, totals.limit_minor - totals.balance_minor)),
    issued: money.toMajor(totals.issued_minor),
    repaid: money.toMajor(totals.repaid_minor),
    transactions,
  };
};

/**
 * Check whether a customer may take more credit.
 *
 * @param {string} customerPhone
 * @param {number} amount the amount in minor units
 * @param {number} tenantId
 */
exports.checkCustomerCredit = async (customerPhone, amount, tenantId) => {
  const credit = await exports.getCustomerCreditDB(tenantId, customerPhone);
  const verdict = evaluateCredit({
    balanceMinor: credit.balance_minor,
    limitMinor: credit.credit_limit_minor,
    incomingMinor: Math.round(Number(amount) || 0),
  });

  return {
    customer_phone: customerPhone,
    allowed: verdict.allowed,
    available_minor: verdict.available_minor,
    available: money.toMajor(verdict.available_minor),
    balance_minor: credit.balance_minor,
    balance: credit.balance,
    credit_limit_minor: credit.credit_limit_minor,
    credit_limit: credit.credit_limit,
    over_by_minor: verdict.over_by_minor,
    message: verdict.message,
  };
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Record a credit movement.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createCreditTransactionDB = async (tenantId, payload = {}, username = null) => {
  const { query, withTransaction } = pool();
  const transaction = validateCreditTransaction(payload);

  const id = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT * FROM customer_credit_transactions
        WHERE tenant_id = ? AND customer_phone = ? ORDER BY id ASC`,
      [tenantId, transaction.customer_phone]
    );

    const previous = computeCreditBalance(
      (rows || []).map((row) => ({ ...row, amount_minor: money.toMinor(row.amount) }))
    );

    const balanceAfter = previous.balance_minor + (
      transaction.transaction_type === "repaid" || transaction.transaction_type === "written_off"
        ? -transaction.amount_minor
        : transaction.amount_minor
    );

    const limit = transaction.credit_limit === null ? previous.limit_minor : transaction.credit_limit;

    const [insert] = await conn.query(
      `INSERT INTO customer_credit_transactions
         (tenant_id, customer_id, customer_phone, customer_name, transaction_type, amount,
          balance_after, credit_limit, transaction_date, reference, memo, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        transaction.customer_id,
        transaction.customer_phone,
        transaction.customer_name,
        transaction.transaction_type,
        money.toMajor(transaction.amount_minor),
        money.toMajor(balanceAfter),
        money.toMajor(limit),
        transaction.transaction_date,
        transaction.reference,
        transaction.memo,
        username,
      ]
    );

    return insert.insertId;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "customer_credit_transaction",
        entity_id: id,
        summary: `Customer credit ${transaction.transaction_type} for ${transaction.customer_phone}`,
        after: { amount_minor: transaction.amount_minor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const rows = await query(
    "SELECT * FROM customer_credit_transactions WHERE id = ? AND tenant_id = ?",
    [id, tenantId]
  );
  return rows[0];
};

/**
 * Set the credit limit of a customer.
 *
 * The limit is stored on the transaction rows, so it is recorded as an
 * `adjusted` transaction with a zero balance change is not possible — the
 * limit is carried by the latest row instead.
 *
 * @param {number} tenantId
 * @param {string} customerPhone
 * @param {number} limit the limit in minor units
 * @param {string} [username]
 */
exports.setCreditLimitDB = async (tenantId, customerPhone, limit, username = null) => {
  const { query, withTransaction } = pool();
  const limitMinor = Math.round(Number(limit) || 0);

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT id FROM customer_credit_transactions
        WHERE tenant_id = ? AND customer_phone = ? ORDER BY id DESC LIMIT 1`,
      [tenantId, customerPhone]
    );

    if (rows.length) {
      await conn.query(
        "UPDATE customer_credit_transactions SET credit_limit = ? WHERE id = ? AND tenant_id = ?",
        [money.toMajor(limitMinor), rows[0].id, tenantId]
      );
      return;
    }

    /* no transaction yet — record the limit as the first (issued) row */
    await conn.query(
      `INSERT INTO customer_credit_transactions
         (tenant_id, customer_phone, transaction_type, amount, balance_after, credit_limit,
          transaction_date, created_by)
       VALUES (?, ?, 'issued', 0, 0, ?, CURDATE(), ?)`,
      [tenantId, customerPhone, money.toMajor(limitMinor), username]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "customer_credit_transaction",
        entity_id: customerPhone,
        summary: `Credit limit for ${customerPhone} set`,
        after: { credit_limit_minor: limitMinor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getCustomerCreditDB(tenantId, customerPhone);
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.CREDIT_TRANSACTION_TYPES = CREDIT_TRANSACTION_TYPES;
exports.computeCreditBalance = computeCreditBalance;
exports.evaluateCredit = evaluateCredit;
exports.validateCreditTransaction = validateCreditTransaction;
