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
const {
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
} = require("./chart_of_accounts/pure");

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
/* Chart constants + pure helpers moved to ./chart_of_accounts/pure.js (facade split). */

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
