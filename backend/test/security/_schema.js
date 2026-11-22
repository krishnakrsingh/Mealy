/**
 * The set of tenant-owned tables, derived from the migrations.
 *
 * A table is tenant-owned when it carries a tenant-scoping column (see
 * TENANT_KEY_COLUMNS), whether that column is declared in the CREATE TABLE body
 * or added later by an ALTER TABLE. `tenant_id` is the canonical name, but
 * migrations have used several names for the same "this row belongs to one
 * tenant/owner" concept, so all of them are recognised — otherwise a new table
 * keyed by, say, `company_id` would silently escape the tenant-scoping gate.
 *
 * Tables that are genuinely global / platform-level are excluded through the
 * explicit, reviewed SHARED_TABLES allowlist below. The list itself is still
 * parsed from `backend/migrations/*.sql` so a new tenant table is covered as
 * soon as its migration lands — nobody has to remember to update a hardcoded
 * array of tenant tables.
 *
 * The parser is intentionally narrow. It only needs to answer one question
 * ("does this table have a tenant-scoping column?"), so it reads CREATE TABLE
 * column lists, CREATE TABLE ... LIKE chains and ALTER TABLE ... ADD COLUMN.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const MIGRATIONS_DIR = path.join(BACKEND_ROOT, "migrations");

/**
 * Column names that mark a row as belonging to exactly one tenant (or
 * tenant-owner). `tenant_id` is the canonical name; the others are accepted
 * because a migration may key a table by any of them. Matching on the literal
 * `tenant_id` alone left such tables invisible to the tenant-scoping gate.
 */
const TENANT_KEY_COLUMNS = new Set([
  "tenant_id",
  "company_id",
  "organization_id",
  "account_id",
]);

/**
 * Tables that are genuinely global / platform-level and therefore MUST NOT be
 * treated as tenant-owned, even when they carry a column named in
 * TENANT_KEY_COLUMNS. For example `account_sessions.account_id` references a
 * platform login account (one login, many companies), not a POS tenant, and
 * those rows are addressed by capability token rather than a tenant filter.
 *
 * This is an explicit allowlist that is reviewed separately. Adding a table
 * here means its queries are no longer checked for a tenant predicate, so new
 * entries must be justified in review (fail closed: when in doubt, leave a
 * table OUT of this list so its queries are scrutinised).
 */
const SHARED_TABLES = new Set([
  // Global reference / configuration data
  "exchange_rates",
  "feature_flags",
  "payment_gateways",
  "plans",
  "plan_prices",
  "storage_quotas",
  "permissions",
  "role_permissions",
  // Platform identity / account-level auth (capability-token based)
  "accounts",
  "account_email_verifications",
  "account_password_resets",
  "account_sessions",
  "superadmins",
  "agents",
  "tenants",
  // Platform operations
  "announcements",
  "job_runs",
  "two_factor_challenges",
  "two_factor_recovery_codes",
]);

/** Remove `-- line` and `/* block *\/` comments so their parentheses and
 * commas do not confuse the column splitter. */
function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*--.*$/gm, " ")
    .replace(/--[^\n]*/g, " ");
}

/**
 * Split a CREATE TABLE body on top-level commas.
 * @param {string} body
 * @returns {string[]}
 */
function splitColumnList(body) {
  const out = [];
  let depth = 0;
  let current = "";
  let quote = null;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (ch === "\\") {
        current += body[i + 1] || "";
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim()) out.push(current.trim());
  return out;
}

/** Index of the `)` that closes the `(` at `openIndex`, or -1. */
function matchingParen(sql, openIndex) {
  let depth = 0;
  let quote = null;

  for (let i = openIndex; i < sql.length; i += 1) {
    const ch = sql[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }

  return -1;
}

/**
 * Parse table definitions out of one migration's SQL.
 *
 * @param {string} sqlText
 * @param {Map<string,{tenant:boolean, like:string|null}>} tables
 */
function collectTables(sqlText, tables) {
  const sql = stripSqlComments(sqlText);

  const createRe =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_]+)`?\s*(\(|LIKE\s+`?([A-Za-z0-9_]+)`?)/gi;

  let match;
  while ((match = createRe.exec(sql)) !== null) {
    const name = match[1].toLowerCase();
    const entry = tables.get(name) || { tenant: false, like: null };

    if (match[2].toUpperCase().startsWith("LIKE")) {
      entry.like = match[3].toLowerCase();
      tables.set(name, entry);
      continue;
    }

    const openIndex = createRe.lastIndex - 1;
    const closeIndex = matchingParen(sql, openIndex);
    if (closeIndex === -1) {
      tables.set(name, entry);
      continue;
    }

    const columns = splitColumnList(sql.slice(openIndex + 1, closeIndex));
    for (const column of columns) {
      const columnMatch = column.match(/^`?([A-Za-z0-9_]+)`?\s+/);
      if (columnMatch && TENANT_KEY_COLUMNS.has(columnMatch[1].toLowerCase())) {
        entry.tenant = true;
        break;
      }
    }

    tables.set(name, entry);
  }

  const alterRe = /ALTER\s+TABLE\s+`?([A-Za-z0-9_]+)`?\s+([\s\S]*?);/gi;
  const addTenantKeyRe = new RegExp(
    `\\bADD\\s+(?:COLUMN\\s+)?\`?(?:${[...TENANT_KEY_COLUMNS].join("|")})\\b`,
    "i"
  );
  while ((match = alterRe.exec(sql)) !== null) {
    const name = match[1].toLowerCase();
    if (!addTenantKeyRe.test(match[2])) continue;
    const entry = tables.get(name) || { tenant: false, like: null };
    entry.tenant = true;
    tables.set(name, entry);
  }
}

/**
 * Parse the tenant-owned table names out of a set of migration sources.
 *
 * @param {Array<{name:string, sql:string}>} migrations
 * @returns {string[]} sorted table names
 */
function parseTenantTables(migrations) {
  const tables = new Map();
  for (const migration of migrations) collectTables(migration.sql, tables);

  const memo = new Map();
  const hasTenantKey = (name, seen = new Set()) => {
    if (memo.has(name)) return memo.get(name);
    if (seen.has(name)) return false;
    seen.add(name);

    const entry = tables.get(name);
    if (!entry) return false;
    if (entry.tenant) {
      memo.set(name, true);
      return true;
    }
    if (entry.like) {
      const inherited = hasTenantKey(entry.like, seen);
      memo.set(name, inherited);
      return inherited;
    }
    memo.set(name, false);
    return false;
  };

  return [...tables.keys()]
    .filter((name) => !SHARED_TABLES.has(name) && hasTenantKey(name))
    .sort();
}

/**
 * Read the migration directory and return its tenant-owned tables.
 * @param {string} [dir]
 * @returns {string[]}
 */
function loadTenantTables(dir = MIGRATIONS_DIR) {
  const migrations = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => ({ name: file, sql: fs.readFileSync(path.join(dir, file), "utf8") }));
  return parseTenantTables(migrations);
}

module.exports = {
  BACKEND_ROOT,
  MIGRATIONS_DIR,
  TENANT_KEY_COLUMNS,
  SHARED_TABLES,
  parseTenantTables,
  loadTenantTables,
  stripSqlComments,
  splitColumnList,
};
