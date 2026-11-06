/**
 * Parcel / takeaway packing charge (1.22) — pure unit tests.
 *
 * Takeaway orders include the charge; dine-in never does. Per-item overrides
 * win over the tenant flat charge. The charge slots into the checkout totals
 * without rewriting the order-total calculation.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  computePackingCharge,
  addToTotals,
  PACKED_ORDER_TYPES,
} = require("../../src/services/packing_charge.service");

/* -------------------------------------------------------------------------- */
/* Order type gating                                                          */
/* -------------------------------------------------------------------------- */

test("dine-in is never charged", () => {
  const result = computePackingCharge({
    orderType: "dine_in",
    items: [{ quantity: 2 }],
    settings: { packing_charge: 10 },
  });
  assert.equal(result.applied, false);
  assert.equal(result.charge_minor, 0);
});

test("takeaway is the charged order type", () => {
  assert.deepEqual(PACKED_ORDER_TYPES, ["takeaway"]);
});

test("the per-order toggle switches the charge off", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    applyToggle: false,
    items: [{ quantity: 2 }],
    settings: { packing_charge: 10 },
  });
  assert.equal(result.applied, false);
});

/* -------------------------------------------------------------------------- */
/* Flat charge                                                                */
/* -------------------------------------------------------------------------- */

test("a flat charge applies once per order, without tax by default", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    items: [{ quantity: 3 }],
    settings: { packing_charge: 10 },
  });
  assert.equal(result.applied, true);
  assert.equal(result.charge_minor, 1000);
  assert.equal(result.tax_minor, 0);
  assert.equal(result.breakdown.length, 1);
});

test("the charge is taxed at the tenant GST rate in exclusive mode", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    items: [{ quantity: 1 }],
    settings: { packing_charge: 10, packing_charge_tax_rate: 5 },
  });
  assert.equal(result.charge_minor, 1000);
  assert.equal(result.tax_minor, 50);
});

test("in GST-inclusive mode the tax is extracted, not added", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    items: [{ quantity: 1 }],
    settings: { packing_charge: 10, packing_charge_tax_rate: 5, gst_inclusive: true },
  });
  assert.equal(result.charge_minor, 1000);
  const back = Math.round(1000 - 1000 / 1.05);
  assert.equal(result.tax_minor, back);
});

/* -------------------------------------------------------------------------- */
/* Per-item charge + overrides                                                */
/* -------------------------------------------------------------------------- */

test("per-item mode charges every packed unit", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    items: [{ item_id: 1, quantity: 2 }, { item_id: 2, quantity: 1 }],
    settings: { packing_charge: 8, packing_charge_per_item: 1 },
  });
  assert.equal(result.charge_minor, 2400);
  assert.equal(result.breakdown.length, 2);
  assert.deepEqual(
    result.breakdown.map((b) => b.total_minor).sort((a, b) => b - a),
    [1600, 800]
  );
});

test("the menu-item parcel_charge override wins over the tenant default", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    items: [
      { item_id: 1, quantity: 1, parcel_charge: 5 }, // override
      { item_id: 2, quantity: 2 }, // falls back to the tenant default
    ],
    settings: { packing_charge: 8, packing_charge_per_item: 1 },
  });
  /* 5.00 major for item 1 + 2 x 8.00 of the default */
  assert.equal(result.charge_minor, 500 + 1600);
});

test("items with a zero override are excluded from the charge", () => {
  const result = computePackingCharge({
    orderType: "takeaway",
    items: [{ item_id: 1, quantity: 3, parcel_charge: 0 }],
    settings: { packing_charge: 8, packing_charge_per_item: 1 },
  });
  assert.equal(result.applied, false);
  assert.equal(result.charge_minor, 0);
});

/* -------------------------------------------------------------------------- */
/* The totals hook                                                            */
/* -------------------------------------------------------------------------- */

test("the charge slots into the checkout totals via addToTotals", () => {
  const packing = computePackingCharge({
    orderType: "takeaway",
    items: [{ quantity: 1 }],
    settings: { packing_charge: 10, packing_charge_tax_rate: 5 },
  });
  const totals = addToTotals({ total_minor: 50000 }, packing);
  assert.equal(totals.packing_charge_minor, 1000);
  assert.equal(totals.packing_tax_minor, 50);
  assert.equal(totals.total_minor, 50000 + 1050);
});

test("dine-in totals are untouched", () => {
  const packing = computePackingCharge({
    orderType: "dine_in",
    items: [{ quantity: 4 }],
    settings: { packing_charge: 10 },
  });
  const totals = addToTotals({ total_minor: 50000 }, packing);
  assert.equal(totals.total_minor, 50000);
});
