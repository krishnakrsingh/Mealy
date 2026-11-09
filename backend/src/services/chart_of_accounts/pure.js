/**
 * Pure chart-of-accounts helpers (no DB access).
 * Extracted from ../chart_of_accounts.service.js (facade): the chart constants
 * and every helper the posting gate depends on are unit-testable without
 * MySQL. The facade keeps every DB query; the export surface stays identical.
 */
const { AppError } = require("../../utils/errors");
const money = require("../../utils/money");

/* Constants                                                                    */
/* -------------------------------------------------------------------------- */

/** The five statement groups. */
const ROOT_TYPES = ["Asset", "Liability", "Equity", "Income", "Expense"];

/**
 * The 17 account types.
 * `rootType` is the default statement group; a row may override it (GST input
 * credit is an asset, GST output is a liability, both are `tax` typed).
 */
const ACCOUNT_TYPES = [
  { type: "asset", rootType: "Asset", normalBalance: "debit" },
  { type: "current_asset", rootType: "Asset", normalBalance: "debit" },
  { type: "fixed_asset", rootType: "Asset", normalBalance: "debit" },
  { type: "contra_asset", rootType: "Asset", normalBalance: "credit" },
  { type: "receivable", rootType: "Asset", normalBalance: "debit" },
  { type: "liability", rootType: "Liability", normalBalance: "credit" },
  { type: "current_liability", rootType: "Liability", normalBalance: "credit" },
  { type: "long_term_liability", rootType: "Liability", normalBalance: "credit" },
  { type: "payable", rootType: "Liability", normalBalance: "credit" },
  { type: "equity", rootType: "Equity", normalBalance: "credit" },
  { type: "income", rootType: "Income", normalBalance: "credit" },
  { type: "contra_income", rootType: "Income", normalBalance: "debit" },
  { type: "other_income", rootType: "Income", normalBalance: "credit" },
  { type: "expense", rootType: "Expense", normalBalance: "debit" },
  { type: "direct_expense", rootType: "Expense", normalBalance: "debit" },
  { type: "indirect_expense", rootType: "Expense", normalBalance: "debit" },
  { type: "tax", rootType: "Expense", normalBalance: "debit" },
];

/** The account types of a root type. */
const ACCOUNT_TYPES_BY_ROOT = ACCOUNT_TYPES.reduce((acc, item) => {
  acc[item.rootType] = acc[item.rootType] || [];
  acc[item.rootType].push(item.type);
  return acc;
}, {});

/**
 * The default restaurant chart of accounts.
 *
 * `system_key` is the stable logical name the posting engine and the payment
 * entry service use to find an account without hard-coding ids.
 */
const DEFAULT_CHART_OF_ACCOUNTS = [
  /* --- Assets ---------------------------------------------------------- */
  { code: "1000", name: "Assets", account_type: "asset", root_type: "Asset", is_group: 1, system_key: null },
  { code: "1100", name: "Current Assets", account_type: "current_asset", root_type: "Asset", is_group: 1, parent_code: "1000", system_key: null },
  { code: "1110", name: "Cash in Hand", account_type: "current_asset", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "cash_in_hand" },
  { code: "1120", name: "Bank Accounts", account_type: "current_asset", root_type: "Asset", is_group: 1, parent_code: "1100", system_key: null },
  { code: "1121", name: "Bank Account - Primary", account_type: "current_asset", root_type: "Asset", is_postable: 1, parent_code: "1120", system_key: "bank_primary" },
  { code: "1122", name: "Bank Account - Secondary", account_type: "current_asset", root_type: "Asset", is_postable: 1, parent_code: "1120", system_key: "bank_secondary" },
  { code: "1130", name: "Card Settlement Receivable", account_type: "receivable", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "card_settlement_receivable" },
  { code: "1140", name: "UPI Receivable", account_type: "receivable", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "upi_receivable" },
  { code: "1150", name: "Accounts Receivable - Customers", account_type: "receivable", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "accounts_receivable" },
  { code: "1160", name: "Inventory", account_type: "current_asset", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "inventory" },
  { code: "1170", name: "Prepaid Expenses", account_type: "current_asset", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "prepaid_expenses" },
  { code: "1180", name: "GST Input Credit Receivable", account_type: "tax", root_type: "Asset", is_postable: 1, parent_code: "1100", system_key: "gst_input_receivable" },
  { code: "1200", name: "Fixed Assets", account_type: "fixed_asset", root_type: "Asset", is_group: 1, parent_code: "1000", system_key: null },
  { code: "1210", name: "Furniture and Fixtures", account_type: "fixed_asset", root_type: "Asset", is_postable: 1, parent_code: "1200", system_key: "furniture_fixture" },
  { code: "1220", name: "Kitchen Equipment", account_type: "fixed_asset", root_type: "Asset", is_postable: 1, parent_code: "1200", system_key: "kitchen_equipment" },
  { code: "1230", name: "Computers and Software", account_type: "fixed_asset", root_type: "Asset", is_postable: 1, parent_code: "1200", system_key: "computers_software" },
  { code: "1300", name: "Accumulated Depreciation", account_type: "contra_asset", root_type: "Asset", is_group: 1, parent_code: "1000", system_key: null },
  { code: "1310", name: "Accumulated Depreciation", account_type: "contra_asset", root_type: "Asset", is_postable: 1, parent_code: "1300", system_key: "accumulated_depreciation" },

  /* --- Liabilities ------------------------------------------------------ */
  { code: "2000", name: "Liabilities", account_type: "liability", root_type: "Liability", is_group: 1, system_key: null },
  { code: "2100", name: "Current Liabilities", account_type: "current_liability", root_type: "Liability", is_group: 1, parent_code: "2000", system_key: null },
  { code: "2110", name: "Accounts Payable - Suppliers", account_type: "payable", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "accounts_payable" },
  { code: "2120", name: "GST Output Payable", account_type: "tax", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "gst_output_payable" },
  { code: "2130", name: "Salaries Payable", account_type: "current_liability", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "payroll_payable" },
  { code: "2140", name: "Customer Advances", account_type: "current_liability", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "customer_advance" },
  { code: "2150", name: "Card Settlement Payable", account_type: "current_liability", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "card_settlement_payable" },
  { code: "2160", name: "Rent Payable", account_type: "current_liability", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "rent_payable" },
  { code: "2170", name: "Utilities Payable", account_type: "current_liability", root_type: "Liability", is_postable: 1, parent_code: "2100", system_key: "utilities_payable" },
  { code: "2200", name: "Long Term Liabilities", account_type: "long_term_liability", root_type: "Liability", is_group: 1, parent_code: "2000", system_key: null },
  { code: "2210", name: "Long Term Loan", account_type: "long_term_liability", root_type: "Liability", is_postable: 1, parent_code: "2200", system_key: "long_term_loan" },

  /* --- Equity ----------------------------------------------------------- */
  { code: "3000", name: "Equity", account_type: "equity", root_type: "Equity", is_group: 1, system_key: null },
  { code: "3100", name: "Owner's Capital", account_type: "equity", root_type: "Equity", is_postable: 1, parent_code: "3000", system_key: "capital" },
  { code: "3200", name: "Retained Earnings", account_type: "equity", root_type: "Equity", is_postable: 1, parent_code: "3000", system_key: "retained_earnings" },

  /* --- Income ----------------------------------------------------------- */
  { code: "4000", name: "Income", account_type: "income", root_type: "Income", is_group: 1, system_key: null },
  { code: "4100", name: "Food Sales", account_type: "income", root_type: "Income", is_postable: 1, parent_code: "4000", system_key: "food_sales" },
  { code: "4200", name: "Beverage Sales", account_type: "income", root_type: "Income", is_postable: 1, parent_code: "4000", system_key: "beverage_sales" },
  { code: "4300", name: "Service Charge Income", account_type: "income", root_type: "Income", is_postable: 1, parent_code: "4000", system_key: "service_charge_income" },
  { code: "4400", name: "Delivery Income", account_type: "income", root_type: "Income", is_postable: 1, parent_code: "4000", system_key: "delivery_income" },
  { code: "4500", name: "Discounts Given", account_type: "contra_income", root_type: "Income", is_postable: 1, parent_code: "4000", system_key: "discount_given" },
  { code: "4600", name: "Other Income", account_type: "other_income", root_type: "Income", is_group: 1, parent_code: "4000", system_key: null },
  { code: "4610", name: "Miscellaneous Income", account_type: "other_income", root_type: "Income", is_postable: 1, parent_code: "4600", system_key: "other_income" },

  /* --- Expenses --------------------------------------------------------- */
  { code: "5000", name: "Expenses", account_type: "expense", root_type: "Expense", is_group: 1, system_key: null },
  { code: "5100", name: "Direct Expenses", account_type: "direct_expense", root_type: "Expense", is_group: 1, parent_code: "5000", system_key: null },
  { code: "5110", name: "Food Cost", account_type: "direct_expense", root_type: "Expense", is_postable: 1, parent_code: "5100", system_key: "food_cost" },
  { code: "5120", name: "Beverage Cost", account_type: "direct_expense", root_type: "Expense", is_postable: 1, parent_code: "5100", system_key: "beverage_cost" },
  { code: "5130", name: "Packaging Cost", account_type: "direct_expense", root_type: "Expense", is_postable: 1, parent_code: "5100", system_key: "packaging_cost" },
  { code: "5200", name: "Indirect Expenses", account_type: "indirect_expense", root_type: "Expense", is_group: 1, parent_code: "5000", system_key: null },
  { code: "5210", name: "Rent Expense", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "rent_expense" },
  { code: "5220", name: "Salaries and Wages", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "salary_expense" },
  { code: "5230", name: "Electricity and Utilities", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "utilities_expense" },
  { code: "5240", name: "Marketing and Advertising", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "marketing_expense" },
  { code: "5250", name: "Repairs and Maintenance", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "maintenance_expense" },
  { code: "5260", name: "Insurance Expense", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "insurance_expense" },
  { code: "5270", name: "Office and Admin Expense", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "admin_expense" },
  { code: "5280", name: "Bank Charges", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "bank_charges" },
  { code: "5290", name: "Depreciation Expense", account_type: "indirect_expense", root_type: "Expense", is_postable: 1, parent_code: "5200", system_key: "depreciation_expense" },
  { code: "5300", name: "Taxes", account_type: "tax", root_type: "Expense", is_group: 1, parent_code: "5000", system_key: null },
  { code: "5310", name: "Taxes Paid", account_type: "tax", root_type: "Expense", is_postable: 1, parent_code: "5300", system_key: "taxes_paid" },
];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Is the account type known?
 * @param {string} type
 */
function isKnownAccountType(type) {
  return ACCOUNT_TYPES.some((item) => item.type === String(type || ""));
}

/**
 * The default statement group of an account type.
 * @param {string} type
 * @returns {string|null}
 */
function rootTypeOf(type) {
  const found = ACCOUNT_TYPES.find((item) => item.type === String(type || ""));
  return found ? found.rootType : null;
}

/**
 * Build the account tree from a flat list.
 *
 * Accounts whose parent is missing are attached to the virtual root so a
 * partially migrated chart still renders.
 *
 * @param {Array<object>} accounts
 * @returns {Array<object>} the roots, each with a `children` array
 */
function buildAccountTree(accounts) {
  const list = Array.isArray(accounts) ? accounts.slice() : [];
  const byId = new Map();
  for (const account of list) byId.set(Number(account.id), { ...account, children: [] });

  const roots = [];
  for (const node of byId.values()) {
    const parentId = node.parent_id === null || node.parent_id === undefined ? null : Number(node.parent_id);
    if (parentId === null || !byId.has(parentId)) {
      roots.push(node);
      continue;
    }
    byId.get(parentId).children.push(node);
  }

  const sortNodes = (nodes) => {
    nodes.sort((a, b) => String(a.code || "").localeCompare(String(b.code || "")));
    for (const node of nodes) sortNodes(node.children);
    return nodes;
  };

  return sortNodes(roots);
}

/**
 * Flatten a tree back into a list, depth first, with the depth of every node.
 * @param {Array<object>} tree
 * @returns {Array<object>}
 */
function flattenAccountTree(tree) {
  const out = [];
  const walk = (nodes, depth) => {
    for (const node of nodes || []) {
      const children = node.children || [];
      out.push({ ...node, children: undefined, depth });
      walk(children, depth + 1);
    }
  };
  walk(tree, 0);
  return out;
}

/**
 * Can money be posted to this account?
 * @param {object} account
 * @returns {boolean}
 */
function isPostableAccount(account) {
  if (!account) return false;
  if (Number(account.is_group) === 1) return false;
  if (Number(account.is_postable) === 0) return false;
  if (Number(account.is_active) === 0) return false;
  return true;
}

/**
 * Throw unless the account can receive a posting.
 * @param {object} account
 * @param {string} [label]
 */
function assertPostableAccount(account, label = "account") {
  if (!account) {
    throw AppError.badRequest("ACCOUNT_NOT_FOUND", `The ${label} does not exist`);
  }
  if (Number(account.is_group) === 1) {
    throw AppError.badRequest(
      "ACCOUNT_NOT_POSTABLE",
      `The ${label} "${account.name}" is a group account and cannot receive a posting`
    );
  }
  if (Number(account.is_postable) === 0) {
    throw AppError.badRequest(
      "ACCOUNT_NOT_POSTABLE",
      `The ${label} "${account.name}" is not postable`
    );
  }
  if (Number(account.is_active) === 0) {
    throw AppError.badRequest(
      "ACCOUNT_INACTIVE",
      `The ${label} "${account.name}" is inactive`
    );
  }
  return account;
}

/**
 * Index the accounts by their `system_key`.
 * @param {Array<object>} accounts
 * @returns {Object<string, object>}
 */
function indexBySystemKey(accounts) {
  const out = {};
  for (const account of accounts || []) {
    if (!account || !account.system_key) continue;
    out[String(account.system_key)] = account;
  }
  return out;
}

/**
 * Format a stored DECIMAL for the API: minor units plus a readable string.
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

module.exports = {
  ROOT_TYPES,
  ACCOUNT_TYPES,
  ACCOUNT_TYPES_BY_ROOT,
  DEFAULT_CHART_OF_ACCOUNTS,
  isKnownAccountType,
  rootTypeOf,
  buildAccountTree,
  flattenAccountTree,
  isPostableAccount,
  assertPostableAccount,
  indexBySystemKey,
  formatAmount,
};
