/**
 * Bar tabs (feature 1.24) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const barTabs = require("../../src/services/bar_tab.service");

test("only an open tab can be mutated", () => {
  assert.equal(barTabs.canMutateTab("open"), true);
  assert.equal(barTabs.canMutateTab("closed"), false);
  assert.equal(barTabs.canMutateTab("void"), false);
});

test("the tab total ignores voided lines", () => {
  const totals = barTabs.computeTabTotals([
    { quantity: 2, unit_price_minor: 500 },
    { quantity: 1, unit_price_minor: 1000 },
    { quantity: 5, unit_price_minor: 700, voided_at: "2026-01-01T00:00:00Z" },
  ]);
  assert.deepEqual(totals, { lines: 2, quantity: 3, subtotal_minor: 2000 });
});

test("a tab line may be priced in major units from a legacy payload", () => {
  const totals = barTabs.computeTabTotals([{ quantity: 3, unit_price: 12.5 }]);
  assert.equal(totals.subtotal_minor, 3750);
});

test("an empty tab has no total", () => {
  assert.deepEqual(barTabs.computeTabTotals(null), { lines: 0, quantity: 0, subtotal_minor: 0 });
});

test("a tab row is exposed with its live totals", () => {
  const tab = barTabs.toBarTab(
    {
      id: 3,
      name: "Ravi at the bar",
      table_id: 7,
      status: "open",
      opened_at: "2026-01-01T19:00:00Z",
    },
    [
      { id: 1, name: "Whisky", quantity: 2, unit_price: "400.00", voided_at: null },
      { id: 2, name: "Soda", quantity: 1, unit_price: "60.00", voided_at: "2026-01-01T19:30:00Z" },
    ]
  );

  assert.equal(tab.id, 3);
  assert.equal(tab.items.length, 2);
  assert.equal(tab.totals.subtotal_minor, 80000);
  assert.equal(tab.totals.lines, 1);
});
