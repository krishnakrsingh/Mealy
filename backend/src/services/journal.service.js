/**
 * Journal entries — the heart of the double-entry ledger.
 *
 * A journal entry moves money between accounts. It is valid only when:
 *   - it has at least two lines,
 *   - every line carries either a debit or a credit (never both),
 *   - the debits equal the credits **to the last paisa**.
 *
 * The balance is computed in INTEGER MINOR UNITS, so a one-paise imbalance is
 * a hard error and can never be hidden by floating point drift.
 *
 * Lifecycle: draft -> submitted -> posted -> cancelled.
 * Only a `posted` entry writes to the general ledger.
 */

const crypto = require("crypto");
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

let _coa = null;
function coa() {
  if (!_coa) _coa = require("./chart_of_accounts.service");
  return _coa;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The journal entry lifecycle. */
const JOURNAL_STATUSES = ["draft", "submitted", "posted", "cancelled"];

/** The minimum number of lines a journal entry must have. */
const MIN_JOURNAL_LINES = 2;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise one line into integer minor units.
 *
 * `debit_minor` / `credit_minor` are authoritative (they carry the paisa).
 * `debit` / `credit` are major units and are converted with `money.toMinor`.
 *
 * @param {object} line
 * @returns {object}
 */
function normaliseLine(line = {}) {
  const debitMinor = line.debit_minor !== undefined && line.debit_minor !== null
    ? Math.round(Number(line.debit_minor))
    : money.toMinor(line.debit || 0);
  const creditMinor = line.credit_minor !== undefined && line.credit_minor !== null
    ? Math.round(Number(line.credit_minor))
    : money.toMinor(line.credit || 0);
  const taxMinor = line.tax_minor !== undefined && line.tax_minor !== null
    ? Math.round(Number(line.tax_minor))
    : money.toMinor(line.tax_amount || 0);

  return {
    id: line.id === undefined || line.id === null ? null : Number(line.id),
    account_id: line.account_id === undefined || line.account_id === null ? null : Number(line.account_id),
    description: line.description === undefined ? null : line.description,
    debit_minor: Number.isFinite(debitMinor) ? debitMinor : 0,
    credit_minor: Number.isFinite(creditMinor) ? creditMinor : 0,
    tax_minor: Number.isFinite(taxMinor) ? taxMinor : 0,
    tax_code: line.tax_code === undefined ? null : line.tax_code,
    outlet_id: line.outlet_id === undefined || line.outlet_id === null ? null : Number(line.outlet_id),
    party_type: line.party_type === undefined ? null : line.party_type,
    party_id: line.party_id === undefined || line.party_id === null ? null : Number(line.party_id),
  };
}

/**
 * The debit / credit totals of a set of lines, in minor units.
 *
 * @param {Array<object>} lines
 * @returns {{debitMinor:number, creditMinor:number, differenceMinor:number, balanced:boolean, lineCount:number}}
 */
function computeEntryTotals(lines) {
  let debitMinor = 0;
  let creditMinor = 0;
  const list = Array.isArray(lines) ? lines : [];

  for (const raw of list) {
    const line = normaliseLine(raw);
    debitMinor += line.debit_minor;
    creditMinor += line.credit_minor;
  }

  const differenceMinor = debitMinor - creditMinor;
  return {
    debitMinor,
    creditMinor,
    differenceMinor,
    balanced: differenceMinor === 0,
    lineCount: list.length,
  };
}

/**
 * Validate a set of journal lines. Throws an AppError on the first problem.
 *
 * @param {Array<object>} lines
 * @param {{requireBalanced?:boolean}} [options]
 * @returns {Array<object>} the normalised lines
 */
function validateJournalLines(lines, options = {}) {
  const requireBalanced = options.requireBalanced !== false;
  const list = Array.isArray(lines) ? lines : [];

  if (list.length < MIN_JOURNAL_LINES) {
    throw AppError.badRequest(
      "JOURNAL_TOO_FEW_LINES",
      `A journal entry needs at least ${MIN_JOURNAL_LINES} lines`
    );
  }

  const normalised = list.map(normaliseLine);

  normalised.forEach((line, index) => {
    if (!line.account_id || Number(line.account_id) <= 0) {
      throw AppError.badRequest(
        "JOURNAL_INVALID_LINE",
        `Line ${index + 1} has no account`
      );
    }
    if (line.debit_minor < 0 || line.credit_minor < 0) {
      throw AppError.badRequest(
        "JOURNAL_INVALID_LINE",
        `Line ${index + 1} has a negative amount`
      );
    }
    if (line.debit_minor > 0 && line.credit_minor > 0) {
      throw AppError.badRequest(
        "JOURNAL_INVALID_LINE",
        `Line ${index + 1} carries both a debit and a credit`
      );
    }
    if (line.debit_minor === 0 && line.credit_minor === 0) {
      throw AppError.badRequest(
        "JOURNAL_INVALID_LINE",
        `Line ${index + 1} has no amount`
      );
    }
  });

  if (requireBalanced) assertBalanced(normalised);

  return normalised;
}

/**
 * Throw unless the lines balance to the last paisa.
 * @param {Array<object>} lines
 * @returns {object} the totals
 */
function assertBalanced(lines) {
  const totals = computeEntryTotals(lines);
  if (!totals.balanced) {
    throw AppError.badRequest(
      "JOURNAL_NOT_BALANCED",
      `The journal entry does not balance: debits ${totals.debitMinor} vs credits ${totals.creditMinor} minor units`,
      { debit_minor: totals.debitMinor, credit_minor: totals.creditMinor, difference_minor: totals.differenceMinor }
    );
  }
  return totals;
}

/**
 * The reversal of a set of lines: every debit becomes a credit and back.
 * @param {Array<object>} lines
 * @returns {Array<object>}
 */
function buildReversalLines(lines) {
  return (Array.isArray(lines) ? lines : []).map((line) => {
    const normalised = normaliseLine(line);
    return {
      ...normalised,
      debit_minor: normalised.credit_minor,
      credit_minor: normalised.debit_minor,
    };
  });
}

/**
 * The status a journal entry moves to.
 *
 * @param {string} current
 * @param {string} action "submit" | "post" | "cancel"
 * @returns {string}
 */
function nextJournalStatus(current, action) {
  const status = String(current || "draft");
  if (action === "submit") {
    if (status !== "draft") {
      throw AppError.conflict(
        "JOURNAL_INVALID_TRANSITION",
        `Only a draft entry can be submitted (this one is ${status})`
      );
    }
    return "submitted";
  }
  if (action === "post") {
    if (status !== "submitted") {
      throw AppError.conflict(
        "JOURNAL_INVALID_TRANSITION",
        `Only a submitted entry can be posted (this one is ${status})`
      );
    }
    return "posted";
  }
  if (action === "cancel") {
    if (status === "cancelled") {
      throw AppError.conflict("JOURNAL_INVALID_TRANSITION", "This entry is already cancelled");
    }
    return "cancelled";
  }
  throw AppError.badRequest("JOURNAL_INVALID_ACTION", `Unknown journal action "${action}"`);
}

/**
 * The `YYYY-MM` period of a date.
 * @param {Date|string} value
 * @returns {string}
 */
function periodOf(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}`;
}

/**
 * A `YYYY-MM-DD` date string.
 * @param {Date|string} value
 * @returns {string}
 */
function dateOf(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Throw when the period that holds `date` is locked or closed.
 *
 * @param {number} tenantId
 * @param {string|Date} date
 * @param {object} [conn] an open transaction connection
 */
async function assertPeriodOpen(tenantId, date, conn = null) {
  const day = dateOf(date);
  if (!day) return null;

  const sql = `SELECT id, name, status FROM accounting_periods
                WHERE tenant_id = ? AND status IN ('locked','closed')
                  AND period_start <= ? AND period_end >= ?
                LIMIT 1`;
  const params = [tenantId, day, day];

  let rows;
  if (conn) {
    const [result] = await conn.query(sql, params);
    rows = result;
  } else {
    const { query } = pool();
    rows = await query(sql, params);
  }

  const period = (rows || [])[0];
  if (period) {
    throw AppError.conflict(
      "PERIOD_LOCKED",
      `The period "${period.name}" is ${period.status} and cannot receive postings`
    );
  }
  return null;
}

/**
 * Format a stored amount for the API.
 * @param {number|string} value
 * @param {string} currency
 */
function formatAmount(value, currency = "INR") {
  const minor = money.toMinor(value || 0, currency);
  return {
    amount: money.toMajor(minor, currency),
    amount_minor: minor,
    amount_formatted: money.format(minor, currency),
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * List the journal entries of a tenant.
 * @param {number} tenantId
 * @param {{status?:string, from?:string, to?:string, account_id?:number, period?:string, limit?:number}} [filters]
 */
exports.listJournalEntriesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["je.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("je.status = ?");
    params.push(filters.status);
  }
  if (filters.period) {
    where.push("je.period = ?");
    params.push(filters.period);
  }
  if (filters.from) {
    where.push("je.entry_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("je.entry_date <= ?");
    params.push(filters.to);
  }
  if (filters.account_id) {
    where.push("EXISTS (SELECT 1 FROM journal_entry_lines jel WHERE jel.journal_entry_id = je.id AND jel.tenant_id = je.tenant_id AND jel.account_id = ?)");
    params.push(filters.account_id);
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
  params.push(limit);

  const rows = await query(
    `SELECT je.* FROM journal_entries je WHERE ${where.join(" AND ")} ORDER BY je.entry_date DESC, je.id DESC LIMIT ?`,
    params
  );

  if (!rows.length) return rows;

  const ids = rows.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const lines = await query(
    `SELECT jel.*, coa.code AS account_code, coa.name AS account_name
       FROM journal_entry_lines jel
       LEFT JOIN chart_of_accounts coa ON coa.id = jel.account_id AND coa.tenant_id = jel.tenant_id
      WHERE jel.tenant_id = ? AND jel.journal_entry_id IN (${placeholders.join(",")})
      ORDER BY jel.journal_entry_id ASC, jel.line_no ASC`,
    [tenantId, ...ids]
  );

  const byEntry = new Map();
  for (const line of lines) {
    const bucket = byEntry.get(line.journal_entry_id) || [];
    bucket.push(line);
    byEntry.set(line.journal_entry_id, bucket);
  }

  return rows.map((row) => ({ ...row, lines: byEntry.get(row.id) || [] }));
};

/**
 * A single journal entry with its lines.
 * @param {number} tenantId
 * @param {number} entryId
 */
exports.getJournalEntryDB = async (tenantId, entryId) => {
  const { query, queryOne } = pool();
  const entry = await queryOne(
    "SELECT * FROM journal_entries WHERE id = ? AND tenant_id = ?",
    [entryId, tenantId]
  );
  if (!entry) throw AppError.notFound("JOURNAL_ENTRY_NOT_FOUND", "Journal entry not found");

  const lines = await query(
    `SELECT jel.*, coa.code AS account_code, coa.name AS account_name, coa.root_type AS account_root_type
       FROM journal_entry_lines jel
       LEFT JOIN chart_of_accounts coa ON coa.id = jel.account_id AND coa.tenant_id = jel.tenant_id
      WHERE jel.tenant_id = ? AND jel.journal_entry_id = ?
      ORDER BY jel.line_no ASC`,
    [tenantId, entryId]
  );

  return { ...entry, lines };
};

/**
 * Find an entry by the idempotency key of its source event.
 * @param {number} tenantId
 * @param {string} sourceEventKey
 */
exports.findJournalEntryBySourceKeyDB = async (tenantId, sourceEventKey) => {
  const { queryOne } = pool();
  if (!sourceEventKey) return null;
  return queryOne(
    "SELECT * FROM journal_entries WHERE tenant_id = ? AND source_event_key = ? LIMIT 1",
    [tenantId, sourceEventKey]
  );
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Insert the lines of a journal entry.
 * @param {object} conn
 * @param {number} tenantId
 * @param {number} entryId
 * @param {Array<object>} lines normalised lines
 */
async function insertLines(conn, tenantId, entryId, lines) {
  const ids = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const [insert] = await conn.query(
      `INSERT INTO journal_entry_lines
         (tenant_id, journal_entry_id, line_no, account_id, description, debit, credit,
          tax_amount, tax_code, outlet_id, party_type, party_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        entryId,
        index + 1,
        line.account_id,
        line.description,
        money.toMajor(line.debit_minor),
        money.toMajor(line.credit_minor),
        money.toMajor(line.tax_minor),
        line.tax_code,
        line.outlet_id,
        line.party_type,
        line.party_id,
      ]
    );
    ids.push(insert.insertId);
  }
  return ids;
}

/**
 * Create a draft journal entry.
 *
 * The entry is validated before it is written: the lines must be balanced to
 * the paisa and every account must be postable.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createJournalEntryDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const {
    entry_date,
    memo = null,
    reference = null,
    lines = [],
    source_type = "manual",
    source_id = null,
    source_event_key = null,
    attachment = null,
    fiscal_year_id = null,
  } = payload;

  const day = dateOf(entry_date) || dateOf(new Date());
  const normalised = validateJournalLines(lines, { requireBalanced: true });
  const totals = assertBalanced(normalised);

  const entryId = await withTransaction(async (conn) => {
    await assertPeriodOpen(tenantId, day, conn);

    /* every account must be postable */
    const accountIds = [...new Set(normalised.map((line) => line.account_id))];
    for (const accountId of accountIds) {
      const [rows] = await conn.query(
        "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
        [accountId, tenantId]
      );
      coa().assertPostableAccount(rows[0]);
    }

    const tempNo = `TMP-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const [insert] = await conn.query(
      `INSERT INTO journal_entries
         (tenant_id, entry_no, entry_date, memo, reference, status, fiscal_year_id, period,
          total_debit, total_credit, source_type, source_id, source_event_key, attachment, created_by)
       VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        tempNo,
        day,
        memo,
        reference,
        fiscal_year_id,
        periodOf(day),
        money.toMajor(totals.debitMinor),
        money.toMajor(totals.creditMinor),
        source_type,
        source_id,
        source_event_key,
        attachment,
        username,
      ]
    );

    const id = insert.insertId;
    await insertLines(conn, tenantId, id, normalised);

    const entryNo = `JE-${String(id).padStart(6, "0")}`;
    await conn.query(
      "UPDATE journal_entries SET entry_no = ? WHERE id = ? AND tenant_id = ?",
      [entryNo, id, tenantId]
    );

    return id;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "journal_entry",
        entity_id: entryId,
        summary: `Journal entry ${entryId} drafted`,
        after: { lines: normalised.length, debit_minor: totals.debitMinor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getJournalEntryDB(tenantId, entryId);
};

/**
 * Replace the lines of a draft entry.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {object} payload
 * @param {string} [username]
 */
exports.updateJournalEntryDB = async (tenantId, entryId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getJournalEntryDB(tenantId, entryId);
  if (existing.status !== "draft") {
    throw AppError.conflict(
      "JOURNAL_NOT_EDITABLE",
      `Only a draft entry can be edited (this one is ${existing.status})`
    );
  }

  const lines = payload.lines || existing.lines.map((line) => ({
    account_id: line.account_id,
    description: line.description,
    debit_minor: money.toMinor(line.debit),
    credit_minor: money.toMinor(line.credit),
    tax_minor: money.toMinor(line.tax_amount),
    tax_code: line.tax_code,
    outlet_id: line.outlet_id,
    party_type: line.party_type,
    party_id: line.party_id,
  }));

  const normalised = validateJournalLines(lines, { requireBalanced: true });
  const totals = assertBalanced(normalised);

  const day = payload.entry_date ? dateOf(payload.entry_date) : existing.entry_date;

  await withTransaction(async (conn) => {
    await assertPeriodOpen(tenantId, day, conn);

    for (const line of normalised) {
      const [rows] = await conn.query(
        "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
        [line.account_id, tenantId]
      );
      coa().assertPostableAccount(rows[0]);
    }

    await conn.query("DELETE FROM journal_entry_lines WHERE journal_entry_id = ? AND tenant_id = ?", [
      entryId,
      tenantId,
    ]);
    await insertLines(conn, tenantId, entryId, normalised);

    await conn.query(
      `UPDATE journal_entries
          SET entry_date = ?, memo = ?, reference = ?, period = ?, total_debit = ?, total_credit = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        day,
        payload.memo === undefined ? existing.memo : payload.memo,
        payload.reference === undefined ? existing.reference : payload.reference,
        periodOf(day),
        money.toMajor(totals.debitMinor),
        money.toMajor(totals.creditMinor),
        entryId,
        tenantId,
      ]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "journal_entry",
        entity_id: entryId,
        summary: `Journal entry ${entryId} updated`,
        after: { lines: normalised.length },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getJournalEntryDB(tenantId, entryId);
};

/**
 * Submit a draft entry for review.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {string} [username]
 */
exports.submitJournalEntryDB = async (tenantId, entryId, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getJournalEntryDB(tenantId, entryId);
  const status = nextJournalStatus(existing.status, "submit");

  const lines = existing.lines.map((line) => ({
    account_id: line.account_id,
    description: line.description,
    debit_minor: money.toMinor(line.debit),
    credit_minor: money.toMinor(line.credit),
  }));
  assertBalanced(validateJournalLines(lines, { requireBalanced: true }));

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE journal_entries SET status = ?, submitted_by = ?, submitted_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [status, username, entryId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "journal_entry",
        entity_id: entryId,
        summary: `Journal entry ${existing.entry_no} submitted`,
        after: { status },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getJournalEntryDB(tenantId, entryId);
};

/**
 * Post a submitted entry to the general ledger.
 *
 * The entry and its lines are re-validated inside the transaction and the
 * GL rows are written with a running balance per account.
 *
 * @param {number} tenantId
 * @param {number} entryId
 * @param {string} [username]
 */
exports.postJournalEntryDB = async (tenantId, entryId, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getJournalEntryDB(tenantId, entryId);
  const status = nextJournalStatus(existing.status, "post");

  const lines = existing.lines.map((line) => ({
    id: line.id,
    account_id: line.account_id,
    description: line.description,
    debit_minor: money.toMinor(line.debit),
    credit_minor: money.toMinor(line.credit),
    tax_minor: money.toMinor(line.tax_amount),
    tax_code: line.tax_code,
    outlet_id: line.outlet_id,
    party_type: line.party_type,
    party_id: line.party_id,
  }));
  const normalised = validateJournalLines(lines, { requireBalanced: true });
  const totals = assertBalanced(normalised);

  await withTransaction(async (conn) => {
    await assertPeriodOpen(tenantId, existing.entry_date, conn);

    /* the entry must not have been posted already */
    const [postedRows] = await conn.query(
      "SELECT id FROM gl_entries WHERE tenant_id = ? AND journal_entry_id = ? LIMIT 1",
      [tenantId, entryId]
    );
    if (postedRows.length) {
      throw AppError.conflict("JOURNAL_ALREADY_POSTED", "This entry is already posted");
    }

    /* the running balance of every affected account */
    const runningByAccount = new Map();
    for (const accountId of [...new Set(normalised.map((line) => line.account_id))]) {
      const [rows] = await conn.query(
        `SELECT running_balance FROM gl_entries
          WHERE tenant_id = ? AND account_id = ? ORDER BY id DESC LIMIT 1`,
        [tenantId, accountId]
      );
      runningByAccount.set(accountId, money.toMinor(rows[0]?.running_balance || 0));
    }

    for (let index = 0; index < normalised.length; index += 1) {
      const line = normalised[index];
      const previous = runningByAccount.get(line.account_id) || 0;
      const running = previous + line.debit_minor - line.credit_minor;
      runningByAccount.set(line.account_id, running);

      await conn.query(
        `INSERT INTO gl_entries
           (tenant_id, journal_entry_id, journal_line_id, account_id, entry_date, fiscal_year_id,
            period, description, memo, reference, debit, credit, running_balance, outlet_id,
            party_type, party_id, source_type, source_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          entryId,
          line.id,
          line.account_id,
          existing.entry_date,
          existing.fiscal_year_id,
          existing.period,
          line.description,
          existing.memo,
          existing.reference,
          money.toMajor(line.debit_minor),
          money.toMajor(line.credit_minor),
          money.toMajor(running),
          line.outlet_id,
          line.party_type,
          line.party_id,
          existing.source_type,
          existing.source_id,
        ]
      );
    }

    await conn.query(
      `UPDATE journal_entries
          SET status = ?, posted_by = ?, posted_at = NOW(), total_debit = ?, total_credit = ?
        WHERE id = ? AND tenant_id = ?`,
      [status, username, money.toMajor(totals.debitMinor), money.toMajor(totals.creditMinor), entryId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "journal_entry",
        entity_id: entryId,
        summary: `Journal entry ${existing.entry_no} posted`,
        after: { status, debit_minor: totals.debitMinor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("journal.posted", {
    tenant_id: tenantId,
    journal_entry_id: entryId,
    entry_no: existing.entry_no,
    debit_minor: totals.debitMinor,
  });

  return exports.getJournalEntryDB(tenantId, entryId);
};

/**
 * Cancel an entry that was never posted.
 * @param {number} tenantId
 * @param {number} entryId
 * @param {{reason?:string}} [payload]
 * @param {string} [username]
 */
exports.cancelJournalEntryDB = async (tenantId, entryId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getJournalEntryDB(tenantId, entryId);
  if (existing.status === "posted") {
    throw AppError.conflict(
      "JOURNAL_POSTED",
      "A posted entry cannot be cancelled — reverse it instead"
    );
  }
  nextJournalStatus(existing.status, "cancel");

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE journal_entries
          SET status = 'cancelled', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ?
        WHERE id = ? AND tenant_id = ?`,
      [username, payload.reason || null, entryId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "journal_entry",
        entity_id: entryId,
        summary: `Journal entry ${existing.entry_no} cancelled`,
        after: { reason: payload.reason || null },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getJournalEntryDB(tenantId, entryId);
};

/**
 * Reverse a posted entry.
 *
 * The reversal is a NEW draft entry with the debits and credits swapped; it
 * is never posted automatically.
 *
 * @param {number} tenantId
 * @param {number} entryId
 * @param {{memo?:string, entry_date?:string}} [payload]
 * @param {string} [username]
 */
exports.reverseJournalEntryDB = async (tenantId, entryId, payload = {}, username = null) => {
  const existing = await exports.getJournalEntryDB(tenantId, entryId);
  if (existing.status !== "posted") {
    throw AppError.conflict(
      "JOURNAL_NOT_POSTED",
      "Only a posted entry can be reversed"
    );
  }

  const reversalLines = buildReversalLines(
    existing.lines.map((line) => ({
      account_id: line.account_id,
      description: line.description,
      debit_minor: money.toMinor(line.debit),
      credit_minor: money.toMinor(line.credit),
      tax_minor: money.toMinor(line.tax_amount),
      tax_code: line.tax_code,
      outlet_id: line.outlet_id,
      party_type: line.party_type,
      party_id: line.party_id,
    }))
  );

  const reversal = await exports.createJournalEntryDB(
    tenantId,
    {
      entry_date: payload.entry_date || existing.entry_date,
      memo: payload.memo || `Reversal of ${existing.entry_no}`,
      reference: existing.reference,
      lines: reversalLines,
      source_type: "reversal",
      source_id: String(entryId),
      fiscal_year_id: existing.fiscal_year_id,
    },
    username
  );

  await pool().query(
    "UPDATE journal_entries SET reversal_of_id = ? WHERE id = ? AND tenant_id = ?",
    [entryId, reversal.id, tenantId]
  );

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "journal_entry",
        entity_id: reversal.id,
        summary: `Journal entry ${existing.entry_no} reversed`,
        after: { reversal_of_id: entryId },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return reversal;
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.JOURNAL_STATUSES = JOURNAL_STATUSES;
exports.MIN_JOURNAL_LINES = MIN_JOURNAL_LINES;
exports.normaliseLine = normaliseLine;
exports.computeEntryTotals = computeEntryTotals;
exports.validateJournalLines = validateJournalLines;
exports.assertBalanced = assertBalanced;
exports.buildReversalLines = buildReversalLines;
exports.nextJournalStatus = nextJournalStatus;
exports.periodOf = periodOf;
exports.dateOf = dateOf;
exports.assertPeriodOpen = assertPeriodOpen;
exports.formatAmount = formatAmount;
