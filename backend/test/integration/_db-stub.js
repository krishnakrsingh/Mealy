/**
 * An in-memory stand-in for the MySQL pool.
 *
 * It records every statement that the application issues and answers with
 * canned rows, so the integration tests can boot the REAL Express app
 * (src/app.js) without a database.
 *
 * The stub is installed through two production-code seams that are inert
 * unless a test installs them:
 *   - `src/config/mysql.db.js` → `setConnectionFactory()`
 *   - `src/db/pool.js`         → `setPool()`
 */

"use strict";

const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");

// `src/config/index.js` snapshots `process.env` at require time, so the
// environment has to be loaded before anything under `src/` is required.
require("dotenv").config({ path: path.join(BACKEND_ROOT, ".env") });

/**
 * @typedef {object} StubRule
 * @property {RegExp|string} match a substring or a regular expression
 * @property {Array|Function} rows the rows to return (or a function of the SQL)
 */

/**
 * Build a stub pool.
 *
 * @param {{ rules?: StubRule[] }} [options]
 */
function createDbStub(options = {}) {
  /** @type {Array<{sql:string, params:any[]}>} */
  const calls = [];
  /** @type {StubRule[]} */
  let rules = [...(options.rules || [])];

  function resolveRows(sql) {
    for (const rule of rules) {
      // Skip generic user rules if this is an RBAC join query
      if (/user_roles/i.test(sql) || /user_permissions/i.test(sql) || /role_permissions/i.test(sql)) {
        if (/users/i.test(String(rule.match)) && !/user_roles/i.test(String(rule.match))) {
          continue;
        }
      }
      const matched =
        typeof rule.match === "string" ? sql.includes(rule.match) : rule.match.test(sql);
      if (!matched) continue;
      return typeof rule.rows === "function" ? rule.rows(sql) : rule.rows;
    }

    // Default RBAC stub for integration tests that don't explicitly mock role_permissions
    if (/user_roles/i.test(sql) || /user_permissions/i.test(sql) || /role_permissions/i.test(sql)) {
      const userRule = rules.find((r) => r.match && /users/i.test(String(r.match)));
      if (userRule) {
        const rows = typeof userRule.rows === "function" ? userRule.rows("") : userRule.rows;
        const u = Array.isArray(rows) && rows[0] ? rows[0] : null;
        if (u) {
          if (Array.isArray(u.permissions)) {
            return u.permissions.map((c) => ({ code: c }));
          }
          if (typeof u.scope === "string") {
            const sc = u.scope.toUpperCase();
            if (sc === "POS") return [{ code: "pos.access" }, { code: "pos.order.create" }, { code: "orders.view" }, { code: "orders.cancel" }];
            if (sc === "KITCHEN") return [{ code: "kitchen.kot.view" }, { code: "kitchen.view" }];
            if (sc === "SETTINGS") return [{ code: "settings.general" }, { code: "staff.view" }, { code: "staff.create" }];
          }
        }
      }
      return [{ code: "*" }];
    }

    return [];
  }

  async function run(sql, params = []) {
    calls.push({ sql: String(sql), params });
    const rows = resolveRows(String(sql));
    return [rows, []];
  }

  const connection = {
    query: run,
    execute: run,
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };

  return {
    calls,
    /** The last recorded statement. */
    get lastCall() {
      return calls[calls.length - 1];
    },
    /** Every recorded statement whose SQL contains `needle`. */
    callsMatching(needle) {
      return calls.filter((c) => c.sql.includes(needle));
    },
    reset() {
      calls.length = 0;
    },
    setRules(next) {
      rules = [...next];
    },
    async query(sql, params = []) {
      const [rows] = await run(sql, params);
      return rows;
    },
    async queryOne(sql, params = []) {
      const [rows] = await run(sql, params);
      if (!Array.isArray(rows)) return null;
      return rows.length ? rows[0] : null;
    },
    async withTransaction(fn) {
      return fn(connection);
    },
    async connectionFactory() {
      return connection;
    },
  };
}

/**
 * Install a stub into the production seams.
 * @param {ReturnType<typeof createDbStub>} stub
 */
function installStub(stub) {
  const mysql = require(path.join(BACKEND_ROOT, "src", "config", "mysql.db.js"));
  const pool = require(path.join(BACKEND_ROOT, "src", "db", "pool.js"));
  mysql.setConnectionFactory(() => stub.connectionFactory());
  pool.setPool({
    query: (sql, params) => stub.query(sql, params),
    queryOne: (sql, params) => stub.queryOne(sql, params),
    withTransaction: (fn) => stub.withTransaction(fn),
  });
}

/** Remove the stub from the production seams. */
function uninstallStub() {
  const mysql = require(path.join(BACKEND_ROOT, "src", "config", "mysql.db.js"));
  const pool = require(path.join(BACKEND_ROOT, "src", "db", "pool.js"));
  mysql.setConnectionFactory(null);
  pool.setPool(null);
}

module.exports = { createDbStub, installStub, uninstallStub, BACKEND_ROOT };
