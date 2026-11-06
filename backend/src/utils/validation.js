/**
 * Shared request validation helpers built on express-validator.
 *
 * The project already depends on `express-validator` but never imported it.
 * These helpers give every module a consistent validation + error-shape contract.
 *
 * Usage in a route:
 *   router.post("/x", validate([body("title").isString().trim().notEmpty()]), handler)
 */

const { validationResult } = require("express-validator");
const { body, param, query } = require("express-validator");

/**
 * Validate a request and short-circuit with 422 on failure.
 * @param {Array} chains
 * @param {object} [opts] { locale } — when true, error messages are localised
 */
function validate(chains, opts = {}) {
  return async (req, res, next) => {
    await Promise.all(chains.map((c) => c.run(req)));
    const result = validationResult(req);
    if (result.isEmpty()) return next();
    const errors = result.array({ onlyFirstError: true }).map((e) => ({
      field: e.path || e.param,
      message: opts.locale && req.__ ? req.__(`validation_${e.msg}`) || e.msg : e.msg,
    }));
    return res.status(422).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Request validation failed",
      errors,
    });
  };
}

const { oneOf, contains, isInt, isFloat, isLength, isBoolean, isEmail } = require("express-validator");

/** ISO-8601 date string. */
const dateString = (field = "date") => body(field).isISO8601().withMessage("must be an ISO date");

/** A non-negative integer amount in minor units. */
const minorAmount = (field) =>
  body(field).custom((v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      throw new Error("must be a non-negative integer amount in minor units");
    }
    return true;
  });

/** A percentage between 0 and 100. */
const percentage = (field) =>
  body(field).custom((v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error("must be between 0 and 100");
    return true;
  });

/** A required, trimmed, length-limited string. */
const requiredString = (field, { min = 1, max = 255 } = {}) =>
  body(field).isString().trim().isLength({ min, max });

/** An optional, length-limited string. */
const optionalString = (field, { max = 255 } = {}) =>
  body(field).optional({ values: "falsy" }).isString().trim().isLength({ max });

/** A boolean-ish value from JSON, a query string, or a form. */
const bool = (field) =>
  body(field).custom((v) => {
    if (typeof v === "boolean") return true;
    if (v === "true" || v === "1" || v === 1) return true;
    if (v === "false" || v === "0" || v === 0) return true;
    throw new Error("must be a boolean");
  });

/** A tenant-scoped numeric path param. */
const idParam = (name = "id") => param(name).isInt({ min: 1 }).withMessage("must be a positive integer");

/** A date range pair on the query string: from/to. */
const dateRange = () => [
  query("from").optional({ values: "falsy" }).isISO8601(),
  query("to").optional({ values: "falsy" }).isISO8601(),
];

module.exports = {
  validate,
  body,
  param,
  query,
  oneOf,
  contains,
  isInt,
  isFloat,
  isLength,
  isBoolean,
  isEmail,
  dateString,
  minorAmount,
  percentage,
  requiredString,
  optionalString,
  bool,
  idParam,
  dateRange,
};
