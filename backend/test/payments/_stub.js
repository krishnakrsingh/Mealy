/**
 * A tiny in-memory stand-in for the MySQL pool.
 *
 * The payments tests are DB independent: the pool is replaced through the
 * production seam of `src/db/pool.js` (`setPool`) so the services can be
 * exercised without a database.
 *
 * The stub answers a statement with the rows of the first matching rule and
 * records every call.
 */

"use strict";

const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");

// `src/config/index.js` snapshots process.env at require time.
require("dotenv").config({ path: path.join(BACKEND_ROOT, ".env") });

/**
 * @param {{rules?: Array<{match: RegExp|string, rows: Array|Function}>}} [options]
 */
function createDbStub(options = {}) {
  const calls = [];
  let rules = [...(options.rules || [])];

  function resolveRows(sql) {
    for (const rule of rules) {
      const matched =
        typeof rule.match === "string" ? sql.includes(rule.match) : rule.match.test(sql);
      if (!matched) continue;
      return typeof rule.rows === "function" ? rule.rows(sql) : rule.rows;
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
    get lastCall() {
      return calls[calls.length - 1];
    },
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
  };
}

/**
 * Install a stub into the production seams.
 * @param {ReturnType<typeof createDbStub>} stub
 */
function installStub(stub) {
  const pool = require(path.join(BACKEND_ROOT, "src", "db", "pool.js"));
  pool.setPool({
    query: (sql, params) => stub.query(sql, params),
    queryOne: (sql, params) => stub.queryOne(sql, params),
    withTransaction: (fn) => stub.withTransaction(fn),
  });
}

/** Remove the stub from the production seams. */
function uninstallStub() {
  const pool = require(path.join(BACKEND_ROOT, "src", "db", "pool.js"));
  pool.setPool(null);
}

/**
 * Replace `global.fetch` with a canned answer.
 *
 * @param {(url:string, options:object) => {ok?:boolean, status?:number, body?:object}} handler
 * @returns {Function} the restore function
 */
function stubFetch(handler) {
  const original = global.fetch;
  global.fetch = async (url, options = {}) => {
    const answer = handler(String(url), options) || {};
    const body = answer.body === undefined ? {} : answer.body;
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      ok: answer.ok === undefined ? true : Boolean(answer.ok),
      status: answer.status === undefined ? 200 : answer.status,
      text: async () => text,
      json: async () => (typeof body === "string" ? JSON.parse(body) : body),
    };
  };
  return () => {
    global.fetch = original;
  };
}

/**
 * Build a fake Express request / response pair.
 * @param {{tenantId?:number, params?:object, body?:object, query?:object, user?:object}} [options]
 */
function fakeRequest(options = {}) {
  const req = {
    user: options.user || { tenant_id: options.tenantId ?? 1, username: "tester", role: "admin" },
    params: options.params || {},
    body: options.body || {},
    query: options.query || {},
    get: () => undefined,
    ip: "127.0.0.1",
  };
  return req;
}

/**
 * Build a fake Express response that captures the payload.
 */
function fakeResponse() {
  const captured = { statusCode: null, body: null };
  const res = {
    status(code) {
      captured.statusCode = code;
      return res;
    },
    json(payload) {
      captured.body = payload;
      return res;
    },
  };
  return { res, captured };
}

module.exports = {
  BACKEND_ROOT,
  createDbStub,
  installStub,
  uninstallStub,
  stubFetch,
  fakeRequest,
  fakeResponse,
};
