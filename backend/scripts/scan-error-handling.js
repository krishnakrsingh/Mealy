#!/usr/bin/env node
/**
 * OPS-07 gate: money-path handlers must throw, never respond from `catch`.
 *
 * A handler that both throws (AppError from services) and responds directly
 * (res.status(500) in its own catch) makes failures hard to reason about and
 * hides bugs behind ad-hoc 500s. The central errorHandler formats every
 * thrown error with one request id, one log line, one audit row.
 *
 * Money-path = controllers that create/void/settle bills:
 *   pos.controller.js, orders.controller.js, invoice.controller.js
 *
 * Exit non-zero if any `res.` (status/json/send) appears inside a catch
 * block in those files. Usage: node scripts/scan-error-handling.js
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const MONEY_CONTROLLERS = [
  "src/controllers/pos.controller.js",
  "src/controllers/orders.controller.js",
  "src/controllers/invoice.controller.js",
];

function findCatchViolations(source) {
  const lines = source.split(/\r?\n/);
  const violations = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*}\s*catch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*$/);
    if (!m) continue;
    let depth = 1;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (/\bres\.(status|json|send|end)\s*\(/.test(line)) {
        violations.push({ line: j + 1, text: line.trim() });
      }
      depth += (line.match(/\{/g) || []).length;
      depth -= (line.match(/\}/g) || []).length;
      if (depth === 0) break;
    }
  }
  return violations;
}

function scan() {
  const out = [];
  for (const rel of MONEY_CONTROLLERS) {
    const full = path.join(ROOT, rel);
    const violations = findCatchViolations(fs.readFileSync(full, "utf8"));
    for (const v of violations) out.push({ file: rel, ...v });
  }
  return out;
}

if (require.main === module) {
  const violations = scan();
  if (violations.length) {
    console.error(`Error-handling violations: ${violations.length} res.* inside catch on money-path handlers`);
    for (const v of violations) console.error(`  ${v.file}:${v.line} ${v.text}`);
    process.exit(1);
  }
  console.log(`Error-handling scan clean — ${MONEY_CONTROLLERS.length} money controllers throw only (no res.* in catch).`);
}

module.exports = { findCatchViolations, scan, MONEY_CONTROLLERS };
