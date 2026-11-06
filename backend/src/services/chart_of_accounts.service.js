/**
 * Chart of accounts.
 *
 * The chart is a tree: five root types (Asset, Liability, Equity, Income,
 * Expense) that carry 17 account types. Group accounts collect other accounts
 * and are never postable; leaf accounts carry a balance.
 *
 * A posting may only target a *postable* account — `assertPostableAccount`
 * is the single gate every write path goes through.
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
/* Reads                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * List the accounts of a tenant.
 * @param {number} tenantId
 * @param {{root_type?:string, account_type?:string, is_active?:number|string, search?:string}} [filters]
 */
exports.listAccountsDB = async (tenantId, filters = {}) => {
  const { query } = pool();
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.root_type) {
    where.push("root_type = ?");
    params.push(filters.root_type);
  }
  if (filters.account_type) {
    where.push("account_type = ?");
    params.push(filters.account_type);
  }
  if (filters.is_active !== undefined && filters.is_active !== null && filters.is_active !== "") {
    where.push("is_active = ?");
    params.push(Number(filters.is_active));
  }
  if (filters.search) {
    where.push("(code LIKE ? OR name LIKE ?)");
    const like = `%${filters.search}%`;
    params.push(like, like);
  }

  return query(
    `SELECT * FROM chart_of_accounts WHERE ${where.join(" AND ")} ORDER BY code ASC`,
    params
  );
};

/**
 * A single account.
 * @param {number} tenantId
 * @param {number} accountId
 */
exports.getAccountDB = async (tenantId, accountId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    "SELECT * FROM chart_of_accounts WHERE id = ? AND tenant_id = ?",
    [accountId, tenantId]
  );
  if (!row) throw AppError.notFound("ACCOUNT_NOT_FOUND", "Account not found");
  return row;
};

/**
 * The account tree of a tenant.
 * @param {number} tenantId
 */
exports.getAccountTreeDB = async (tenantId) => {
  const accounts = await exports.listAccountsDB(tenantId, {});
  return buildAccountTree(accounts);
};

/**
 * Look up an account by its stable logical key.
 * @param {number} tenantId
 * @param {string} systemKey
 */
exports.getAccountBySystemKeyDB = async (tenantId, systemKey) => {
  const { queryOne } = pool();
  return queryOne(
    "SELECT * FROM chart_of_accounts WHERE tenant_id = ? AND system_key = ? LIMIT 1",
    [tenantId, systemKey]
  );
};

/**
 * Every account of the tenant indexed by logical key.
 * @param {number} tenantId
 */
exports.getSystemKeyIndexDB = async (tenantId) => {
  const accounts = await exports.listAccountsDB(tenantId, { is_active: 1 });
  return indexBySystemKey(accounts);
};

/* -------------------------------------------------------------------------- */
/* Writes                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Create an account.
 * @param {number} tenantId
 * @param {object} payload
 * @param {string} [username]
 */
exports.createAccountDB = async (tenantId, payload = {}, username = null) => {
  const { queryOne, withTransaction } = pool();
  const {
    code,
    name,
    account_type,
    root_type,
    parent_id = null,
    is_group = 0,
    is_postable = 1,
    currency = "INR",
    opening_balance = 0,
    description = null,
    system_key = null,
    is_active = 1,
  } = payload;

  if (!code || !name) {
    throw AppError.badRequest("VALIDATION_ERROR", "The code and the name are required");
  }
  if (!isKnownAccountType(account_type)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown account type "${account_type}"`);
  }
  const rootType = root_type || rootTypeOf(account_type);
  if (!ROOT_TYPES.includes(rootType)) {
    throw AppError.badRequest("VALIDATION_ERROR", `Unknown root type "${rootType}"`);
  }
  if (Number(is_group) === 1 && Number(is_postable) === 1) {
    throw AppError.badRequest("VALIDATION_ERROR", "A group account cannot be postable");
  }

  const id = await withTransaction(async (conn) => {
    const [existing] = await conn.query(
      "SELECT id FROM chart_of_accounts WHERE tenant_id = ? AND code = ?",
      [tenantId, code]
    );
    if (existing.length) {
      throw AppError.conflict("ACCOUNT_CODE_EXISTS", `The code "${code}" already exists`);
    }

    const [insert] = await conn.query(
      `INSERT INTO chart_of_accounts
         (tenant_id, code, name, account_type, root_type, parent_id, is_group, is_postable,
          currency, opening_balance, description, system_key, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        code,
        name,
        account_type,
        rootType,
        parent_id,
        Number(is_group),
        Number(is_group) === 1 ? 0 : Number(is_postable),
        currency,
        money.toMajor(money.toMinor(opening_balance, currency), currency),
        description,
        system_key,
        Number(is_active),
        username,
      ]
    );
    return insert.insertId;
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "chart_of_accounts",
        entity_id: id,
        summary: `Account ${code} - ${name} created`,
        after: { code, name, account_type, root_type: rootType },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getAccountDB(tenantId, id);
};

/**
 * Update an account. Only the descriptive columns can change — the code and
 * the tree position are immutable once the account carries postings.
 * @param {number} tenantId
 * @param {number} accountId
 * @param {object} payload
 * @param {string} [username]
 */
exports.updateAccountDB = async (tenantId, accountId, payload = {}, username = null) => {
  const { withTransaction } = pool();
  const current = await exports.getAccountDB(tenantId, accountId);

  const name = payload.name === undefined ? current.name : payload.name;
  const description = payload.description === undefined ? current.description : payload.description;
  const isActive =
    payload.is_active === undefined ? current.is_active : Number(payload.is_active);
  const isPostable =
    payload.is_postable === undefined ? current.is_postable : Number(payload.is_postable);
  const currency = payload.currency || current.currency;
  const openingBalance =
    payload.opening_balance === undefined
      ? current.opening_balance
      : money.toMajor(money.toMinor(payload.opening_balance, currency), currency);

  if (Number(current.is_group) === 1 && Number(isPostable) === 1) {
    throw AppError.badRequest("VALIDATION_ERROR", "A group account cannot be postable");
  }

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE chart_of_accounts
          SET name = ?, description = ?, is_active = ?, is_postable = ?,
              currency = ?, opening_balance = ?
        WHERE id = ? AND tenant_id = ?`,
      [name, description, isActive, isPostable, currency, openingBalance, accountId, tenantId]
    );
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "chart_of_accounts",
        entity_id: accountId,
        summary: `Account ${current.code} updated`,
        after: { name, is_active: isActive, is_postable: isPostable },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return exports.getAccountDB(tenantId, accountId);
};

/**
 * Deactivate an account. Accounts that carry postings are never deleted.
 * @param {number} tenantId
 * @param {number} accountId
 * @param {string} [username]
 */
exports.deleteAccountDB = async (tenantId, accountId, username = null) => {
  const { query, withTransaction } = pool();
  const account = await exports.getAccountDB(tenantId, accountId);

  const postings = await query(
    "SELECT COUNT(*) AS total FROM gl_entries WHERE tenant_id = ? AND account_id = ?",
    [tenantId, accountId]
  );

  if (Number(postings[0]?.total || 0) > 0) {
    await withTransaction(async (conn) => {
      await conn.query(
        "UPDATE chart_of_accounts SET is_active = 0 WHERE id = ? AND tenant_id = ?",
        [accountId, tenantId]
      );
    });
    return { deactivated: true, account: await exports.getAccountDB(tenantId, accountId) };
  }

  await withTransaction(async (conn) => {
    await conn.query("DELETE FROM chart_of_accounts WHERE id = ? AND tenant_id = ?", [
      accountId,
      tenantId,
    ]);
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.DELETE,
        entity: "chart_of_accounts",
        entity_id: accountId,
        summary: `Account ${account.code} deleted`,
        before: { code: account.code, name: account.name },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return { deactivated: false, account };
};

/**
 * Seed the default restaurant chart of accounts for a tenant.
 *
 * Idempotent: an account that already exists (same code) is left alone, so
 * the seed can run on every tenant bootstrap.
 *
 * @param {number} tenantId
 * @param {string} [username]
 * @returns {Promise<{created:number, skipped:number}>}
 */
exports.seedDefaultChartOfAccounts = async (tenantId, username = null) => {
  const { queryOne, withTransaction } = pool();

  const existing = await queryOne(
    "SELECT COUNT(*) AS total FROM chart_of_accounts WHERE tenant_id = ?",
    [tenantId]
  );
  if (Number(existing?.total || 0) > 0) {
    return { created: 0, skipped: DEFAULT_CHART_OF_ACCOUNTS.length };
  }

  let created = 0;
  await withTransaction(async (conn) => {
    const idByCode = new Map();

    for (const entry of DEFAULT_CHART_OF_ACCOUNTS) {
      const parentId = entry.parent_code ? idByCode.get(entry.parent_code) || null : null;
      const isGroup = entry.is_group ? 1 : 0;
      const [insert] = await conn.query(
        `INSERT INTO chart_of_accounts
           (tenant_id, code, name, account_type, root_type, parent_id, is_group, is_postable,
            currency, opening_balance, description, system_key, is_active, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?)`,
        [
          tenantId,
          entry.code,
          entry.name,
          entry.account_type,
          entry.root_type,
          parentId,
          isGroup,
          isGroup === 1 ? 0 : entry.is_postable ? 1 : 0,
          "INR",
          entry.description || null,
          entry.system_key || null,
          username,
        ]
      );
      idByCode.set(entry.code, insert.insertId);
      created += 1;
    }
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.CREATE,
        entity: "chart_of_accounts",
        entity_id: tenantId,
        summary: `Default chart of accounts seeded (${created} accounts)`,
        after: { created },
      },
      { tenant_id: tenantId, username }
    );
  } catch (e) {
    /* audit must not break the operation */
  }

  return { created, skipped: 0 };
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.ROOT_TYPES = ROOT_TYPES;
exports.ACCOUNT_TYPES = ACCOUNT_TYPES;
exports.ACCOUNT_TYPES_BY_ROOT = ACCOUNT_TYPES_BY_ROOT;
exports.DEFAULT_CHART_OF_ACCOUNTS = DEFAULT_CHART_OF_ACCOUNTS;
exports.buildAccountTree = buildAccountTree;
exports.flattenAccountTree = flattenAccountTree;
exports.isPostableAccount = isPostableAccount;
exports.assertPostableAccount = assertPostableAccount;
exports.isKnownAccountType = isKnownAccountType;
exports.rootTypeOf = rootTypeOf;
exports.indexBySystemKey = indexBySystemKey;
exports.formatAmount = formatAmount;
