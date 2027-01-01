"use strict";

/**
 * Shared DB-free and query-runner helpers for the read-only AI tool registry.
 * Extracted from ai_tools.service.js (DEBT-01).
 */

const { query, queryOne } = require("../../db/pool");
const money = require("../../utils/money");

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

/** The date windows the tools understand. */
const DATE_TYPES = [
  "today",
  "yesterday",
  "last_7days",
  "this_month",
  "last_month",
  "custom",
  "all",
];

/**
 * Build the WHERE fragments of a date window.
 *
 * The fragments are literal SQL, the values are bound parameters.
 *
 * @param {string} column the date column, e.g. "i.created_at"
 * @param {string} type one of {@link DATE_TYPES}
 * @param {string|null} from
 * @param {string|null} to
 * @returns {{fragments: string[], params: Array}}
 */
function dateFragments(column, type = "today", from = null, to = null) {
  const fragments = [];
  const params = [];

  switch (type) {
    case "custom":
      fragments.push(`DATE(${column}) >= ?`, `DATE(${column}) <= ?`);
      params.push(from, to);
      break;
    case "today":
      fragments.push(`DATE(${column}) = CURDATE()`);
      break;
    case "yesterday":
      fragments.push(`DATE(${column}) = DATE_SUB(CURDATE(), INTERVAL 1 DAY)`);
      break;
    case "last_7days":
      fragments.push(
        `DATE(${column}) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)`,
        `DATE(${column}) <= CURDATE()`
      );
      break;
    case "this_month":
      fragments.push(
        `YEAR(${column}) = YEAR(NOW())`,
        `MONTH(${column}) = MONTH(NOW())`
      );
      break;
    case "last_month":
      fragments.push(
        `MONTH(${column}) = MONTH(DATE_ADD(NOW(), INTERVAL -1 MONTH))`,
        `YEAR(${column}) = YEAR(DATE_ADD(NOW(), INTERVAL -1 MONTH))`
      );
      break;
    case "all":
      break;
    default:
      fragments.push(`DATE(${column}) = CURDATE()`);
      break;
  }

  return { fragments, params };
}

/**
 * Normalise the arguments of a tool call.
 * @param {object} args
 * @returns {{type:string, from:?string, to:?string, limit:number}}
 */
function normaliseArgs(args = {}) {
  const type = DATE_TYPES.includes(args.type) ? args.type : "today";
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 100);
  return {
    type,
    from: args.from || null,
    to: args.to || null,
    limit,
  };
}

/**
 * A date-range JSON schema fragment shared by the tools.
 * @param {string} description
 */
function rangeProperties(description) {
  return {
    type: { type: "string", enum: DATE_TYPES, description: "The period to report on." },
    from: { type: "string", description: "Start date (YYYY-MM-DD), only with type=custom." },
    to: { type: "string", description: "End date (YYYY-MM-DD), only with type=custom." },
  };
}

/**
 * The database handle of a context — injectable for the tests.
 * @param {object} ctx
 */
function dbOf(ctx) {
  return (ctx && ctx.db) || { query, queryOne };
}

/**
 * Run a tenant-scoped query.
 * @param {object} ctx
 * @param {string} sql
 * @param {Array} params
 */
async function run(ctx, sql, params) {
  return dbOf(ctx).query(sql, params);
}

/**
 * Run a tenant-scoped query and return the first row.
 * @param {object} ctx
 * @param {string} sql
 * @param {Array} params
 */
async function runOne(ctx, sql, params) {
  const rows = await run(ctx, sql, params);
  return rows && rows.length ? rows[0] : null;
}

/**
 * A number, never NaN.
 * @param {*} value
 */
function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}


module.exports = {
  DATE_TYPES,
  dateFragments,
  normaliseArgs,
  rangeProperties,
  dbOf,
  run,
  runOne,
  num,
};
