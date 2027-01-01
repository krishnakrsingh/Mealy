/**
 * Regenerate the golden-bill expectations.
 *
 *    node scripts/regenerate-golden.js
 *
 * RUN THIS BY A HUMAN. The test suite never regenerates the committed
 * `test/golden/golden-bills.expected.json` — a moving golden file is not a
 * regression net. After running this script, review the diff carefully:
 * every changed number is a change of BILL MATHS and needs a justification
 * (an /R3/utilities/money change, a discount-engine change, a GST change…).
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const { computeGoldenBill } = require(path.join(ROOT, "test", "golden", "_bill-harness"));
const { FIXTURES } = require(path.join(ROOT, "test", "golden", "_fixtures"));

const TARGET = path.join(ROOT, "test", "golden", "golden-bills.expected.json");

const out = {
  _meta: {
    pattern: "R3 golden-bill regression",
    note:
      "Committed expectations for the golden-bill suite. Regenerate with " +
      "`node scripts/regenerate-golden.js` — REVIEW THE DIFF before committing.",
    fixtures: Object.keys(FIXTURES),
  },
  fixtures: {},
};

for (const [name, spec] of Object.entries(FIXTURES)) {
  out.fixtures[name] = computeGoldenBill(spec);
}

fs.writeFileSync(TARGET, JSON.stringify(out, null, 2) + "\n", "utf8");
console.log(`Regenerated ${path.relative(ROOT, TARGET)} with ${Object.keys(FIXTURES).length} fixtures.`);
