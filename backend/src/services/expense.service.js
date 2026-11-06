/**
 * Expenses.
 *
 * An expense is a cost the restaurant booked outside of the purchasing flow:
 * rent, electricity, marketing, a one-off repair. It carries a category, an
 * amount, a date, the outlet it belongs to (or the head office) and the
 * payment method it was paid with.
 *
 * Recording an expense emits `expense.recorded`, which the posting engine
 * turns into a DRAFT journal entry.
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

/* -------------------------------------------------------------------------- */
/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** Where an expense is booked. */
const EXPENSE_SCOPES = ["outlet", "head_office"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise an expense amount into minor units.
 * @param {object} payload
 */
function amountMinor(payload = {}) {
  if (payload.amount_minor !== undefined && payload.amount_minor !== null) {
    return Math.round(Number(payload.amount_minor));
  }
  return money.toMinor(payload.amount || 0);
}

/**
 * Validate an expense payload.
 * @param {object} payload
 */
function validateExpense(payload = {}) {
  if (!payload.category) {
    throw AppError.badRequest("VALIDATION_ERROR", "The expense category is required");
  }
  const amount = amountMinor(payload);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "The expense amount must be greater than zero");
  }
  if (!payload.expense_date) {
    throw AppError.badRequest("VALIDATION_ERROR", "The expense date is required");
  }
  const scope = payload.scope || (payload.outlet_id ? "outlet" : "head_office");
  if (!EXPENSE_SCOPES.includes(scope)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown expense scope "${scope}"`);
  }

  return {
    category: String(payload.category),
    description: payload.description || null,
    amount_minor: amount,
    expense_date: String(payload.expense_date).slice(0, 10),
    outlet_id: payload.outlet_id ? Number(payload.outlet_id) : null,
    scope,
    is_recurring: payload.is_recurring ? 1 : 0,
    recurrence_rule: payload.recurrence_rule || null,
    payment_method: payload.payment_method || null,
    account_id: payload.account_id ? Number(payload.account_id) : null,
    vendor: payload.vendor || null,
    reference: payload.reference || null,
    attachment: payload.attachment || null,
    status: payload.status || "posted",
  };
}

/**
 * The `YYYY-MM` period of an expense.
 * @param {object} row
 */
function periodOf(row) {
  const value = row?.expense_date || row?.date;
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Summarise the expenses of every month.
 *
 * @param {Array<object>} rows
 * @returns {Array<{period:string, amount_minor:number, count:number}>}
 */
function summariseMonthlyExpenses(rows) {
  const months = new Map();

  for (const row of Array.isArray(rows) ? rows : []) {
    const period = periodOf(row);
    if (!period) continue;
    const bucket = months.get(period) || { period, amount_minor: 0, count: 0 };
    bucket.amount_minor += Math.round(Number(row.amount_minor) || 0);
    bucket.count += 1;
    months.set(period, bucket);
  }

  return [...months.values()].sort((a, b) => a.period.localeCompare(b.period));
}

/**
 * Split the expenses between the head office and the outlets.
 *
 * @param {Array<object>} rows
 * @returns {{head_office_minor:number, outlet_minor:number, by_outlet:Array<object>}}
 */
function summariseAttribution(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let headOfficeMinor = 0;
  let outletMinor = 0;
  const byOutlet = new Map();

  for (const row of list) {
    const amount = Math.round(Number(row.amount_minor) || 0);
    if (row.scope === "head_office" || !row.outlet_id) {
      headOfficeMinor += amount;
      continue;
    }
    outletMinor += amount;
    const key = String(row.outlet_id);
    const bucket = byOutlet.get(key) || { outlet_id: row.outlet_id, amount_minor: 0, count: 0 };
    bucket.amount_minor += amount;
    bucket.count += 1;
    byOutlet.set(key, bucket);
  }

  return {
    head_office_minor: headOfficeMinor,
    outlet_minor: outletMinor,
    by_outlet: [...byOutlet.values()],
  };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The expenses of a tenant.
 * @param {number} tenantId
 * @param {{category?:string, from?:string, to?:string, outlet_id?:number, scope?:string, limit?:number}} [filters]
 */
exports.listExpensesDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["e.tenant_id = ?"];
  const params = [tenantId];

  if (filters.category) {
    where.push("e.category = ?");
    params.push(filters.category);
  }
  if (filters.from) {
    where.push("e.expense_date >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("e.expense_date <= ?");
    params.push(filters.to);
  }
  if (filters.outlet_id) {
    where.push("e.outlet_id = ?");
    params.push(filters.outlet_id);
  }
  if (filters.scope) {
    where.push("e.scope = ?");
    params.push(filters.scope);
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500);
  params.push(limit);

  const rows = await query(
    `SELECT e.*, coa.code AS account_code, coa.name AS account_name
       FROM expenses e
       LEFT JOIN chart_of_accounts coa ON coa.id = e.account_id AND coa.tenant_id = e.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY e.expense_date DESC, e.id DESC
      LIMIT ?`,
    params
  );

  return rows.map((row) => ({ ...row, amount_minor: money.toMinor(row.amount) }));
};

/**
 * A single expense.
 * @param {number} tenantId
 * @param {number} expenseId
 */
exports.getExpenseDB = async (tenantId, expenseId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    "SELECT * FROM expenses WHERE id = ? AND tenant_id = ?",
    [expenseId, tenantId]
  );
  if (!row) throw AppError.notFound("EXPENSE_NOT_FOUND", "Expense not found");
  return { ...row, amount_minor: money.toMinor(row.amount) };
};

/**
 * The monthly summary of the expenses.
 * @param {number} tenantId
 * @param {{from?:string, to?:string, outlet_id?:number}} [filters]
 */
exports.getMonthlySummaryDB = async (tenantId, filters = {}) => {
  const rows = await exports.listExpensesDB(tenantId, { ...filters, limit: 500 });
  const months = summariseMonthlyExpenses(rows);
  const attribution = summariseAttribution(rows);
  const totalMinor = rows.reduce((sum, row) => sum + row.amount_minor, 0);

  return {
    months: months.map((month) => ({
      period: month.period,
      amount: money.toMajor(month.amount_minor),
      amount_minor: month.amount_minor,
      count: month.count,
    })),
    total: money.toMajor(totalMinor),
    total_minor: totalMinor,
    head_office: money.toMajor(attribution.head_office_minor),
    outlets: money.toMajor(attribution.outlet_minor),
    attribution: {
      head_office_minor: attribution.head_office_minor,
      outlet_minor: attribution.outlet_minor,
      by_outlet: attribution.by_outlet,
    },
  };
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Record an expense.
 *
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createExpenseDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const expense = validateExpense(payload);

  const id = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO expenses
         (tenant_id, category, description, amount, expense_date, outlet_id, scope, is_recurring,
          recurrence_rule, payment_method, account_id, vendor, reference, attachment, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        expense.category,
        expense.description,
        money.toMajor(expense.amount_minor),
        expense.expense_date,
        expense.outlet_id,
        expense.scope,
        expense.is_recurring,
        expense.recurrence_rule,
        expense.payment_method,
        expense.account_id,
        expense.vendor,
        expense.reference,
        expense.attachment,
        expense.status,
        username,
      ]
    );
    return insert.insertId;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "expense",
        entity_id: id,
        summary: `Expense ${expense.category} of ${money.format(expense.amount_minor)} recorded`,
        after: { category: expense.category, amount_minor: expense.amount_minor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  events().emit("expense.recorded", {
    tenant_id: tenantId,
    expense_id: id,
    category: expense.category,
    amount_minor: expense.amount_minor,
    expense_date: expense.expense_date,
    outlet_id: expense.outlet_id,
    account_id: expense.account_id,
    scope: expense.scope,
  });

  return exports.getExpenseDB(tenantId, id);
};
/**
 * Update an expense.
 * @param {number} tenantId
 * @param {number} expenseId
 * @param {object} payload
 * @param {string} [username]
 */
exports.updateExpenseDB = async (tenantId, expenseId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const existing = await exports.getExpenseDB(tenantId, expenseId);
  const merged = {
    category: payload.category === undefined ? existing.category : payload.category,
    description: payload.description === undefined ? existing.description : payload.description,
    amount: payload.amount === undefined ? existing.amount : payload.amount,
    amount_minor:
      payload.amount_minor === undefined && payload.amount === undefined
        ? existing.amount_minor
        : amountMinor(payload),
    expense_date: payload.expense_date === undefined ? existing.expense_date : payload.expense_date,
    outlet_id: payload.outlet_id === undefined ? existing.outlet_id : payload.outlet_id,
    scope: payload.scope === undefined ? existing.scope : payload.scope,
    is_recurring: payload.is_recurring === undefined ? existing.is_recurring : payload.is_recurring,
    recurrence_rule:
      payload.recurrence_rule === undefined ? existing.recurrence_rule : payload.recurrence_rule,
    payment_method:
      payload.payment_method === undefined ? existing.payment_method : payload.payment_method,
    account_id: payload.account_id === undefined ? existing.account_id : payload.account_id,
    vendor: payload.vendor === undefined ? existing.vendor : payload.vendor,
    reference: payload.reference === undefined ? existing.reference : payload.reference,
    attachment: payload.attachment === undefined ? existing.attachment : payload.attachment,
    status: payload.status === undefined ? existing.status : payload.status,
  };
  const expense = validateExpense(merged);

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE expenses
          SET category = ?, description = ?, amount = ?, expense_date = ?, outlet_id = ?, scope = ?,
              is_recurring = ?, recurrence_rule = ?, payment_method = ?, account_id = ?, vendor = ?,
              reference = ?, attachment = ?, status = ?
        WHERE id = ? AND tenant_id = ?`,
      [
        expense.category,
        expense.description,
        money.toMajor(expense.amount_minor),
        expense.expense_date,
        expense.outlet_id,
        expense.scope,
        expense.is_recurring,
        expense.recurrence_rule,
        expense.payment_method,
        expense.account_id,
        expense.vendor,
        expense.reference,
        expense.attachment,
        expense.status,
        expenseId,
        tenantId,
      ]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "expense",
        entity_id: expenseId,
        summary: `Expense ${expenseId} updated`,
        after: { category: expense.category, amount_minor: expense.amount_minor },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getExpenseDB(tenantId, expenseId);
};

/**
 * Delete an expense.
 * @param {number} tenantId
 * @param {number} expenseId
 * @param {string} [username]
 */
exports.deleteExpenseDB = async (tenantId, expenseId, username = null) => {
  const { withTransaction } = pool();
  await exports.getExpenseDB(tenantId, expenseId);

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM expenses WHERE id = ? AND tenant_id = ?", [expenseId, tenantId]);
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.DELETE,
        entity: "expense",
        entity_id: expenseId,
        summary: `Expense ${expenseId} deleted`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return { deleted: true };
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.EXPENSE_SCOPES = EXPENSE_SCOPES;
exports.amountMinor = amountMinor;
exports.validateExpense = validateExpense;
exports.periodOf = periodOf;
exports.summariseMonthlyExpenses = summariseMonthlyExpenses;
exports.summariseAttribution = summariseAttribution;
