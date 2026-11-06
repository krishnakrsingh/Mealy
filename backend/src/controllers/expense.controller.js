/**
 * Expense controller.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");

const expense = require("../services/expense.service");

/**
 * Run a handler and translate a failure into an AppError.
 * @param {Function} fn
 */
function handle(fn) {
  return async (req, res) => {
    try {
      const result = await fn(req, res);
      if (result !== undefined && !res.headersSent) {
        return res.status(200).json({ success: true, data: result });
      }
      return result;
    } catch (error) {
      if (error && error.status) throw error;
      console.error(error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

exports.getExpenses = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const rows = await expense.listExpensesDB(tenantId, {
    category: req.query.category,
    from: req.query.from,
    to: req.query.to,
    outlet_id: req.query.outlet_id,
    scope: req.query.scope,
    limit: req.query.limit,
  });

  return rows.map((row) => ({
    ...row,
    amount_minor: money.toMinor(row.amount),
    amount_formatted: money.format(money.toMinor(row.amount)),
  }));
});

exports.getExpense = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  const row = await expense.getExpenseDB(tenantId, req.params.id);
  return {
    ...row,
    amount_minor: money.toMinor(row.amount),
    amount_formatted: money.format(money.toMinor(row.amount)),
  };
});

exports.createExpense = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const created = await expense.createExpenseDB(tenantId, req.body, req.user.username);
  res.status(201).json({ success: true, data: created });
});

exports.updateExpense = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return expense.updateExpenseDB(tenantId, req.params.id, req.body, req.user.username);
});

exports.deleteExpense = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return expense.deleteExpenseDB(tenantId, req.params.id, req.user.username);
});

exports.getMonthlySummary = handle(async (req) => {
  const tenantId = req.user.tenant_id;
  return expense.getMonthlySummaryDB(tenantId, {
    from: req.query.from,
    to: req.query.to,
    outlet_id: req.query.outlet_id,
  });
});
