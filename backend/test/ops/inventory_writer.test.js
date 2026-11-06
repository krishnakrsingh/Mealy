/**
 * ARC-04 — inventory.service is the only writer of inventory_items.
 * Pins the scan (scripts/scan-inventory-writers.js) in `npm test`.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { scan } = require("../../scripts/scan-inventory-writers");
const inventory = require("../../src/services/inventory.service");

test("no direct inventory_items writes outside inventory.service", () => {
  const violations = scan();
  assert.deepEqual(
    violations,
    [],
    violations.map((v) => `${v.file}:${v.line} ${v.text}`).join("\n")
  );
});

test("the single cost writer exists and validates", async () => {
  assert.equal(typeof inventory.updateInventoryCost, "function");
  await assert.rejects(
    () => inventory.updateInventoryCost({ query: async () => [] }, { tenantId: 1, itemId: 1, costPrice: -5 }),
    /non-negative/
  );
});
