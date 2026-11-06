/**
 * Unit conversion and the recipe quantity parser.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseRecipeQuantity,
  normalizeUnit,
  unitDimension,
  convertWithBuiltinTable,
  applyMultiplier,
  UNIT_ALIASES,
} = require("../../src/services/unit.service");

/* -------------------------------------------------------------------------- */
/* Normalisation                                                               */
/* -------------------------------------------------------------------------- */

test("units are normalised to their canonical name", () => {
  assert.equal(normalizeUnit("KG"), "kg");
  assert.equal(normalizeUnit(" Gram "), "g");
  assert.equal(normalizeUnit("grams"), "g");
  assert.equal(normalizeUnit("litre"), "l");
  assert.equal(normalizeUnit("Tablespoon"), "tbsp");
  assert.equal(normalizeUnit("cups"), "cup");
  assert.equal(normalizeUnit("pcs"), "pc");
  assert.equal(normalizeUnit(""), "");
});

test("every unit belongs to exactly one dimension", () => {
  assert.equal(unitDimension("kg"), "mass");
  assert.equal(unitDimension("ml"), "volume");
  assert.equal(unitDimension("pc"), "count");
  assert.equal(unitDimension("cup"), "volume");
  assert.equal(unitDimension("banana"), null);
});

test("the alias table only maps onto known units", () => {
  Object.entries(UNIT_ALIASES).forEach(([alias, canonical]) => {
    assert.ok(unitDimension(canonical), `${alias} -> ${canonical} must be a known unit`);
  });
});

/* -------------------------------------------------------------------------- */
/* Built in conversions                                                         */
/* -------------------------------------------------------------------------- */

test("converting between the units of one dimension works", () => {
  assert.equal(convertWithBuiltinTable(1, "kg", "g"), 1000);
  assert.equal(convertWithBuiltinTable(500, "g", "kg"), 0.5);
  assert.equal(convertWithBuiltinTable(1, "l", "ml"), 1000);
  assert.equal(convertWithBuiltinTable(250, "ml", "l"), 0.25);
  assert.equal(convertWithBuiltinTable(2, "dozen", "pc"), 24);
});

test("converting to the same unit is the identity", () => {
  assert.equal(convertWithBuiltinTable(3.5, "kg", "kg"), 3.5);
  assert.equal(convertWithBuiltinTable(3.5, "KG", "kg"), 3.5);
});

test("converting between different dimensions is not possible", () => {
  assert.equal(convertWithBuiltinTable(1, "kg", "ml"), null);
  assert.equal(convertWithBuiltinTable(1, "pc", "l"), null);
});

test("a multiplier is applied with 4 decimal precision", () => {
  assert.equal(applyMultiplier(2, 1.5), 3);
  assert.equal(applyMultiplier(3, 0.333333), 1);
  assert.equal(applyMultiplier(1.5, 2.25), 3.375);
  assert.equal(applyMultiplier(10, 0.0001), 0.001);
});

/* -------------------------------------------------------------------------- */
/* The recipe quantity parser                                                  */
/* -------------------------------------------------------------------------- */

test("a plain quantity is parsed", () => {
  const parsed = parseRecipeQuantity("1 cup");
  assert.equal(parsed.quantity, 1);
  assert.equal(parsed.unit, "cup");
});

test("a decimal quantity is parsed", () => {
  const parsed = parseRecipeQuantity("2.5 kg");
  assert.equal(parsed.quantity, 2.5);
  assert.equal(parsed.unit, "kg");
});

test("a fraction written with a slash is parsed", () => {
  const parsed = parseRecipeQuantity("1/2 cup");
  assert.equal(parsed.quantity, 0.5);
  assert.equal(parsed.unit, "cup");
});

test("a unicode vulgar fraction is parsed", () => {
  const parsed = parseRecipeQuantity("½ cup");
  assert.equal(parsed.quantity, 0.5);
  assert.equal(parsed.unit, "cup");

  const quarter = parseRecipeQuantity("¼ tsp");
  assert.equal(quarter.quantity, 0.25);
  assert.equal(quarter.unit, "tsp");
});

test("'a pinch' is parsed as one pinch", () => {
  const parsed = parseRecipeQuantity("a pinch");
  assert.equal(parsed.quantity, 1);
  assert.equal(parsed.unit, "pinch");
});

test("'pinch of salt' keeps the pinch as the unit", () => {
  const parsed = parseRecipeQuantity("pinch of salt");
  assert.equal(parsed.quantity, 1);
  assert.equal(parsed.unit, "pinch");
});

test("'half a cup' is parsed as half a cup", () => {
  const parsed = parseRecipeQuantity("half a cup");
  assert.equal(parsed.quantity, 0.5);
  assert.equal(parsed.unit, "cup");
});

test("'to taste' has no quantity", () => {
  const parsed = parseRecipeQuantity("to taste");
  assert.equal(parsed.quantity, null);
  assert.equal(parsed.toTaste, true);
});

test("a unit-less text has neither quantity nor unit", () => {
  const parsed = parseRecipeQuantity("salt");
  assert.equal(parsed.quantity, null);
  assert.equal(parsed.unit, null);
  assert.equal(parsed.toTaste, false);
});

test("an empty text is handled", () => {
  const parsed = parseRecipeQuantity("");
  assert.equal(parsed.quantity, null);
  assert.equal(parsed.unit, null);
});

test("the raw text is always preserved", () => {
  const parsed = parseRecipeQuantity("  3 Tbls  ");
  assert.equal(parsed.text, "  3 Tbls  ");
  assert.equal(parsed.quantity, 3);
  assert.equal(parsed.unit, "tbsp");
});

test("the parser never throws on garbage input", () => {
  const samples = ["???", "12", "kg", "a a a", "-1 cup", "1e5 kg"];
  samples.forEach((sample) => {
    const parsed = parseRecipeQuantity(sample);
    assert.equal(typeof parsed, "object");
  });
});
