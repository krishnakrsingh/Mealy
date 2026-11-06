/**
 * OPS-07 — money-path handlers throw only; the central handler formats.
 * The scanner is the CI gate (scripts/scan-error-handling.js); this test
 * pins the same rule in `npm test` so a regression fails locally too.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { scan, findCatchViolations } = require("../../scripts/scan-error-handling");

test("no res.* inside catch on money-path handlers", () => {
  const violations = scan();
  assert.deepEqual(
    violations,
    [],
    violations.map((v) => `${v.file}:${v.line} ${v.text}`).join("\n")
  );
});

test("the scanner actually catches a violation (negative control)", () => {
  const bad = [
    "  } catch (error) {",
    "    return res.status(500).json({ success: false });",
    "  }",
    "",
  ].join("\n");
  const found = findCatchViolations(bad);
  assert.equal(found.length, 1);
  assert.equal(found[0].line, 2);
});
