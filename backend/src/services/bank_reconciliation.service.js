/**
 * Bank reconciliation.
 *
 * A bank account is imported statement after statement. Every imported
 * transaction is matched against a payment entry or a journal entry; the
 * suggested-match algorithm scores amount, date and reference so the
 * accountant only has to confirm.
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
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Parse a CSV document into headers and rows.
 *
 * Handles quoted fields, escaped quotes and both LF and CRLF line endings.
 *
 * @param {string} text
 * @returns {{headers:string[], rows:Array<Array<string>>}}
 */
function parseCsv(text) {
  const content = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i];

    if (inQuotes) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i += 1;
          continue;
        }
        inQuotes = false;
        continue;
      }
      field += char;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      row.push(field.trim());
      field = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && content[i + 1] === "\n") i += 1;
      row.push(field.trim());
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }

  if (field !== "" || row.length) {
    row.push(field.trim());
    if (row.length > 1 || row[0] !== "") rows.push(row);
  }

  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map((header) => header.toLowerCase());
  return { headers, rows: rows.slice(1) };
}

/** The header names the importer recognises. */
const MAPPING_FIELDS = ["date", "description", "reference", "amount", "debit", "credit", "balance"];

/**
 * Guess the column mapping of a statement from its headers.
 *
 * @param {string[]} headers
 * @returns {Object<string,number>} field -> column index
 */
function autoDetectMapping(headers) {
  const list = (headers || []).map((header) => String(header || "").toLowerCase());
  const mapping = {};

  const find = (candidates) => {
    for (let index = 0; index < list.length; index += 1) {
      const header = list[index];
      for (const candidate of candidates) {
        if (header === candidate) return index;
      }
    }
    for (let index = 0; index < list.length; index += 1) {
      const header = list[index];
      for (const candidate of candidates) {
        if (header.includes(candidate)) return index;
      }
    }
    return -1;
  };

  const date = find(["transaction date", "txn date", "date", "value date", "posting date"]);
  if (date >= 0) mapping.date = date;

  const description = find(["description", "details", "narrative", "particulars", "memo"]);
  if (description >= 0) mapping.description = description;

  const reference = find(["reference", "ref no", "transaction id", "transaction reference", "cheque no", "id"]);
  if (reference >= 0) mapping.reference = reference;

  const amount = find(["amount", "transaction amount"]);
  if (amount >= 0) mapping.amount = amount;

  const debit = find(["debit", "withdrawal", "money out", "paid out"]);
  if (debit >= 0) mapping.debit = debit;

  const credit = find(["credit", "deposit", "money in", "paid in"]);
  if (credit >= 0) mapping.credit = credit;

  const balance = find(["balance", "running balance", "closing balance"]);
  if (balance >= 0) mapping.balance = balance;

  return mapping;
}

/**
 * A date string, normalised to `YYYY-MM-DD`.
 * @param {string} value
 * @returns {string|null}
 */
function normaliseDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${String(iso[2]).padStart(2, "0")}-${String(iso[3]).padStart(2, "0")}`;
  }

  const slash = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (slash) {
    let year = slash[3];
    if (year.length === 2) year = `20${year}`;
    return `${year}-${String(slash[2]).padStart(2, "0")}-${String(slash[1]).padStart(2, "0")}`;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Turn the parsed CSV into normalised transactions using a column mapping.
 *
 * @param {{headers:string[], rows:Array<Array<string>>}} document
 * @param {Object<string,number>} mapping
 * @returns {Array<object>}
 */
function mapStatementRows(document, mapping) {
  const { headers, rows } = document || { headers: [], rows: [] };
  const map = mapping && Object.keys(mapping).length ? mapping : autoDetectMapping(headers);

  const out = [];
  for (const row of rows) {
    const value = (field) => {
      const index = map[field];
      if (index === undefined || index < 0) return "";
      return String(row[index] === undefined ? "" : row[index]).trim();
    };

    const transactionDate = normaliseDate(value("date"));
    if (!transactionDate) continue;

    let amount = money.toMinor(value("amount") || 0);
    const debit = money.toMinor(value("debit") || 0);
    const credit = money.toMinor(value("credit") || 0);
    if (!amount) {
      if (credit) amount = credit;
      else if (debit) amount = -debit;
    }

    const description = value("description");
    const reference = value("reference");

    out.push({
      transaction_date: transactionDate,
      description: description || null,
      reference: reference || null,
      amount_minor: amount,
      transaction_type: amount < 0 ? "debit" : "credit",
      balance_minor: value("balance") ? money.toMinor(value("balance")) : null,
    });
  }

  return out;
}

/**
 * The score of a candidate for a bank transaction (0 – 100).
 *
 * @param {object} transaction `{ amount_minor, transaction_date, reference, description }`
 * @param {object} candidate `{ amount_minor, entry_date, reference, memo }`
 * @returns {{score:number, reasons:string[]}}
 */
function scoreMatch(transaction, candidate) {
  const reasons = [];
  let score = 0;

  const transactionAmount = Math.round(Number(transaction?.amount_minor) || 0);
  const candidateAmount = Math.round(Number(candidate?.amount_minor) || 0);

  if (transactionAmount === candidateAmount) {
    score += 60;
    reasons.push("amount");
  } else if (transactionAmount !== 0 && candidateAmount !== 0) {
    const difference = Math.abs(transactionAmount - candidateAmount);
    const relative = difference / Math.max(Math.abs(transactionAmount), 1);
    if (relative <= 0.02) {
      score += 30;
      reasons.push("amount_close");
    }
  }

  const transactionDate = transaction?.transaction_date ? new Date(transaction.transaction_date) : null;
  const candidateDate = candidate?.entry_date ? new Date(candidate.entry_date) : null;
  if (transactionDate && candidateDate && !Number.isNaN(transactionDate.getTime()) && !Number.isNaN(candidateDate.getTime())) {
    const days = Math.abs(Math.round((transactionDate - candidateDate) / 86400000));
    if (days === 0) {
      score += 25;
      reasons.push("date");
    } else if (days <= 3) {
      score += 15;
      reasons.push("date_close");
    } else if (days <= 7) {
      score += 5;
      reasons.push("date_near");
    }
  }

  const transactionReference = String(transaction?.reference || "").trim().toLowerCase();
  const candidateReference = String(candidate?.reference || "").trim().toLowerCase();
  if (transactionReference && candidateReference) {
    if (transactionReference === candidateReference) {
      score += 15;
      reasons.push("reference");
    } else if (
      transactionReference.includes(candidateReference) ||
      candidateReference.includes(transactionReference)
    ) {
      score += 8;
      reasons.push("reference_partial");
    }
  }

  return { score: Math.min(score, 100), reasons };
}

/**
 * Suggest a match for every transaction that has a good enough candidate.
 *
 * @param {Array<object>} transactions
 * @param {Array<object>} candidates
 * @param {{threshold?:number}} [options]
 * @returns {Array<{transaction_id:number, candidate_id:number, score:number, reasons:string[]}>}
 */
function suggestMatches(transactions, candidates, options = {}) {
  const threshold = Number(options.threshold) || 50;
  const suggestions = [];
  const usedCandidates = new Set();

  const list = (Array.isArray(transactions) ? transactions : []).map((transaction, index) => ({
    ...transaction,
    id: transaction.id === undefined ? index + 1 : transaction.id,
  }));
  const pool = Array.isArray(candidates) ? candidates : [];

  for (const transaction of list) {
    let best = null;
    for (const candidate of pool) {
      const candidateId = candidate.id === undefined ? null : candidate.id;
      if (candidateId !== null && usedCandidates.has(candidateId)) continue;
      const scored = scoreMatch(transaction, candidate);
      if (!best || scored.score > best.score) best = { ...scored, candidate };
    }
    if (!best || best.score < threshold) continue;
    const candidateId = best.candidate.id;
    if (candidateId !== undefined && candidateId !== null) usedCandidates.add(candidateId);
    suggestions.push({
      transaction_id: transaction.id,
      candidate_id: candidateId === undefined ? null : candidateId,
      score: best.score,
      reasons: best.reasons,
    });
  }

  return suggestions;
}

/* -------------------------------------------------------------------------- */
/* Bank accounts                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The bank accounts of a tenant.
 * @param {number} tenantId
 */
exports.listBankAccountsDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT ba.*, coa.code AS account_code, coa.name AS account_name
       FROM bank_accounts ba
       LEFT JOIN chart_of_accounts coa ON coa.id = ba.account_id AND coa.tenant_id = ba.tenant_id
      WHERE ba.tenant_id = ?
      ORDER BY ba.is_active DESC, ba.name ASC`,
    [tenantId]
  );
};

/**
 * A single bank account.
 * @param {number} tenantId
 * @param {number} bankAccountId
 */
exports.getBankAccountDB = async (tenantId, bankAccountId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    "SELECT * FROM bank_accounts WHERE id = ? AND tenant_id = ?",
    [bankAccountId, tenantId]
  );
  if (!row) throw AppError.notFound("BANK_ACCOUNT_NOT_FOUND", "Bank account not found");
  return row;
};

/**
 * Create a bank account.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createBankAccountDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const {
    name,
    account_id,
    bank_name = null,
    account_number = null,
    ifsc = null,
    branch = null,
    currency = "INR",
    opening_balance = 0,
    opening_date = null,
  } = payload;

  if (!name || !account_id) {
    throw AppError.badRequest("VALIDATION_ERROR", "The name and the ledger account are required");
  }

  const id = await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
      [Number(account_id), tenantId]
    );
    if (!rows[0]) throw AppError.badRequest("ACCOUNT_NOT_FOUND", "The ledger account does not exist");
    require("./chart_of_accounts.service").assertPostableAccount(rows[0], "ledger account");

    const openingMinor = money.toMinor(opening_balance || 0);
    const [insert] = await conn.query(
      `INSERT INTO bank_accounts
         (tenant_id, name, account_id, bank_name, account_number, ifsc, branch, currency,
          opening_balance, opening_date, current_balance, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        tenantId,
        name,
        Number(account_id),
        bank_name,
        account_number,
        ifsc,
        branch,
        currency,
        money.toMajor(openingMinor),
        opening_date,
        money.toMajor(openingMinor),
        username,
      ]
    );
    return insert.insertId;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "bank_account",
        entity_id: id,
        summary: `Bank account ${name} created`,
        after: { name, account_id },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getBankAccountDB(tenantId, id);
};

/**
 * The transactions of a bank account.
 * @param {number} tenantId
 * @param {number} bankAccountId
 * @param {{status?:string, from?:string, to?:string}} [filters]
 */
exports.listBankTransactionsDB = async (tenantId, bankAccountId, filters = {}) => {
  const { query } = pool();
  const where = ["bt.tenant_id = ?", "bt.bank_account_id = ?"];
  const params = [tenantId, bankAccountId];

  if (filters.status) {
    where.push("bt.status = ?");
    params.push(filters.status);
  }
  if (filters.from) {
    where.push("bt.transaction_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("bt.transaction_date <= ?");
    params.push(filters.to);
  }

  return query(
    `SELECT * FROM bank_transactions WHERE ${where.join(" AND ")}
      ORDER BY bt.transaction_date DESC, bt.id DESC LIMIT 500`,
    params
  );
};

/**
 * Import a bank statement.
 *
 * @param {number} tenantId
 * @param {number} bankAccountId
 * @param {string} csv the raw statement
 * @param {{mapping?:object, fileName?:string}} [options]
 * @param {string} [username]
 */
exports.importStatementDB = async (tenantId, bankAccountId, csv, options = {}, username = null) => {
  const { withTransaction } = pool();
  await exports.getBankAccountDB(tenantId, bankAccountId);

  const document = parseCsv(csv);
  const mapping = options.mapping && Object.keys(options.mapping).length
    ? options.mapping
    : autoDetectMapping(document.headers);
  const transactions = mapStatementRows(document, mapping);

  const batchId = await withTransaction(async (conn) => {
    const [batch] = await conn.query(
      `INSERT INTO bank_statement_imports
         (tenant_id, bank_account_id, file_name, column_mapping, imported_count, matched_count, status, imported_by)
       VALUES (?, ?, ?, ?, ?, 0, 'completed', ?)`,
      [
        tenantId,
        bankAccountId,
        options.fileName || null,
        JSON.stringify(mapping),
        transactions.length,
        username,
      ]
    );

    for (const transaction of transactions) {
      await conn.query(
        `INSERT INTO bank_transactions
           (tenant_id, bank_account_id, transaction_date, value_date, description, reference,
            amount, transaction_type, balance, status, import_batch_id, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', ?, 'csv')`,
        [
          tenantId,
          bankAccountId,
          transaction.transaction_date,
          transaction.transaction_date,
          transaction.description,
          transaction.reference,
          money.toMajor(transaction.amount_minor),
          transaction.transaction_type,
          transaction.balance_minor === null ? null : money.toMajor(transaction.balance_minor),
          batch.insertId,
        ]
      );
    }

    return batch.insertId;
  });

  return {
    batch_id: batchId,
    imported: transactions.length,
    mapping,
    headers: document.headers,
  };
};

/**
 * Suggest matches for the unmatched transactions of a bank account.
 *
 * @param {number} tenantId
 * @param {number} bankAccountId
 */
exports.suggestReconciliationDB = async (tenantId, bankAccountId) => {
  const { query } = pool();
  const transactions = await exports.listBankTransactionsDB(tenantId, bankAccountId, {
    status: "unmatched",
  });

  const candidates = await query(
    `SELECT pe.id, pe.entry_no, pe.entry_date, pe.amount, pe.reference, pe.memo, pe.entry_type,
            je.id AS journal_entry_id, je.entry_no AS journal_entry_no, je.entry_date AS journal_date,
            je.total_debit AS journal_amount, je.reference AS journal_reference
       FROM payment_entries pe
       LEFT JOIN journal_entries je
              ON je.tenant_id = pe.tenant_id AND je.id = pe.journal_entry_id
      WHERE pe.tenant_id = ? AND pe.status <> 'cancelled'`,
    [tenantId]
  );

  const normalised = candidates.map((candidate) => ({
    id: candidate.id,
    amount_minor: money.toMinor(candidate.amount),
    entry_date: candidate.entry_date,
    reference: candidate.reference,
    memo: candidate.memo,
  }));

  const suggestions = suggestMatches(
    transactions.map((transaction) => ({
      id: transaction.id,
      amount_minor: money.toMinor(transaction.amount),
      transaction_date: transaction.transaction_date,
      reference: transaction.reference,
      description: transaction.description,
    })),
    normalised
  );

  return suggestions.map((suggestion) => ({
    ...suggestion,
    transaction: (transactions || []).find((row) => row.id === suggestion.transaction_id) || null,
  }));
};

/**
 * Reconcile a bank transaction with a payment entry.
 *
 * @param {number} tenantId
 * @param {number} transactionId
 * @param {{payment_entry_id?:number, journal_entry_id?:number}} payload
 * @param {string} [username]
 */
exports.reconcileTransactionDB = async (tenantId, transactionId, payload = {}, username = null) => {
  const { query, withTransaction } = pool();
  const transaction = await query(
    "SELECT * FROM bank_transactions WHERE id = ? AND tenant_id = ?",
    [transactionId, tenantId]
  );
  if (!transaction.length) {
    throw AppError.notFound("BANK_TRANSACTION_NOT_FOUND", "Bank transaction not found");
  }
  const row = transaction[0];

  if (row.status === "reconciled") {
    throw AppError.conflict("ALREADY_RECONCILED", "This transaction is already reconciled");
  }

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE bank_transactions
          SET status = 'reconciled', matched_payment_entry_id = ?, matched_journal_entry_id = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        payload.payment_entry_id ? Number(payload.payment_entry_id) : null,
        payload.journal_entry_id ? Number(payload.journal_entry_id) : null,
        transactionId,
        tenantId,
      ]
    );

    if (payload.payment_entry_id) {
      const [paymentRows] = await conn.query(
        "SELECT id FROM payment_entries WHERE id = ? AND tenant_id = ?",
        [Number(payload.payment_entry_id), tenantId]
      );
      if (!paymentRows.length) {
        throw AppError.badRequest("PAYMENT_ENTRY_NOT_FOUND", "Payment entry not found");
      }
    }
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "bank_transaction",
        entity_id: transactionId,
        summary: `Bank transaction ${transactionId} reconciled`,
        after: { payment_entry_id: payload.payment_entry_id || null },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const updated = await query(
    "SELECT * FROM bank_transactions WHERE id = ? AND tenant_id = ?",
    [transactionId, tenantId]
  );
  return updated[0];
};

/**
 * Un-reconcile a bank transaction.
 * @param {number} tenantId
 * @param {number} transactionId
 * @param {string} [username]
 */
exports.unreconcileTransactionDB = async (tenantId, transactionId, username = null) => {
  const { query, withTransaction } = pool();
  const transaction = await query(
    "SELECT * FROM bank_transactions WHERE id = ? AND tenant_id = ?",
    [transactionId, tenantId]
  );
  if (!transaction.length) {
    throw AppError.notFound("BANK_TRANSACTION_NOT_FOUND", "Bank transaction not found");
  }

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE bank_transactions
          SET status = 'unmatched', matched_payment_entry_id = NULL, matched_journal_entry_id = NULL
        WHERE id = ? AND tenant_id = ?`,
      [transactionId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "bank_transaction",
        entity_id: transactionId,
        summary: `Bank transaction ${transactionId} un-reconciled`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const updated = await query(
    "SELECT * FROM bank_transactions WHERE id = ? AND tenant_id = ?",
    [transactionId, tenantId]
  );
  return updated[0];
};

/**
 * The unmatched transactions of every bank account of the tenant.
 * @param {number} tenantId
 * @param {{bankAccountId?:number}} [filters]
 */
exports.getUnmatchedReportDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["bt.tenant_id = ?", "bt.status <> 'reconciled'"];
  const params = [tenantId];

  if (filters.bankAccountId) {
    where.push("bt.bank_account_id = ?");
    params.push(filters.bankAccountId);
  }

  const rows = await query(
    `SELECT bt.*, ba.name AS bank_account_name, ba.account_number
       FROM bank_transactions bt
       LEFT JOIN bank_accounts ba ON ba.id = bt.bank_account_id AND ba.tenant_id = bt.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY bt.transaction_date DESC, bt.id DESC`,
    params
  );

  return rows.map((row) => ({
    ...row,
    amount_minor: money.toMinor(row.amount),
    outstanding_minor: money.toMinor(row.amount),
  }));
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.MAPPING_FIELDS = MAPPING_FIELDS;
exports.parseCsv = parseCsv;
exports.autoDetectMapping = autoDetectMapping;
exports.normaliseDate = normaliseDate;
exports.mapStatementRows = mapStatementRows;
exports.scoreMatch = scoreMatch;
exports.suggestMatches = suggestMatches;
