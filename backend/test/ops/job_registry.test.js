/**
 * Wave-2 — jobs registry enforcement.
 *
 * Does NOT move scheduler wiring (that would touch ~13 services and the
 * boot order). It pins the central inventory in `src/jobs/index.js` against
 * the real `.register(` call sites in `src/services/*`, so a new job cannot
 * be added without an inventory entry in the same change.
 *
 * Mirrors `scripts/check-job-registry.js`; the logic is intentionally small
 * and dependency-free so this test runs without a database.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  JOB_INVENTORY,
  EXPECTED_REGISTER_COUNTS,
} = require("../../src/jobs/index");

const ROOT = path.resolve(__dirname, "../..");
const SERVICES_DIR = path.join(ROOT, "src", "services");

function countRegisterCalls(source) {
  return (source.match(/\.register\s*\(/g) || []).length;
}

test("every service-side .register( call site is inventoried in jobs/index", () => {
  const problems = [];
  const expected = new Map(Object.entries(EXPECTED_REGISTER_COUNTS));

  for (const entry of fs.readdirSync(SERVICES_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".js")) continue;
    const source = fs.readFileSync(path.join(SERVICES_DIR, entry.name), "utf8");
    const count = countRegisterCalls(source);
    if (count === 0) continue;
    const rel = `services/${entry.name}`;
    if (!expected.has(rel)) {
      problems.push(`${rel}: registers ${count} job(s) but is not in EXPECTED_REGISTER_COUNTS`);
    } else if (expected.get(rel) !== count) {
      problems.push(`${rel}: expected ${expected.get(rel)} call(s), found ${count}`);
    }
  }

  assert.deepEqual(problems, []);
});

test("inventory names are unique and every expected file exists", () => {
  const names = JOB_INVENTORY.map((j) => j.name);
  assert.equal(new Set(names).size, names.length);
  for (const rel of Object.keys(EXPECTED_REGISTER_COUNTS)) {
    assert.ok(fs.existsSync(path.join(ROOT, "src", rel)), `expected file missing: ${rel}`);
  }
  // Inventory size and per-file register counts must agree.
  const totalCalls = Object.values(EXPECTED_REGISTER_COUNTS).reduce((a, b) => a + b, 0);
  assert.equal(totalCalls, JOB_INVENTORY.length);
});
