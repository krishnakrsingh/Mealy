#!/usr/bin/env node
/**
 * Fail when a service adds a scheduler registration that is missing from
 * `src/jobs/index.js` (JOB_INVENTORY / EXPECTED_REGISTER_COUNTS).
 *
 * Usage: node scripts/check-job-registry.js
 *
 * Semantics: for each `src/services/*.js`, count `.register(` call sites
 * (covers `scheduler.register(`, `jobs.register(`, `sched.register(` etc.).
 * A file with a call must be listed in EXPECTED_REGISTER_COUNTS with the
 * exact count; a count mismatch means a job was added/removed/renamed without
 * updating the central inventory — update `src/jobs/index.js` in the same PR.
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SERVICES_DIR = path.join(ROOT, "src", "services");

const { EXPECTED_REGISTER_COUNTS, JOB_INVENTORY } = require("../src/jobs/index");

function countRegisterCalls(source) {
  return (source.match(/\.register\s*\(/g) || []).length;
}

function main() {
  const problems = [];
  const expected = new Map(Object.entries(EXPECTED_REGISTER_COUNTS));

  for (const entry of fs.readdirSync(SERVICES_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".js")) continue;
    const source = fs.readFileSync(path.join(SERVICES_DIR, entry.name), "utf8");
    const count = countRegisterCalls(source);
    if (count === 0) continue;
    const rel = `services/${entry.name}`;
    if (!expected.has(rel)) {
      problems.push(
        `${rel}: registers ${count} job(s) but has no entry in src/jobs/index.js EXPECTED_REGISTER_COUNTS`
      );
    } else if (expected.get(rel) !== count) {
      problems.push(
        `${rel}: expected ${expected.get(rel)} .register( call(s) per src/jobs/index.js, found ${count}`
      );
    }
  }

  for (const [rel, count] of expected) {
    const full = path.join(ROOT, "src", rel);
    if (!fs.existsSync(full)) {
      problems.push(`src/jobs/index.js lists ${rel} (x${count}) but the file does not exist`);
    }
  }

  const names = JOB_INVENTORY.map((j) => j.name);
  if (new Set(names).size !== names.length) {
    problems.push("src/jobs/index.js JOB_INVENTORY contains duplicate job names");
  }

  if (problems.length) {
    console.error(`Job registry check failed (${problems.length} problem(s)):`);
    problems.forEach((p) => console.error(`  - ${p}`));
    process.exit(1);
  }
  console.log(
    `Job registry OK — ${JOB_INVENTORY.length} job(s) inventoried, all .register( sites accounted for.`
  );
}

main();
