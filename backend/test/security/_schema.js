/**
 * The set of tenant-owned tables, derived from the migrations.
 *
 * A table is tenant-owned when it has a `tenant_id` column, whether it is
 * declared in the CREATE TABLE body or added later by an ALTER TABLE. The list
 * is parsed from `backend/migrations/*.sql` so a new tenant table is covered by
 * the tenant-scoping gate as soon as its migration lands — nobody has to
 * remember to update a hardcoded array.
 *
 * The parser is intentionally narrow. It only needs to answer one question
 * ("does this table have a tenant_id column?"), so it reads CREATE TABLE
 * column lists, CREATE TABLE ... LIKE chains and ALTER TABLE ... ADD COLUMN.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const MIGRATIONS_DIR = path.join(BACKEND_ROOT, "migrations");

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
      if (columnMatch && columnMatch[1].toLowerCase() === "tenant_id") {
        entry.tenant = true;
        break;
      }
    }

    tables.set(name, entry);
  }

  const alterRe = /ALTER\s+TABLE\s+`?([A-Za-z0-9_]+)`?\s+([\s\S]*?);/gi;
  while ((match = alterRe.exec(sql)) !== null) {
    const name = match[1].toLowerCase();
    if (!/\bADD\s+(?:COLUMN\s+)?`?tenant_id`?\b/i.test(match[2])) continue;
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
  const hasTenantId = (name, seen = new Set()) => {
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
      const inherited = hasTenantId(entry.like, seen);
      memo.set(name, inherited);
      return inherited;
    }
    memo.set(name, false);
    return false;
  };

  return [...tables.keys()].filter((name) => hasTenantId(name)).sort();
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
  parseTenantTables,
  loadTenantTables,
  stripSqlComments,
  splitColumnList,
};
