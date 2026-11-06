/**
 * Fiscal years, accounting periods, closing and opening balances.
 *
 * A period is open, locked or closed:
 *   - open   — postings are accepted,
 *   - locked — the period is complete but not closed; postings are refused,
 *   - closed — the period carries a close voucher that moved the result of
 *              the period into retained earnings.
 *
 * The close voucher is created as a DRAFT journal entry. An accountant
 * reviews it and posts it, exactly like every other journal entry.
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

/** The states of an accounting period. */
const PERIOD_STATUSES = ["open", "locked", "closed"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The period that holds a date.
 *
 * @param {Array<object>} periods
 * @param {string|Date} date
 * @returns {object|null}
 */
function findPeriodForDate(periods, date) {
  const day = date instanceof Date ? date.toISOString().slice(0, 10) : String(date || "").slice(0, 10);
  const list = Array.isArray(periods) ? periods : [];
  return (
    list.find(
      (period) =>
        String(period.period_start) <= day && String(period.period_end) >= day
    ) || null
  );
}

/**
 * Is a period open for postings?
 * @param {object|null} period
 */
function isPeriodOpen(period) {
  if (!period) return true;
  return String(period.status) === "open";
}

/**
 * Build the close voucher of a period.
 *
 * Every income and expense account of the period is closed to zero and the
 * result is moved into retained earnings. The voucher always balances.
 *
 * @param {{income:Array<object>, expense:Array<object>, retainedEarningsAccountId:number}} input
 * @returns {Array<object>} the journal lines
 */
function buildCloseVoucherLines(input = {}) {
  const income = Array.isArray(input.income) ? input.income : [];
  const expense = Array.isArray(input.expense) ? input.expense : [];
  const retained = Number(input.retainedEarningsAccountId);

  if (!retained) {
    throw AppError.badRequest(
      "RETAINED_EARNINGS_ACCOUNT_MISSING",
      "The retained earnings account is needed to close a period"
    );
  }

  const lines = [];

  for (const row of income) {
    const balance = Math.round(Number(row.balance_minor) || 0);
    if (balance === 0) continue;
    /* a credit balance is closed with a debit */
    lines.push({
      account_id: Number(row.account_id),
      description: `Close ${row.name || row.account_code || "income"}`,
      debit_minor: balance > 0 ? balance : 0,
      credit_minor: balance < 0 ? -balance : 0,
    });
  }

  for (const row of expense) {
    const balance = Math.round(Number(row.balance_minor) || 0);
    if (balance === 0) continue;
    lines.push({
      account_id: Number(row.account_id),
      description: `Close ${row.name || row.account_code || "expense"}`,
      debit_minor: balance < 0 ? -balance : 0,
      credit_minor: balance > 0 ? balance : 0,
    });
  }

  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    debit += line.debit_minor;
    credit += line.credit_minor;
  }

  const result = debit - credit;
  if (result !== 0) {
    lines.push({
      account_id: retained,
      description: result > 0 ? "Close to retained earnings" : "Close loss to retained earnings",
      debit_minor: result < 0 ? -result : 0,
      credit_minor: result > 0 ? result : 0,
    });
  }

  return lines;
}

/**
 * The previous period of a range (used for the profit & loss comparison).
 *
 * The range is shifted back by whole calendar months, so a calendar month is
 * compared with the calendar month before it.
 *
 * @param {{from:string, to:string}} range
 * @param {number} [months]
 * @returns {{from:string, to:string}}
 */
function previousPeriod(range = {}, months = 1) {
  const shift = (value) => {
    if (!value) return null;
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return null;
    const day = date.getUTCDate();
    const shifted = new Date(date.getTime());
    shifted.setUTCDate(1);
    shifted.setUTCMonth(shifted.getUTCMonth() - months);
    const lastDay = new Date(
      Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0)
    ).getUTCDate();
    shifted.setUTCDate(Math.min(day, lastDay));
    return shifted.toISOString().slice(0, 10);
  };

  return { from: shift(range.from), to: shift(range.to) };
}

/* -------------------------------------------------------------------------- */
/* Fiscal years                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The fiscal years of a tenant.
 * @param {number} tenantId
 */
exports.listFiscalYearsDB = async (tenantId) => {
  const { query } = pool();
  return query(
    "SELECT * FROM fiscal_years WHERE tenant_id = ? ORDER BY start_date DESC",
    [tenantId]
  );
};

/**
 * Create a fiscal year.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createFiscalYearDB = async (tenantId, payload = {}, username = null) => {
  const { query, withTransaction } = pool();
  const { name, start_date, end_date } = payload;
  if (!name || !start_date || !end_date) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "The name, the start date and the end date are required"
    );
  }

  const id = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO fiscal_years (tenant_id, name, start_date, end_date, is_closed, closed_by)
       VALUES (?, ?, ?, ?, 0, ?)`,
      [tenantId, name, start_date, end_date, username]
    );
    return insert.insertId;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "fiscal_year",
        entity_id: id,
        summary: `Fiscal year ${name} created`,
        after: { start_date, end_date },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const rows = await query("SELECT * FROM fiscal_years WHERE id = ? AND tenant_id = ?", [id, tenantId]);
  return rows[0];
};

/**
 * Close a fiscal year.
 * @param {number} tenantId
 * @param {number} fiscalYearId
 * @param {string} [username]
 */
exports.closeFiscalYearDB = async (tenantId, fiscalYearId, username = null) => {
  const { query, withTransaction } = pool();
  const rows = await query("SELECT * FROM fiscal_years WHERE id = ? AND tenant_id = ?", [
    fiscalYearId,
    tenantId,
  ]);
  if (!rows.length) throw AppError.notFound("FISCAL_YEAR_NOT_FOUND", "Fiscal year not found");

  await withTransaction(async (conn) => {
    await conn.query(
      "UPDATE fiscal_years SET is_closed = 1, closed_at = NOW(), closed_by = ? WHERE id = ? AND tenant_id = ?",
      [username, fiscalYearId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "fiscal_year",
        entity_id: fiscalYearId,
        summary: `Fiscal year ${rows[0].name} closed`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const updated = await query("SELECT * FROM fiscal_years WHERE id = ? AND tenant_id = ?", [
    fiscalYearId,
    tenantId,
  ]);
  return updated[0];
};

/* -------------------------------------------------------------------------- */
/* Accounting periods                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The accounting periods of a tenant.
 * @param {number} tenantId
 * @param {{status?:string, fiscal_year_id?:number}} [filters]
 */
exports.listPeriodsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  if (filters.fiscal_year_id) {
    where.push("fiscal_year_id = ?");
    params.push(filters.fiscal_year_id);
  }

  return query(
    `SELECT * FROM accounting_periods WHERE ${where.join(" AND ")} ORDER BY period_start DESC`,
    params
  );
};

/**
 * Create an accounting period.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createPeriodDB = async (tenantId, payload = {}, username = null) => {
  const { query, withTransaction } = pool();
  const {
    name,
    period_start,
    period_end,
    fiscal_year_id = null,
    status = "open",
    notes = null,
  } = payload;

  if (!name || !period_start || !period_end) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "The name, the period start and the period end are required"
    );
  }
  if (!PERIOD_STATUSES.includes(status)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown period status "${status}"`);
  }

  const id = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO accounting_periods
         (tenant_id, fiscal_year_id, name, period_start, period_end, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, fiscal_year_id, name, period_start, period_end, status, notes]
    );
    return insert.insertId;
  });
  const rows = await query("SELECT * FROM accounting_periods WHERE id = ? AND tenant_id = ?", [
    id,
    tenantId,
  ]);
  return rows[0];
};

/**
 * Lock or unlock a period.
 * @param {number} tenantId
 * @param {number} periodId
 * @param {string} status "locked" | "open"
 * @param {string} [username]
 */
exports.setPeriodStatusDB = async (tenantId, periodId, status, username = null) => {
  const { query, withTransaction } = pool();
  if (!["open", "locked"].includes(status)) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      'The status must be "open" or "locked" — a closed period cannot be reopened'
    );
  }

  const rows = await query("SELECT * FROM accounting_periods WHERE id = ? AND tenant_id = ?", [
    periodId,
    tenantId,
  ]);
  if (!rows.length) throw AppError.notFound("PERIOD_NOT_FOUND", "Accounting period not found");
  if (rows[0].status === "closed" && status !== "closed") {
    throw AppError.conflict("PERIOD_CLOSED", "A closed period cannot be reopened");
  }

  await withTransaction(async (conn) => {
    await conn.query(
      "UPDATE accounting_periods SET status = ? WHERE id = ? AND tenant_id = ?",
      [status, periodId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "accounting_period",
        entity_id: periodId,
        summary: `Period ${rows[0].name} set to ${status}`,
        after: { status },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const updated = await query("SELECT * FROM accounting_periods WHERE id = ? AND tenant_id = ?", [
    periodId,
    tenantId,
  ]);
  return updated[0];
};

/**
 * Close a period: build the close voucher as a DRAFT journal entry.
 *
 * The voucher is never posted automatically — an accountant reviews it.
 *
 * @param {number} tenantId
 * @param {number} periodId
 * @param {{username?:string, post?:boolean}} [options]
 */
exports.closePeriodDB = async (tenantId, periodId, options = {}) => {
  const { query, withTransaction } = pool();
  const journal = require("./journal.service");

  const rows = await query("SELECT * FROM accounting_periods WHERE id = ? AND tenant_id = ?", [
    periodId,
    tenantId,
  ]);
  if (!rows.length) throw AppError.notFound("PERIOD_NOT_FOUND", "Accounting period not found");
  const period = rows[0];

  if (period.status === "closed") {
    throw AppError.conflict("PERIOD_CLOSED", "This period is already closed");
  }

  const retained = await query(
    "SELECT id FROM chart_of_accounts WHERE tenant_id = ? AND system_key = 'retained_earnings' LIMIT 1",
    [tenantId]
  );
  if (!retained.length) {
    throw AppError.badRequest(
      "RETAINED_EARNINGS_ACCOUNT_MISSING",
      "The chart of accounts has no retained earnings account"
    );
  }

  const ledger = await query(
    `SELECT gl.account_id, coa.code AS account_code, coa.name, coa.root_type,
            SUM(gl.debit) AS debit, SUM(gl.credit) AS credit
       FROM gl_entries gl
       JOIN chart_of_accounts coa ON coa.id = gl.account_id AND coa.tenant_id = gl.tenant_id
      WHERE gl.tenant_id = ? AND gl.entry_date >= ? AND gl.entry_date <= ?
        AND coa.root_type IN ('Income','Expense')
      GROUP BY gl.account_id, coa.code, coa.name, coa.root_type`,
    [tenantId, period.period_start, period.period_end]
  );

  const income = [];
  const expense = [];
  for (const row of ledger) {
    const balanceMinor = money.toMinor(row.debit) - money.toMinor(row.credit);
    const bucket = {
      account_id: row.account_id,
      account_code: row.account_code,
      name: row.name,
      balance_minor: row.root_type === "Income" ? -balanceMinor : balanceMinor,
    };
    if (row.root_type === "Income") income.push(bucket);
    else expense.push(bucket);
  }

  const lines = buildCloseVoucherLines({
    income,
    expense,
    retainedEarningsAccountId: retained[0].id,
  });

  if (lines.length < 2) {
    throw AppError.badRequest(
      "PERIOD_NOTHING_TO_CLOSE",
      "This period has no income or expense to close"
    );
  }

  const voucher = await journal.createJournalEntryDB(
    tenantId,
    {
      entry_date: period.period_end,
      memo: `Period close ${period.name}`,
      reference: period.name,
      lines,
      source_type: "period_close",
      source_id: String(periodId),
    },
    options.username || null
  );

  /* remember the voucher and lock the period until the voucher is submitted */
  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE accounting_periods
          SET close_entry_id = ?, status = 'locked'
        WHERE id = ? AND tenant_id = ?`,
      [voucher.id, periodId, tenantId]
    );
  });

  return { period: { ...period, close_entry_id: voucher.id, status: "locked" }, voucher };
};

/**
 * Submit the close voucher of a period and mark the period closed.
 * @param {number} tenantId
 * @param {number} periodId
 * @param {{username?:string, post?:boolean}} [options]
 */
exports.submitPeriodCloseDB = async (tenantId, periodId, options = {}) => {
  const { query, withTransaction } = pool();
  const journal = require("./journal.service");

  const rows = await query("SELECT * FROM accounting_periods WHERE id = ? AND tenant_id = ?", [
    periodId,
    tenantId,
  ]);
  if (!rows.length) throw AppError.notFound("PERIOD_NOT_FOUND", "Accounting period not found");
  const period = rows[0];

  if (!period.close_entry_id) {
    throw AppError.conflict(
      "PERIOD_NOT_CLOSED",
      "This period has no close voucher — build it first"
    );
  }

  const voucher = await journal.submitJournalEntryDB(tenantId, period.close_entry_id, options.username);
  if (options.post) {
    await journal.postJournalEntryDB(tenantId, period.close_entry_id, options.username);
  }

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE accounting_periods
          SET status = 'closed', closed_by = ?, closed_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [options.username || null, periodId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "accounting_period",
        entity_id: periodId,
        summary: `Period ${period.name} closed`,
        after: { close_entry_id: period.close_entry_id },
      },
      { tenant_id: tenantId, username: options.username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const updated = await query("SELECT * FROM accounting_periods WHERE id = ? AND tenant_id = ?", [
    periodId,
    tenantId,
  ]);
  return { period: updated[0], voucher };
};

/* -------------------------------------------------------------------------- */
/* Opening balances                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The opening balances of a fiscal year.
 * @param {number} tenantId
 * @param {number} fiscalYearId
 */
exports.listOpeningBalancesDB = async (tenantId, fiscalYearId) => {
  const { query } = pool();
  return query(
    `SELECT ob.*, coa.code AS account_code, coa.name AS account_name
       FROM opening_balances ob
       LEFT JOIN chart_of_accounts coa ON coa.id = ob.account_id AND coa.tenant_id = ob.tenant_id
      WHERE ob.tenant_id = ? AND ob.fiscal_year_id = ?
      ORDER BY coa.code ASC`,
    [tenantId, fiscalYearId]
  );
};

/**
 * Set the opening balance of an account.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.saveOpeningBalanceDB = async (tenantId, payload = {}, username = null) => {
  const { query, withTransaction } = pool();
  const {
    fiscal_year_id,
    account_id,
    opening_balance = 0,
    opening_date,
    reference = null,
    memo = null,
  } = payload;

  if (!fiscal_year_id || !account_id || !opening_date) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "The fiscal year, the account and the opening date are required"
    );
  }

  const balance = money.toMajor(money.toMinor(opening_balance || 0));

  await withTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO opening_balances
         (tenant_id, fiscal_year_id, account_id, opening_balance, opening_date, reference, memo, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         opening_balance = VALUES(opening_balance),
         opening_date = VALUES(opening_date),
         reference = VALUES(reference),
         memo = VALUES(memo)`,
      [
        tenantId,
        Number(fiscal_year_id),
        Number(account_id),
        balance,
        opening_date,
        reference,
        memo,
        username,
      ]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "opening_balance",
        entity_id: account_id,
        summary: `Opening balance set for account ${account_id}`,
        after: { opening_balance: balance },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  const rows = await query(
    "SELECT * FROM opening_balances WHERE tenant_id = ? AND fiscal_year_id = ? AND account_id = ?",
    [tenantId, Number(fiscal_year_id), Number(account_id)]
  );
  return rows[0];
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.PERIOD_STATUSES = PERIOD_STATUSES;
exports.findPeriodForDate = findPeriodForDate;
exports.isPeriodOpen = isPeriodOpen;
exports.buildCloseVoucherLines = buildCloseVoucherLines;
exports.previousPeriod = previousPeriod;
