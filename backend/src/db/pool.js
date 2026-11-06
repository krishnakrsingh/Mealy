/**
 * Database access layer.
 *
 * - `query(sql, params)` — parameterised query on the shared pool.
 * - `withTransaction(fn)` — runs `fn(conn)` inside a transaction with rollback on error.
 *
 * RULES enforced here:
 *  1. NEVER build SQL by string interpolation of user input. Use `?` placeholders.
 *  2. Every tenant-scoped query MUST filter on `tenant_id`.
 */

const { getMySqlPromiseConnection } = require("../config/mysql.db");

/**
 * Test seam.
 *
 * When `RESTROPRO_DB_STUB` is set to the path of a module that exports
 * `{ query, queryOne, withTransaction, ... }`, the pool delegates to it
 * instead of opening a MySQL connection. This lets the integration tests boot
 * the real Express app without a database. It is inert in production: the
 * variable is never set, so the behaviour is byte-for-byte identical.
 *
 * The stub can also be installed programmatically via `setPool()`.
 */
let poolOverride = null;

/**
 * Replace the pool implementation (tests only).
 * @param {object|null} override
 */
function setPool(override) {
  poolOverride = override || null;
}

/**
 * The pool implementation currently in use.
 * @returns {object|null}
 */
function getPool() {
  if (poolOverride) return poolOverride;
  const stubPath = process.env.RESTROPRO_DB_STUB;
  if (stubPath) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const stub = require(stubPath);
    poolOverride = stub;
    return poolOverride;
  }
  return null;
}

/**
 * Run a parameterised query on a pooled connection.
 * @param {string} sql
 * @param {Array} [params]
 * @returns {Promise<Array>} rows
 */
async function query(sql, params = []) {
  const override = getPool();
  if (override) return override.query(sql, params);
  const conn = await getMySqlPromiseConnection();
  try {
    const [rows] = await conn.query(sql, params);
    return rows;
  } finally {
    conn.release();
  }
}

/**
 * Run a parameterised query and return the first row (or null).
 * @param {string} sql
 * @param {Array} [params]
 */
async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows.length ? rows[0] : null;
}

/**
 * Acquire a single connection for an operation that must stay on one session
 * (e.g. a MySQL advisory lock: the lock lives only on the connection that
 * took it, so `GET_LOCK`, the work and `RELEASE_LOCK` must be the same
 * session).
 *
 * The caller MUST call `release()` when finished, normally in a finally.
 *
 * @returns {Promise<{query: (sql:string, params?:Array) => Promise<any[]>, release: () => void}>}
 */
async function getConnection() {
  const override = getPool();
  if (override) {
    if (typeof override.getConnection === "function") return override.getConnection();
    /* An injected pool that has no `getConnection` (e.g. the stubbed test
       pool) shares one session: answer on the same object. */
    return {
      query: (sql, params = []) => override.query(sql, params),
      release: () => {},
    };
  }

  const conn = await getMySqlPromiseConnection();
  return {
    query: (sql, params = []) => conn.query(sql, params).then(([rows]) => rows),
    release: () => conn.release(),
  };
}

/**
 * Execute within a transaction. The callback receives a dedicated connection.
 * The callback MUST use `conn.execute`/`conn.query` — never the pool — so it
 * participates in the transaction.
 *
 * @param {(conn: import('mysql2/promise').PoolConnection) => Promise<any>} fn
 * @returns {Promise<any>} whatever fn resolves to
 */
async function withTransaction(fn) {
  const override = getPool();
  if (override) return override.withTransaction(fn);
  const conn = await getMySqlPromiseConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    try {
      await conn.rollback();
    } catch (rollbackError) {
      console.error("Transaction rollback failed:", rollbackError.message);
    }
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Acquire a row lock with `SELECT ... FOR UPDATE` inside a transaction.
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {string} sql
 * @param {Array} params
 */
async function lockRows(conn, sql, params = []) {
  const [rows] = await conn.query(`${sql} FOR UPDATE`, params);
  return rows;
}

/**
 * Build a safe IN clause with placeholders.
 * @param {Array} values
 * @returns {{sql: string, params: Array}}
 */
function inClause(values) {
  const list = (values || []).filter((v) => v !== null && v !== undefined);
  if (list.length === 0) return { sql: "NULL", params: [] };
  return { sql: list.map(() => "?").join(","), params: list };
}

/**
 * Build a safe SET clause from an object of column -> value.
 * Only simple identifiers are allowed as column names.
 * @param {Object} data
 * @returns {{sql: string, params: Array}}
 */
function setClause(data) {
  const keys = Object.keys(data || {}).filter(
    (k) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && data[k] !== undefined
  );
  if (keys.length === 0) return { sql: "", params: [] };
  return {
    sql: keys.map((k) => `${k} = ?`).join(", "),
    params: keys.map((k) => data[k]),
  };
}

/**
 * Build a safe INSERT column list.
 * @param {Object} data
 */
function insertClause(data) {
  const keys = Object.keys(data || {}).filter((k) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
  return {
    columns: keys,
    sql: keys.map((k) => `${k}`).join(", "),
    placeholders: keys.map(() => "?").join(", "),
    params: keys.map((k) => data[k]),
  };
}

module.exports = {
  query,
  queryOne,
  withTransaction,
  getConnection,
  lockRows,
  inClause,
  setClause,
  insertClause,
  setPool,
  getPool,
};
