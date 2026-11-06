/**
 * Golden-bill regression suite (feature 19.4, the R3 pattern).
 *
 * A set of known-correct bills that must ALWAYS total the same. The expected
 * values live in `golden-bills.expected.json` and are committed. A failing
 * test NEVER regenerates the file: run `node scripts/regenerate-golden.js`
 * by hand, review the diff, then commit.
 *
 * The bills are computed with the exact production surface:
 *   discount_engine.evaluateDiscounts, packing_charge.computePackingCharge,
 *   gst.computeGst, money.allocate, print_formatter.formatReceipt.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { computeGoldenBill } = require("./_bill-harness");
const { FIXTURES } = require("./_fixtures");

const EXPECTED_PATH = path.join(__dirname, "golden-bills.expected.json");

const EXPECTED = JSON.parse(fs.readFileSync(EXPECTED_PATH, "utf8")).fixtures;

test("every golden fixture has a committed expectation", () => {
  assert.equal(Object.keys(EXPECTED).length, Object.keys(FIXTURES).length);
  for (const name of Object.keys(FIXTURES)) {
    assert.ok(EXPECTED[name], `no committed expectation for fixture ${name}`);
  }
});

for (const [name, spec] of Object.entries(FIXTURES)) {
  test(`golden bill ${name} totals to the paisa`, () => {
    const actual = computeGoldenBill(spec);
    const expected = EXPECTED[name];

    if (!expected) {
      assert.fail(
        `No committed expectation for ${name}. ` +
          `Run "node scripts/regenerate-golden.js" BY HAND and review the diff.`
      );
    }

    assert.deepEqual(
      actual,
      expected,
      `The golden bill ${name} changed. ` +
        `If the change is CORRECT, run "node scripts/regenerate-golden.js" ` +
        `and commit the reviewed diff; otherwise fix the regression.\n\n` +
        `diff:\n${diffSummary(expected, actual)}`
    );
  });
}

/**
 * A readable expected-vs-actual summary for the failure message.
 */
function diffSummary(expected, actual) {
  const lines = [];
  const merge = { ...expected, ...actual };
  for (const key of Object.keys(merge)) {
    const e = JSON.stringify(expected?.[key]);
    const a = JSON.stringify(actual?.[key]);
    if (e !== a) {
      lines.push(`${key}:\n  expected: ${e ?? "-"}\n  actual:   ${a ?? "-"}`);
    }
  }
  return lines.length ? lines.join("\n") : "no field-level difference captured";
}
