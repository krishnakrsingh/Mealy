/**
 * Pure journal helpers (no DB access).
 * Extracted from ../journal.service.js (facade) so the double-entry
 * invariants stay unit-testable without MySQL. The facade keeps the lazy
 * pool / audit / events / chart-of-accounts requires and re-exports the
 * pure surface.
 */

const { AppError } = require("../../utils/errors");
const money = require("../../utils/money");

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

module.exports = {
  JOURNAL_STATUSES,
  MIN_JOURNAL_LINES,
  normaliseLine,
  computeEntryTotals,
  validateJournalLines,
  assertBalanced,
  buildReversalLines,
  nextJournalStatus,
  periodOf,
  dateOf,
  formatAmount,
};
