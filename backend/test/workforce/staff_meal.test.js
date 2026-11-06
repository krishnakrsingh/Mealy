/**
 * Staff meals (feature 4.25) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const staffMeals = require("../../src/services/staff_meal.service");

test("a free staff meal costs the employee nothing", () => {
  assert.deepEqual(staffMeals.computeMealCharge({ unit_cost_minor: 12000, quantity: 2 }), {
    gross_minor: 24000,
    discount_minor: 24000,
    charged_minor: 0,
  });
});

test("a discounted staff meal charges the remaining percentage", () => {
  const charge = staffMeals.computeMealCharge({
    unit_cost_minor: 10000,
    quantity: 1,
    charge_type: "discount",
    discount_percent: 50,
  });
  assert.equal(charge.gross_minor, 10000);
  assert.equal(charge.discount_minor, 5000);
  assert.equal(charge.charged_minor, 5000);
});

test("a full-price staff meal charges the gross amount", () => {
  const charge = staffMeals.computeMealCharge({
    unit_cost: 75,
    quantity: 2,
    charge_type: "full",
  });
  assert.equal(charge.gross_minor, 15000);
  assert.equal(charge.charged_minor, 15000);
  assert.equal(charge.discount_minor, 0);
});

test("a discount percentage is clamped to 0..100", () => {
  assert.equal(
    staffMeals.computeMealCharge({
      unit_cost_minor: 1000,
      charge_type: "discount",
      discount_percent: 250,
    }).charged_minor,
    0
  );
  assert.equal(
    staffMeals.computeMealCharge({
      unit_cost_minor: 1000,
      charge_type: "discount",
      discount_percent: -10,
    }).charged_minor,
    1000
  );
});

test("an unknown charge type falls back to free", () => {
  assert.equal(
    staffMeals.computeMealCharge({ unit_cost_minor: 1000, charge_type: "vibes" }).charged_minor,
    0
  );
});

test("only a pending meal can be decided", () => {
  assert.equal(staffMeals.canDecideMeal("pending"), true);
  assert.equal(staffMeals.canDecideMeal("approved"), false);
  assert.equal(staffMeals.canDecideMeal("rejected"), false);
  assert.equal(staffMeals.canDecideMeal("charged"), false);
});
