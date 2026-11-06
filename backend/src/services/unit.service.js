/**
 * Unit conversion.
 *
 * Two things live here:
 *
 *   1. the `unit_conversions` table (tenant scoped, optionally item scoped)
 *      and `convertQuantity(tenantId, qty, fromUnit, toUnit, itemId)`;
 *   2. a text parser that turns recipe quantities such as "1 cup",
 *      "2 tbsp" or "a pinch of salt" into `{ quantity, unit }`.
 *
 * The parser is deliberately forgiving: recipes are typed by humans and
 * contain fractions ("1/2 cup"), unicode fractions ("½ cup") and words
 * ("a pinch", "to taste").
 *
 * The pool is loaded lazily so the module stays importable without a database.
 */

const { AppError } = require("../utils/errors");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The number of units in one "base" unit per dimension. Used to convert
 * between the units the platform knows about without a database row.
 */
const UNIT_DIMENSIONS = {
  mass: { base: "g", units: { g: 1, kg: 1000, mg: 0.001, lb: 453.592, oz: 28.3495 } },
  volume: {
    base: "ml",
    units: {
      ml: 1,
      cl: 10,
      l: 1000,
      "fl oz": 29.5735,
      tsp: 4.92892,
      tbsp: 14.7868,
      cup: 236.588,
      pint: 473.176,
      quart: 946.353,
      gallon: 3785.41,
      dash: 0.616,
      pinch: 0.308,
    },
  },
  count: { base: "pc", units: { pc: 1, pcs: 1, piece: 1, pieces: 1, dozen: 12 } },
};

/** Common synonyms mapped onto the canonical unit name. */
const UNIT_ALIASES = {
  pcs: "pc",
  piece: "pc",
  pieces: "pc",
  gram: "g",
  grams: "g",
  kilo: "kg",
  kilos: "kg",
  kilogram: "kg",
  kilograms: "kg",
  litre: "l",
  litres: "l",
  liter: "l",
  liters: "l",
  millilitre: "ml",
  millilitres: "ml",
  milliliter: "ml",
  milliliters: "ml",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tsps: "tsp",
  tbsp: "tbsp",
  tbls: "tbsp",
  tbs: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  cups: "cup",
  fl: "fl oz",
  floz: "fl oz",
  "fl. oz": "fl oz",
  pinch: "pinch",
  pinches: "pinch",
  dash: "dash",
  dashes: "dash",
  dozen: "dozen",
};

/**
 * Canonicalise a unit name (lower case, trimmed, synonyms resolved).
 * @param {string} unit
 * @returns {string}
 */
function normalizeUnit(unit) {
  const raw = String(unit || "").trim().toLowerCase();
  if (!raw) return "";
  if (UNIT_ALIASES[raw]) return UNIT_ALIASES[raw];
  if (UNIT_ALIASES[raw.replace(/\.$/, "")]) return UNIT_ALIASES[raw.replace(/\.$/, "")];
  return raw;
}

/**
 * The dimension a unit belongs to.
 * @param {string} unit
 * @returns {"mass"|"volume"|"count"|null}
 */
function unitDimension(unit) {
  const canonical = normalizeUnit(unit);
  for (const [dimension, spec] of Object.entries(UNIT_DIMENSIONS)) {
    if (spec.units[canonical] !== undefined) return dimension;
  }
  return null;
}

/**
 * Convert between two units of the same dimension using the built in table
 * (pure). Returns `null` when the conversion is not known.
 *
 * @param {number} quantity
 * @param {string} fromUnit
 * @param {string} toUnit
 * @returns {number|null}
 */
function convertWithBuiltinTable(quantity, fromUnit, toUnit) {
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (!from || !to) return null;
  if (from === to) return Math.round((Number(quantity) || 0) * 10000) / 10000;

  const fromDimension = unitDimension(from);
  const toDimension = unitDimension(to);
  if (!fromDimension || fromDimension !== toDimension) return null;

  const fromFactor = UNIT_DIMENSIONS[fromDimension].units[from];
  const toFactor = UNIT_DIMENSIONS[toDimension].units[to];
  if (!fromFactor || !toFactor) return null;

  const result = ((Number(quantity) || 0) * fromFactor) / toFactor;
  return Math.round(result * 10000) / 10000;
}

/**
 * Apply a multiplier to a quantity (pure).
 * @param {number} quantity
 * @param {number} multiplier
 * @returns {number}
 */
function applyMultiplier(quantity, multiplier) {
  const result = (Number(quantity) || 0) * (Number(multiplier) || 0);
  return Math.round(result * 10000) / 10000;
}

/**
 * Unicode vulgar fractions mapped onto their numeric value.
 */
const VULGAR_FRACTIONS = {
  "¼": 0.25,
  "½": 0.5,
  "¾": 0.75,
  "⅐": 1 / 7,
  "⅑": 1 / 9,
  "⅒": 0.1,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "⅛": 0.125,
  "⅜": 0.375,
  "⅝": 0.625,
  "⅞": 0.875,
};

/**
 * Words that describe a quantity without a number.
 */
const WORD_QUANTITIES = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  half: 0.5,
  quarter: 0.25,
  couple: 2,
  few: 3,
  dozen: 12,
};

/**
 * Parse a recipe quantity written as text.
 *
 * Handles:
 *   "1 cup"          -> { quantity: 1, unit: "cup" }
 *   "2 tbsp"         -> { quantity: 2, unit: "tbsp" }
 *   "1/2 cup"        -> { quantity: 0.5, unit: "cup" }
 *   "½ cup"          -> { quantity: 0.5, unit: "cup" }
 *   "a pinch"        -> { quantity: 1, unit: "pinch" }
 *   "pinch of salt"  -> { quantity: 1, unit: "pinch" }
 *   "to taste"       -> { quantity: null, unit: null, toTaste: true }
 *   "salt"           -> { quantity: null, unit: null }
 *
 * @param {string} text
 * @returns {{quantity:number|null, unit:string|null, text:string, toTaste:boolean}}
 */
function parseRecipeQuantity(text) {
  const original = String(text || "");
  const raw = original.trim();
  const result = { quantity: null, unit: null, text: original, toTaste: false };

  if (!raw) return result;

  const lowered = raw.toLowerCase();

  if (/\bto taste\b/.test(lowered) || lowered === "as needed" || lowered === "as required") {
    result.toTaste = true;
    return result;
  }

  /* fraction written as "1/2" */
  const fractionMatch = lowered.match(/(\d+)\s*\/\s*(\d+)/);
  if (fractionMatch) {
    const denominator = Number(fractionMatch[2]);
    if (denominator) {
      result.quantity = Math.round((Number(fractionMatch[1]) / denominator) * 10000) / 10000;
    }
  }

  /* a unicode vulgar fraction */
  if (result.quantity === null) {
    for (const [symbol, value] of Object.entries(VULGAR_FRACTIONS)) {
      if (lowered.includes(symbol)) {
        result.quantity = Math.round(value * 10000) / 10000;
        break;
      }
    }
  }

  /* a decimal or integer number */
  if (result.quantity === null) {
    const numberMatch = lowered.match(/\d+(?:\.\d+)?/);
    if (numberMatch) {
      result.quantity = Math.round(Number(numberMatch[0]) * 10000) / 10000;
    }
  }

  /* a word quantity ("a pinch", "half a cup") */
  if (result.quantity === null) {
    const words = lowered.split(/[^a-z]+/).filter(Boolean);
    for (const word of words) {
      if (WORD_QUANTITIES[word] !== undefined) {
        result.quantity = WORD_QUANTITIES[word];
        break;
      }
    }
  }

  /* the unit: the first word that is a known unit */
  const words = lowered.split(/[^a-z]+/).filter(Boolean);
  for (const word of words) {
    if (unitDimension(word)) {
      result.unit = normalizeUnit(word);
      break;
    }
  }

  /* "pinch of salt" / "dash of bitters" — the unit is the first word */
  if (!result.unit && words.length) {
    const first = words[0];
    if (UNIT_ALIASES[first] || unitDimension(first)) {
      result.unit = normalizeUnit(first);
    }
  }

  /* "a pinch of salt" — the word "pinch" is not in the dimension tables
     for some spellings, so fall back to the second word when the first is
     a stop word. */
  if (!result.unit && words.length > 1) {
    const second = words[1];
    if (UNIT_ALIASES[second] || unitDimension(second)) {
      result.unit = normalizeUnit(second);
    }
  }

  /* a unit without a number means ONE of it: "pinch of salt",
     "cup of flour", "kg". */
  if (result.quantity === null && result.unit !== null) {
    result.quantity = 1;
  }

  if (result.quantity === null && result.unit === null) {
    /* nothing recognisable — treat the whole string as a unit-less amount */
    return result;
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Database access                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Convert a quantity from one unit to another.
 *
 * The lookup order is:
 *   1. an item scoped conversion (`item_id = itemId`);
 *   2. a tenant wide conversion (`item_id IS NULL`);
 *   3. the inverse of either of the above (`to` -> `from`);
 *   4. the built in unit table.
 *
 * @param {number} tenantId
 * @param {number} quantity
 * @param {string} fromUnit
 * @param {string} toUnit
 * @param {number} [itemId]
 * @returns {Promise<number>} the converted quantity
 */
exports.convertQuantity = async (tenantId, quantity, fromUnit, toUnit, itemId = null) => {
  const qty = Number(quantity) || 0;
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);

  if (!from || !to) {
    throw AppError.badRequest("VALIDATION_ERROR", "Both units are required");
  }
  if (from === to) return Math.round(qty * 10000) / 10000;

  const { query } = db();

  const rows = await query(
    `SELECT from_unit, to_unit, multiplier, item_id
       FROM unit_conversions
      WHERE tenant_id = ?
        AND ((from_unit = ? AND to_unit = ?) OR (from_unit = ? AND to_unit = ?))
        ${itemId ? "AND (item_id = ? OR item_id IS NULL)" : "AND item_id IS NULL"}
      ORDER BY (item_id IS NULL) ASC
      LIMIT 4`,
    [tenantId, from, to, to, from, ...(itemId ? [itemId] : [])]
  );

  /* direct conversion */
  for (const row of rows) {
    if (normalizeUnit(row.from_unit) === from && normalizeUnit(row.to_unit) === to) {
      return applyMultiplier(qty, row.multiplier);
    }
  }

  /* inverse conversion */
  for (const row of rows) {
    if (normalizeUnit(row.from_unit) === to && normalizeUnit(row.to_unit) === from) {
      const multiplier = Number(row.multiplier) || 0;
      if (!multiplier) {
        throw AppError.badRequest("INVALID_CONVERSION", "The conversion factor is zero");
      }
      return applyMultiplier(qty, 1 / multiplier);
    }
  }

  const builtin = convertWithBuiltinTable(qty, from, to);
  if (builtin !== null) return builtin;

  throw AppError.badRequest(
    "UNIT_CONVERSION_NOT_FOUND",
    `No conversion from "${from}" to "${to}" is configured`
  );
};

/**
 * The conversions of a tenant.
 * @param {number} tenantId
 */
exports.listUnitConversionsDB = async (tenantId) => {
  const { query } = db();
  return query(
    `SELECT uc.id, uc.from_unit, uc.to_unit, uc.multiplier, uc.item_id,
            i.title AS item_title
       FROM unit_conversions uc
       LEFT JOIN inventory_items i ON i.id = uc.item_id AND i.tenant_id = uc.tenant_id
      WHERE uc.tenant_id = ?
      ORDER BY uc.id ASC`,
    [tenantId]
  );
};

/**
 * Create a unit conversion.
 * @param {number} tenantId
 * @param {object} payload { from_unit, to_unit, multiplier, item_id }
 */
exports.createUnitConversionDB = async (tenantId, payload = {}) => {
  const { query } = db();

  const from = normalizeUnit(payload.from_unit);
  const to = normalizeUnit(payload.to_unit);
  const multiplier = Number(payload.multiplier);

  if (!from || !to) {
    throw AppError.badRequest("VALIDATION_ERROR", "from_unit and to_unit are required");
  }
  if (from === to) {
    throw AppError.badRequest("VALIDATION_ERROR", "The two units must differ");
  }
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw AppError.badRequest("VALIDATION_ERROR", "multiplier must be greater than zero");
  }

  const [result] = await query(
    `INSERT INTO unit_conversions (tenant_id, from_unit, to_unit, multiplier, item_id)
     VALUES (?, ?, ?, ?, ?)`,
    [tenantId, from, to, multiplier, payload.item_id || null]
  );

  return { id: result.insertId, from_unit: from, to_unit: to, multiplier, item_id: payload.item_id || null };
};

/**
 * Update a unit conversion.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} payload
 */
exports.updateUnitConversionDB = async (tenantId, id, payload = {}) => {
  const { query, queryOne } = db();

  const existing = await queryOne(
    `SELECT id FROM unit_conversions WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  if (!existing) throw AppError.notFound("UNIT_CONVERSION_NOT_FOUND", "Unit conversion not found");

  const sets = [];
  const params = [];
  if (payload.from_unit !== undefined) {
    sets.push("from_unit = ?");
    params.push(normalizeUnit(payload.from_unit));
  }
  if (payload.to_unit !== undefined) {
    sets.push("to_unit = ?");
    params.push(normalizeUnit(payload.to_unit));
  }
  if (payload.multiplier !== undefined) {
    sets.push("multiplier = ?");
    params.push(Number(payload.multiplier));
  }
  if (payload.item_id !== undefined) {
    sets.push("item_id = ?");
    params.push(payload.item_id || null);
  }

  if (sets.length) {
    params.push(id, tenantId);
    await query(
      `UPDATE unit_conversions SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      params
    );
  }

  const updated = await queryOne(
    `SELECT id, from_unit, to_unit, multiplier, item_id
       FROM unit_conversions
      WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  return updated;
};

/**
 * Delete a unit conversion.
 * @param {number} tenantId
 * @param {number} id
 */
exports.deleteUnitConversionDB = async (tenantId, id) => {
  const { query } = db();
  await query(`DELETE FROM unit_conversions WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                     */
/* -------------------------------------------------------------------------- */

exports.UNIT_DIMENSIONS = UNIT_DIMENSIONS;
exports.UNIT_ALIASES = UNIT_ALIASES;
exports.VULGAR_FRACTIONS = VULGAR_FRACTIONS;
exports.WORD_QUANTITIES = WORD_QUANTITIES;
exports.normalizeUnit = normalizeUnit;
exports.unitDimension = unitDimension;
exports.convertWithBuiltinTable = convertWithBuiltinTable;
exports.applyMultiplier = applyMultiplier;
exports.parseRecipeQuantity = parseRecipeQuantity;
