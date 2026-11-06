/**
 * Payment entries — the AR / AP ledger.
 *
 * A payment entry records money that moved:
 *   - `receive` — a customer pays an invoice (receivable),
 *   - `pay`      — a supplier bill is paid (payable),
 *   - `transfer` — money moves between two of our own accounts.
 *
 * A payment can be allocated across several invoices; the part that is not
 * allocated stays on the unallocated list.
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

let _coa = null;
function coa() {
  if (!_coa) _coa = require("./chart_of_accounts.service");
  return _coa;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The kinds of payment entry. */
const PAYMENT_ENTRY_TYPES = ["receive", "pay", "transfer"];

/** The kinds of document a payment can be allocated against. */
const PAYMENT_REFERENCE_TYPES = ["invoice", "purchase_receipt", "bill"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise an amount into integer minor units.
 * @param {object} source
 * @param {string} key
 */
function amountMinor(source, key) {
  const raw = source || {};
  if (raw[`${key}_minor`] !== undefined && raw[`${key}_minor`] !== null) {
    return Math.round(Number(raw[`${key}_minor`]));
  }
  return money.toMinor(raw[key] || 0);
}

/**
 * Validate a payment entry payload.
 *
 * @param {object} payload
 * @returns {object} the normalised payload
 */
function validatePaymentEntry(payload = {}) {
  const entryType = String(payload.entry_type || "");
  if (!PAYMENT_ENTRY_TYPES.includes(entryType)) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      `entry_type must be one of ${PAYMENT_ENTRY_TYPES.join(", ")}`
    );
  }

  const amount = amountMinor(payload, "amount");
  if (!Number.isFinite(amount) || amount <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "The payment amount must be greater than zero");
  }

  if (!payload.account_id) {
    throw AppError.badRequest("VALIDATION_ERROR", "The receiving / paying account is required");
  }

  if (entryType === "transfer") {
    if (!payload.counter_account_id) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "A transfer needs the account the money is transferred to"
      );
    }
    if (Number(payload.counter_account_id) === Number(payload.account_id)) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "The two sides of a transfer must be different accounts"
      );
    }
  }

  if (entryType === "receive" && !payload.party_id && !payload.party_name) {
    throw AppError.badRequest("VALIDATION_ERROR", "A receipt needs a customer");
  }
  if (entryType === "pay" && !payload.party_id && !payload.party_name) {
    throw AppError.badRequest("VALIDATION_ERROR", "A payment needs a supplier");
  }

  return {
    entry_type: entryType,
    amount_minor: amount,
    account_id: Number(payload.account_id),
    counter_account_id: payload.counter_account_id
      ? Number(payload.counter_account_id)
      : null,
    party_type: payload.party_type || null,
    party_id: payload.party_id ? Number(payload.party_id) : null,
    party_name: payload.party_name || null,
    reference: payload.reference || null,
    memo: payload.memo || null,
    bank_account_id: payload.bank_account_id ? Number(payload.bank_account_id) : null,
    entry_date: payload.entry_date || null,
  };
}

/**
 * Normalise a list of allocations.
 * @param {Array<object>} allocations
 */
function normaliseAllocations(allocations) {
  return (Array.isArray(allocations) ? allocations : []).map((allocation) => ({
    reference_type: String(allocation.reference_type || "invoice"),
    reference_id: Number(allocation.reference_id),
    reference_no: allocation.reference_no || null,
    amount_minor: amountMinor(allocation, "amount"),
  }));
}

/**
 * The part of a payment that is still not allocated.
 *
 * @param {number} amountMinorTotal
 * @param {Array<object>} allocations
 * @returns {number}
 */
function computeUnallocated(amountMinorTotal, allocations) {
  const total = Math.round(Number(amountMinorTotal) || 0);
  const allocated = (Array.isArray(allocations) ? allocations : []).reduce(
    (sum, allocation) => sum + Math.round(Number(allocation.amount_minor) || 0),
    0
  );
  return total - allocated;
}

/**
 * Validate a set of allocations against the payment amount.
 *
 * @param {number} amountMinorTotal
 * @param {Array<object>} allocations
 */
function validateAllocations(amountMinorTotal, allocations) {
  const list = normaliseAllocations(allocations);
  for (const allocation of list) {
    if (!allocation.reference_id || allocation.reference_id <= 0) {
      throw AppError.badRequest("VALIDATION_ERROR", "Every allocation needs a reference");
    }
    if (allocation.amount_minor <= 0) {
      throw AppError.badRequest(
        "VALIDATION_ERROR",
        "An allocation amount must be greater than zero"
      );
    }
  }
  const unallocated = computeUnallocated(amountMinorTotal, list);
  if (unallocated < 0) {
    throw AppError.badRequest(
      "ALLOCATION_EXCEEDS_PAYMENT",
      `The allocations exceed the payment amount by ${unallocated} minor units`
    );
  }
  return list;
}

/**
 * The journal lines a payment entry produces.
 *
 * A receipt debits the money account and credits the receivable; a payment
 * debits the payable and credits the money account; a transfer debits the
 * destination and credits the source.
 *
 * @param {object} payment the normalised payment
 * @param {object} [options] { receivableAccountId, payableAccountId }
 * @returns {Array<object>}
 */
function buildPaymentJournalLines(payment, options = {}) {
  const amount = payment.amount_minor;

  if (payment.entry_type === "receive") {
    const counter = options.receivableAccountId;
    if (!counter) return [];
    return [
      { account_id: payment.account_id, description: payment.memo || "Receipt", debit_minor: amount, credit_minor: 0 },
      { account_id: counter, description: payment.memo || "Receivable", debit_minor: 0, credit_minor: amount },
    ];
  }

  if (payment.entry_type === "pay") {
    const counter = options.payableAccountId;
    if (!counter) return [];
    return [
      { account_id: counter, description: payment.memo || "Payable", debit_minor: amount, credit_minor: 0 },
      { account_id: payment.account_id, description: payment.memo || "Payment", debit_minor: 0, credit_minor: amount },
    ];
  }

  return [
    { account_id: payment.counter_account_id, description: payment.memo || "Transfer", debit_minor: amount, credit_minor: 0 },
    { account_id: payment.account_id, description: payment.memo || "Transfer", debit_minor: 0, credit_minor: amount },
  ];
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The payment entries of a tenant.
 * @param {number} tenantId
 * @param {{entry_type?:string, party_id?:number, from?:string, to?:string, unallocated?:boolean, limit?:number}} [filters]
 */
exports.listPaymentEntriesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["pe.tenant_id = ?"];
  const params = [tenantId];

  if (filters.entry_type) {
    where.push("pe.entry_type = ?");
    params.push(filters.entry_type);
  }
  if (filters.party_id) {
    where.push("pe.party_id = ?");
    params.push(filters.party_id);
  }
  if (filters.from) {
    where.push("pe.entry_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("pe.entry_date <= ?");
    params.push(filters.to);
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  params.push(limit);

  const rows = await query(
    `SELECT pe.*, coa.code AS account_code, coa.name AS account_name
       FROM payment_entries pe
       LEFT JOIN chart_of_accounts coa ON coa.id = pe.account_id AND coa.tenant_id = pe.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY pe.entry_date DESC, pe.id DESC
      LIMIT ?`,
    params
  );

  if (!rows.length) return rows;

  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const allocations = await query(
    `SELECT * FROM payment_allocations WHERE tenant_id = ? AND payment_entry_id IN (${placeholders.join(",")})
      ORDER BY id ASC`,
    [tenantId, ...ids]
  );

  const byEntry = new Map();
  for (const allocation of allocations) {
    const bucket = byEntry.get(allocation.payment_entry_id) || [];
    bucket.push(allocation);
    byEntry.set(allocation.payment_entry_id, bucket);
  }

  return rows.map((row) => {
    const entryAllocations = byEntry.get(row.id) || [];
    const allocated = entryAllocations.reduce(
      (sum, allocation) => sum + money.toMinor(allocation.amount),
      0
    );
    const amount = money.toMinor(row.amount);
    return {
      ...row,
      amount_minor: amount,
      allocations: entryAllocations,
      allocated_minor: allocated,
      unallocated_minor: amount - allocated,
    };
  });
};

/**
 * A single payment entry with its references, allocations and deductions.
 * @param {number} tenantId
 * @param {number} paymentEntryId
 */
exports.getPaymentEntryDB = async (tenantId, paymentEntryId) => {
  const { query, queryOne } = pool();
  const entry = await queryOne(
    "SELECT * FROM payment_entries WHERE id = ? AND tenant_id = ?",
    [paymentEntryId, tenantId]
  );
  if (!entry) throw AppError.notFound("PAYMENT_ENTRY_NOT_FOUND", "Payment entry not found");

  const references = await query(
    "SELECT * FROM payment_entry_references WHERE tenant_id = ? AND payment_entry_id = ? ORDER BY id ASC",
    [tenantId, paymentEntryId]
  );
  const allocations = await query(
    "SELECT * FROM payment_allocations WHERE tenant_id = ? AND payment_entry_id = ? ORDER BY id ASC",
    [tenantId, paymentEntryId]
  );
  const deductions = await query(
    "SELECT * FROM payment_entry_deductions WHERE tenant_id = ? AND payment_entry_id = ? ORDER BY id ASC",
    [tenantId, paymentEntryId]
  );

  const amount = money.toMinor(entry.amount);
  const allocated = allocations.reduce((sum, row) => sum + money.toMinor(row.amount), 0);

  return {
    ...entry,
    amount_minor: amount,
    references,
    allocations,
    deductions,
    allocated_minor: allocated,
    unallocated_minor: amount - allocated,
  };
};

/**
 * The payments that still carry an unallocated amount.
 * @param {number} tenantId
 */
exports.listUnallocatedPaymentsDB = async (tenantId) => {
  const { query } = pool();
  const rows = await query(
    `SELECT pe.*, coa.code AS account_code, coa.name AS account_name,
            COALESCE(SUM(pa.amount), 0) AS allocated_amount
       FROM payment_entries pe
       LEFT JOIN chart_of_accounts coa ON coa.id = pe.account_id AND coa.tenant_id = pe.tenant_id
       LEFT JOIN payment_allocations pa ON pa.payment_entry_id = pe.id AND pa.tenant_id = pe.tenant_id
      WHERE pe.tenant_id = ? AND pe.status <> 'cancelled'
      GROUP BY pe.id
      HAVING allocated_amount < pe.amount
      ORDER BY pe.entry_date DESC, pe.id DESC`,
    [tenantId]
  );

  return rows.map((row) => {
    const amount = money.toMinor(row.amount);
    const allocated = money.toMinor(row.allocated_amount);
    return {
      ...row,
      amount_minor: amount,
      allocated_minor: allocated,
      unallocated_minor: amount - allocated,
    };
  });
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Create a payment entry.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createPaymentEntryDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const payment = validatePaymentEntry(payload);
  const allocations = validateAllocations(payment.amount_minor, payload.allocations);
  const references = Array.isArray(payload.references) ? payload.references : [];
  const deductions = Array.isArray(payload.deductions) ? payload.deductions : [];

  const entryId = await withTransaction(async (conn) => {
    const [accountRows] = await conn.query(
      "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
      [payment.account_id, tenantId]
    );
    coa().assertPostableAccount(accountRows[0], "payment account");

    if (payment.counter_account_id) {
      const [counterRows] = await conn.query(
        "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
        [payment.counter_account_id, tenantId]
      );
      coa().assertPostableAccount(counterRows[0], "counter account");
    }

    const tempNo = `TMP-${Date.now()}-${payment.entry_type}`;
    const [insert] = await conn.query(
      `INSERT INTO payment_entries
         (tenant_id, entry_no, entry_date, entry_type, amount, currency, account_id,
          counter_account_id, party_type, party_id, party_name, status, reference, memo,
          bank_account_id, source_type, source_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        tempNo,
        payment.entry_date || new Date().toISOString().slice(0, 10),
        payment.entry_type,
        money.toMajor(payment.amount_minor),
        payload.currency || "INR",
        payment.account_id,
        payment.counter_account_id,
        payment.party_type,
        payment.party_id,
        payment.party_name,
        payload.status || "posted",
        payment.reference,
        payment.memo,
        payment.bank_account_id,
        payload.source_type || null,
        payload.source_id || null,
        username,
      ]
    );

    const id = insert.insertId;
    await conn.query(
      "UPDATE payment_entries SET entry_no = ? WHERE id = ? AND tenant_id = ?",
      [`PE-${String(id).padStart(6, "0")}`, id, tenantId]
    );

    for (const reference of references) {
      await conn.query(
        `INSERT INTO payment_entry_references
           (tenant_id, payment_entry_id, reference_type, reference_id, reference_no, amount, due_date)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          id,
          String(reference.reference_type || "invoice"),
          Number(reference.reference_id),
          reference.reference_no || null,
          money.toMajor(amountMinor(reference, "amount")),
          reference.due_date || null,
        ]
      );
    }

    for (const allocation of allocations) {
      await conn.query(
        `INSERT INTO payment_allocations
           (tenant_id, payment_entry_id, reference_type, reference_id, reference_no, amount)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          id,
          allocation.reference_type,
          allocation.reference_id,
          allocation.reference_no,
          money.toMajor(allocation.amount_minor),
        ]
      );
    }

    for (const deduction of deductions) {
      await conn.query(
        `INSERT INTO payment_entry_deductions
           (tenant_id, payment_entry_id, account_id, amount, description)
         VALUES (?, ?, ?, ?, ?)`,
        [
          tenantId,
          id,
          Number(deduction.account_id),
          money.toMajor(amountMinor(deduction, "amount")),
          deduction.description || null,
        ]
      );
    }

    return id;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "payment_entry",
        entity_id: entryId,
        summary: `Payment entry ${entryId} (${payment.entry_type}) recorded`,
        after: { amount_minor: payment.amount_minor, allocations: allocations.length },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getPaymentEntryDB(tenantId, entryId);
};

/**
 * Allocate (part of) a payment across invoices.
 *
 * @param {number} tenantId
 * @param {number} paymentEntryId
 * @param {Array<object>} allocations
 * @param {string} [username]
 */
exports.allocatePaymentDB = async (tenantId, paymentEntryId, allocations, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getPaymentEntryDB(tenantId, paymentEntryId);
  if (existing.status === "cancelled") {
    throw AppError.conflict("PAYMENT_CANCELLED", "This payment entry is cancelled");
  }

  const current = (existing.allocations || []).map((allocation) => ({
    reference_type: allocation.reference_type,
    reference_id: allocation.reference_id,
    amount_minor: money.toMinor(allocation.amount),
  }));

  validateAllocations(
    existing.amount_minor,
    current.concat(normaliseAllocations(allocations))
  );

  const added = normaliseAllocations(allocations);

  await withTransaction(async (conn) => {
    for (const allocation of added) {
      await conn.query(
        `INSERT INTO payment_allocations
           (tenant_id, payment_entry_id, reference_type, reference_id, reference_no, amount)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          paymentEntryId,
          allocation.reference_type,
          allocation.reference_id,
          allocation.reference_no,
          money.toMajor(allocation.amount_minor),
        ]
      );
    }
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "payment_entry",
        entity_id: paymentEntryId,
        summary: `Payment entry ${paymentEntryId} allocated`,
        after: { allocations: added.length },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getPaymentEntryDB(tenantId, paymentEntryId);
};

/**
 * Remove one allocation from a payment.
 * @param {number} tenantId
 * @param {number} paymentEntryId
 * @param {number} allocationId
 * @param {string} [username]
 */
exports.removeAllocationDB = async (tenantId, paymentEntryId, allocationId, username = null) => {
  const { withTransaction } = pool();
  await withTransaction(async (conn) => {
    await conn.query(
      "DELETE FROM payment_allocations WHERE id = ? AND payment_entry_id = ? AND tenant_id = ?",
      [allocationId, paymentEntryId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "payment_entry",
        entity_id: paymentEntryId,
        summary: `Allocation ${allocationId} removed from payment entry ${paymentEntryId}`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getPaymentEntryDB(tenantId, paymentEntryId);
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.PAYMENT_ENTRY_TYPES = PAYMENT_ENTRY_TYPES;
exports.PAYMENT_REFERENCE_TYPES = PAYMENT_REFERENCE_TYPES;
exports.amountMinor = amountMinor;
exports.validatePaymentEntry = validatePaymentEntry;
exports.normaliseAllocations = normaliseAllocations;
exports.computeUnallocated = computeUnallocated;
exports.validateAllocations = validateAllocations;
exports.buildPaymentJournalLines = buildPaymentJournalLines;
