/**
 * Budgets.
 *
 * A budget groups planned amounts per account for a period. Every budget item
 * carries a control action:
 *   - `warn`  — the spend is allowed but the caller is told it is over budget,
 *   - `stop`  — the spend is refused,
 *   - `ignore` — the budget is not enforced at all.
 *
 * `checkBudget(accountId, amount, tenantId)` is the entry point other modules
 * call before they spend money.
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

/** The control actions a budget item can carry. */
const CONTROL_ACTIONS = ["warn", "stop", "ignore"];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Decide what happens to a spend against a budget.
 *
 * @param {{plannedMinor:number, spentMinor:number, incomingMinor:number, controlAction:string}} input
 * @returns {{allowed:boolean, action:string, overByMinor:number, remainingMinor:number, severity:string}}
 */
function evaluateBudgetControl(input = {}) {
  const planned = Math.round(Number(input.plannedMinor) || 0);
  const spent = Math.round(Number(input.spentMinor) || 0);
  const incoming = Math.round(Number(input.incomingMinor) || 0);
  const controlAction = CONTROL_ACTIONS.includes(input.controlAction)
    ? input.controlAction
    : "warn";

  const remainingMinor = planned - spent;

  if (controlAction === "ignore" || planned <= 0) {
    return {
      allowed: true,
      action: controlAction,
      overByMinor: 0,
      remainingMinor,
      severity: "none",
    };
  }

  const projected = spent + incoming;
  const overByMinor = projected - planned;

  if (overByMinor <= 0) {
    return {
      allowed: true,
      action: controlAction,
      overByMinor: 0,
      remainingMinor,
      severity: "none",
    };
  }

  return {
    allowed: controlAction !== "stop",
    action: controlAction,
    overByMinor,
    remainingMinor,
    severity: controlAction === "stop" ? "error" : "warning",
  };
}

/**
 * The budget line of an account, or null.
 * @param {Array<object>} items
 * @param {number} accountId
 */
function findBudgetItem(items, accountId) {
  const list = Array.isArray(items) ? items : [];
  return list.find((item) => Number(item.account_id) === Number(accountId)) || null;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The budgets of a tenant, with their items.
 * @param {number} tenantId
 * @param {{status?:string, from?:string, to?:string}} [filters]
 */
exports.listBudgetsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["b.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("b.status = ?");
    params.push(filters.status);
  }
  if (filters.from) {
    where.push("b.period_end >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("b.period_start <= ?");
    params.push(filters.to);
  }

  const budgets = await query(
    `SELECT b.* FROM budgets b WHERE ${where.join(" AND ")} ORDER BY b.period_start DESC, b.id DESC`,
    params
  );

  if (!budgets.length) return budgets;

  const ids = budgets.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const items = await query(
    `SELECT bi.*, coa.code AS account_code, coa.name AS account_name
       FROM budget_items bi
       LEFT JOIN chart_of_accounts coa ON coa.id = bi.account_id AND coa.tenant_id = bi.tenant_id
      WHERE bi.tenant_id = ? AND bi.budget_id IN (${placeholders.join(",")})
      ORDER BY bi.id ASC`,
    [tenantId, ...ids]
  );

  const byBudget = new Map();
  for (const item of items) {
    const bucket = byBudget.get(item.budget_id) || [];
    bucket.push(item);
    byBudget.set(item.budget_id, bucket);
  }

  return budgets.map((budget) => ({ ...budget, items: byBudget.get(budget.id) || [] }));
};

/**
 * A single budget with its items.
 * @param {number} tenantId
 * @param {number} budgetId
 */
exports.getBudgetDB = async (tenantId, budgetId) => {
  const { query, queryOne } = pool();
  const budget = await queryOne(
    "SELECT * FROM budgets WHERE id = ? AND tenant_id = ?",
    [budgetId, tenantId]
  );
  if (!budget) throw AppError.notFound("BUDGET_NOT_FOUND", "Budget not found");

  const items = await query(
    `SELECT bi.*, coa.code AS account_code, coa.name AS account_name
       FROM budget_items bi
       LEFT JOIN chart_of_accounts coa ON coa.id = bi.account_id AND coa.tenant_id = bi.tenant_id
      WHERE bi.tenant_id = ? AND bi.budget_id = ? ORDER BY bi.id ASC`,
    [tenantId, budgetId]
  );

  return { ...budget, items };
};

/**
 * The budget items that cover an account for a date.
 * @param {number} tenantId
 * @param {number} accountId
 * @param {string|Date} [date]
 */
exports.findBudgetItemsDB = async (tenantId, accountId, date = null) => {
  const { query } = pool();
  const day = date ? new Date(date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  return query(
    `SELECT bi.*, b.name AS budget_name, b.period_start, b.period_end, b.status AS budget_status
       FROM budget_items bi
       JOIN budgets b ON b.id = bi.budget_id AND b.tenant_id = bi.tenant_id
      WHERE bi.tenant_id = ? AND bi.account_id = ? AND b.status = 'active'
        AND b.period_start <= ? AND b.period_end >= ?
      ORDER BY b.period_start ASC`,
    [tenantId, accountId, day, day]
  );
};

/**
 * Check a spend against the budgets of an account.
 *
 * This is the service other modules call before they spend money.
 *
 * @param {number} accountId
 * @param {number} amount the amount in minor units
 * @param {number} tenantId
 * @param {{date?:string, excludeBudgetId?:number}} [options]
 */
exports.checkBudget = async (accountId, amount, tenantId, options = {}) => {
  const incomingMinor = Math.round(Number(amount) || 0);
  const items = await exports.findBudgetItemsDB(tenantId, accountId, options.date);

  if (!items.length) {
    return {
      allowed: true,
      action: "ignore",
      severity: "none",
      planned_minor: 0,
      spent_minor: 0,
      incoming_minor: incomingMinor,
      remaining_minor: 0,
      over_by_minor: 0,
      budget_id: null,
      message: "No active budget covers this account",
    };
  }

  const item = findBudgetItem(items, accountId) || items[0];
  const budget = items.find((row) => row.budget_id === item.budget_id) || item;

  /* the actual spend is the posted ledger amount of the account in the period */
  const spentMinor = await actualSpendMinor(tenantId, accountId, budget.period_start, budget.period_end);

  const verdict = evaluateBudgetControl({
    plannedMinor: money.toMinor(item.planned_amount),
    spentMinor,
    incomingMinor,
    controlAction: item.control_action,
  });

  return {
    allowed: verdict.allowed,
    action: verdict.action,
    severity: verdict.severity,
    planned_minor: money.toMinor(item.planned_amount),
    spent_minor: spent,
    incoming_minor: incomingMinor,
    remaining_minor: verdict.remainingMinor,
    over_by_minor: verdict.overByMinor,
    budget_id: item.budget_id,
    account_id: Number(accountId),
    message:
      verdict.allowed && verdict.overByMinor > 0
        ? `Over budget by ${money.format(verdict.overByMinor)}`
        : verdict.allowed
          ? "Within budget"
          : `Blocked: over budget by ${money.format(verdict.overByMinor)}`,
  };
};

/**
 * The posted spend of an account in a period, in minor units.
 * @param {number} tenantId
 * @param {number} accountId
 * @param {string} from
 * @param {string} to
 */
async function actualSpendMinor(tenantId, accountId, from, to) {
  const { query } = pool();
  const rows = await query(
    `SELECT COALESCE(SUM(debit), 0) AS debit, COALESCE(SUM(credit), 0) AS credit
       FROM gl_entries
      WHERE tenant_id = ? AND account_id = ? AND entry_date >= ? AND entry_date <= ?`,
    [tenantId, accountId, from, to]
  );
  const row = rows[0] || {};
  return money.toMinor(row.debit) - money.toMinor(row.credit);
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Create a budget with its items.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createBudgetDB = async (tenantId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const {
    name,
    fiscal_year_id = null,
    period_start,
    period_end,
    outlet_id = null,
    department_id = null,
    status = "active",
    notes = null,
    items = [],
  } = payload;

  if (!name || !period_start || !period_end) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "The name, the period start and the period end are required"
    );
  }

  const budgetId = await withTransaction(async (conn) => {
    const [insert] = await conn.query(
      `INSERT INTO budgets
         (tenant_id, name, fiscal_year_id, period_start, period_end, outlet_id, department_id,
          status, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        name,
        fiscal_year_id,
        period_start,
        period_end,
        outlet_id,
        department_id,
        status,
        notes,
        username,
      ]
    );

    const id = insert.insertId;
    for (const item of items) {
      if (!item.account_id) {
        throw AppError.badRequest("VALIDATION_ERROR", "Every budget item needs an account");
      }
      const controlAction = CONTROL_ACTIONS.includes(item.control_action)
        ? item.control_action
        : "warn";
      await conn.query(
        `INSERT INTO budget_items
           (tenant_id, budget_id, account_id, planned_amount, control_action, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          tenantId,
          id,
          Number(item.account_id),
          money.toMajor(money.toMinor(item.planned_amount || 0)),
          controlAction,
          item.notes || null,
        ]
      );
    }

    return id;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "budget",
        entity_id: budgetId,
        summary: `Budget ${name} created`,
        after: { period_start, period_end, items: items.length },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getBudgetDB(tenantId, budgetId);
};

/**
 * Delete a budget and its items.
 * @param {number} tenantId
 * @param {number} budgetId
 * @param {string} [username]
 */
exports.deleteBudgetDB = async (tenantId, budgetId, username = null) => {
  const { withTransaction } = pool();
  await exports.getBudgetDB(tenantId, budgetId);

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM budget_items WHERE budget_id = ? AND tenant_id = ?", [
      budgetId,
      tenantId,
    ]);
    await conn.query("DELETE FROM budgets WHERE id = ? AND tenant_id = ?", [budgetId, tenantId]);
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.DELETE,
        entity: "budget",
        entity_id: budgetId,
        summary: `Budget ${budgetId} deleted`,
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return { deleted: true };
};

/**
 * The budget versus actual report.
 *
 * @param {{query:Function}} executor
 * @param {number} tenantId
 * @param {{from?:string, to?:string}} [options]
 */
exports.getBudgetVsActual = async (executor, tenantId, options = {}) => {
  const { normaliseRows } = require("./general_ledger.service");
  const run = async (sql, params) => normaliseRows(await executor.query(sql, params));

  const where = ["bi.tenant_id = ?"];
  const params = [tenantId];

  if (options.from) {
    where.push("b.period_end >= ?");
    params.push(options.from);
  }
  if (options.to) {
    where.push("b.period_start <= ?");
    params.push(options.to);
  }

  const rows = await run(
    `SELECT b.id AS budget_id, b.name AS budget_name, b.period_start, b.period_end,
            bi.account_id, coa.code AS account_code, coa.name AS account_name,
            bi.planned_amount, bi.control_action
       FROM budget_items bi
       JOIN budgets b ON b.id = bi.budget_id AND b.tenant_id = bi.tenant_id
       LEFT JOIN chart_of_accounts coa ON coa.id = bi.account_id AND coa.tenant_id = bi.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY b.period_start DESC, coa.code ASC`,
    params
  );

  const enriched = [];
  for (const row of rows) {
    const spentMinor = await actualSpendMinor(
      tenantId,
      row.account_id,
      row.period_start,
      row.period_end
    );
    const plannedMinor = money.toMinor(row.planned_amount);
    enriched.push({
      budget_id: row.budget_id,
      budget_name: row.budget_name,
      period_start: row.period_start,
      period_end: row.period_end,
      account_id: row.account_id,
      account_code: row.account_code,
      account_name: row.account_name,
      control_action: row.control_action,
      planned: money.toMajor(plannedMinor),
      actual: money.toMajor(spentMinor),
      variance: money.toMajor(plannedMinor - spentMinor),
      usage_percent: plannedMinor === 0 ? 0 : Math.round((spentMinor / plannedMinor) * 100),
      planned_minor: plannedMinor,
      actual_minor: spentMinor,
    });
  }

  return {
    rows: enriched,
    total_planned: money.toMajor(enriched.reduce((sum, row) => sum + row.planned_minor, 0)),
    total_actual: money.toMajor(enriched.reduce((sum, row) => sum + row.actual_minor, 0)),
  };
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.CONTROL_ACTIONS = CONTROL_ACTIONS;
exports.evaluateBudgetControl = evaluateBudgetControl;
exports.findBudgetItem = findBudgetItem;
exports.actualSpendMinor = actualSpendMinor;
