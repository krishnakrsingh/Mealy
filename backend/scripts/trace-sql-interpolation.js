#!/usr/bin/env node
/**
 * Ad-hoc triage helper: for every SQL interpolation that is not provably safe,
 * print the line where the interpolated variable is assigned. This is how the
 * allow-list in `test/security/sql-injection.test.js` was reviewed.
 *
 * Usage: node scripts/trace-sql-interpolation.js [file-substring]
 */

"use strict";

const fs = require("fs");
const {
  SRC_DIR,
  walkFiles,
  rel,
  findSqlStatements,
  classifyInterpolation,
} = require("../test/security/_scanner");

const filter = process.argv[2] || "";

for (const file of walkFiles(SRC_DIR).sort()) {
  const key = rel(file);
  if (filter && !key.includes(filter)) continue;

  const source = fs.readFileSync(file, "utf8");
  const lines = source.split(/\r?\n/);

  for (const stmt of findSqlStatements(file)) {
    for (const ex of stmt.expressions) {
      const verdict = classifyInterpolation(ex.expr);
      if (verdict.safe) continue;

      // Find the identifier at the start of the expression and locate where it
      // is assigned in the same file.
      const ident = (ex.expr.match(/^[A-Za-z_$][\w$]*/) || [""])[0];
      const assignmentRe = new RegExp(`\\b(const|let|var)\\s+${ident}\\b`);
      const hits = [];
      lines.forEach((l, i) => {
        if (assignmentRe.test(l)) hits.push(`${i + 1}: ${l.trim()}`);
      });

      console.log(`\n### ${key}:${ex.line}  [${verdict.kind}] ${ex.expr}`);
      if (hits.length) {
        hits.slice(0, 3).forEach((h) => console.log(`      <- ${h}`));
      } else {
        console.log("      <- (no local assignment found)");
      }
    }
  }
}
