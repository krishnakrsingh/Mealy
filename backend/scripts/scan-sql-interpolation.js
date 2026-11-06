#!/usr/bin/env node
/**
 * Enforce (default) or regenerate (`--allow`) the SQL-interpolation allow-list.
 *
 * Usage:
 *   node scripts/scan-sql-interpolation.js           # check: exit 1 on any gap
 *   node scripts/scan-sql-interpolation.js --check   # same, explicit
 *   node scripts/scan-sql-interpolation.js --allow   # print a draft allow-list
 *
 * The allow-list records every SQL interpolation that is NOT provably safe by
 * construction. Each entry must be reviewed by a human before it is committed
 * — the generator only proves the shape, never the safety.
 *
 * In check mode a violation is any interpolation that is neither structurally
 * safe nor present in `test/security/_sql_allowlist.js`, so this script and
 * `test/security/sql-injection.test.js` can never disagree.
 */

"use strict";

const {
  SRC_DIR,
  walkFiles,
  rel,
  findSqlStatements,
  classifyInterpolation,
} = require("../test/security/_scanner");

const ALLOWED_SQL_INTERPOLATIONS = require("../test/security/_sql_allowlist");

const args = process.argv.slice(2);
const mode = args.includes("--allow") ? "allow" : "check";

if (mode === "allow") {
  const perFile = new Map();

  for (const file of walkFiles(SRC_DIR).sort()) {
    for (const stmt of findSqlStatements(file)) {
      for (const ex of stmt.expressions) {
        const verdict = classifyInterpolation(ex.expr);
        // Structurally safe: placeholder generation or a whitelisted constant.
        if (verdict.kind === "placeholders" || verdict.kind === "identifier") continue;

        const key = rel(file);
        if (!perFile.has(key)) perFile.set(key, new Map());
        const m = perFile.get(key);
        if (!m.has(ex.expr)) m.set(ex.expr, []);
        m.get(ex.expr).push(ex.line);
      }
    }
  }

  console.log("module.exports = {");
  for (const [file, exprs] of perFile) {
    console.log(`  "${file}": [`);
    for (const [expr, lines] of exprs) {
      console.log(`    ${JSON.stringify(expr)}, // lines ${[...new Set(lines)].join(", ")}`);
    }
    console.log(`  ],`);
  }
  console.log("};");
  process.exit(0);
}

const violations = [];
let checked = 0;

for (const file of walkFiles(SRC_DIR)) {
  const key = rel(file);
  const allowedSet = new Set(ALLOWED_SQL_INTERPOLATIONS[key] || []);

  for (const stmt of findSqlStatements(file)) {
    for (const ex of stmt.expressions) {
      checked += 1;
      const verdict = classifyInterpolation(ex.expr);
      if (verdict.safe) continue;
      if (allowedSet.has(ex.expr)) continue;
      violations.push(`${key}:${ex.line} — ${JSON.stringify(ex.expr)} (${verdict.reason})`);
    }
  }
}

if (violations.length) {
  console.error(`Unreviewed SQL interpolation(s) (${violations.length} of ${checked}):`);
  for (const v of violations) console.error(`  ${v}`);
  console.error(
    "\nBind the value with a `?` placeholder, or add it to " +
      "test/security/_sql_allowlist.js with a justification."
  );
  process.exit(1);
}

console.log(`SQL interpolation scan clean — ${checked} interpolation(s) checked.`);
