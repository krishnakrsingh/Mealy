/**
 * SQL injection regression test.
 *
 * WHAT THIS TEST DOES
 * -------------------
 * Every `src/**\/*.js` file is scanned for SQL statements (template literals or
 * plain strings that contain a SQL keyword). Every `${...}` interpolation that
 * is spliced into such a statement is extracted and classified.
 *
 * An interpolation is accepted only when it is *provably* safe:
 *
 *   1. it generates `?` placeholders (`xs.map(() => "?")`), or
 *   2. it is a compile-time constant fragment (e.g. `PRINTER_COLUMNS`), or
 *   3. it calls a local `*Placeholders()` helper that only ever produces `?`,
 *   4. it is explicitly allow-listed below with a written justification.
 *
 * Anything else FAILS the build. The allow-list is the reviewed record of the
 * legacy code that builds SQL fragments from *literal* strings (WHERE
 * clauses, SET clauses, integer pagination) rather than from placeholders.
 *
 * Regenerate the allow-list draft with:
 *   node scripts/scan-sql-interpolation.js --allow
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  SRC_DIR,
  walkFiles,
  rel,
  findSqlStatements,
  classifyInterpolation,
} = require("./_scanner");

/**
 * Reviewed allow-list.
 *
 * Categories used in the justifications:
 *   placeholders  — the value is a `?`-placeholder list built in the same file.
 *   where-clause  — the value is a list of literal SQL fragments (`"x = ?"`)
 *                    joined with " AND "; the actual values are bound params.
 *   set-clause    — the value is a list of `column = ?` fragments built from a
 *                    hard-coded column whitelist (never from request data).
 *   literal       — the value is a constant SQL string chosen by a ternary.
 *   pagination    — the value is a number coerced with Number()/parseInt() and
 *                    clamped with Math.min/Math.max.
 *   order-by      — the value comes from a hard-coded column whitelist.
 *
 * The list itself lives in `./_sql_allowlist.js` so that
 * `scripts/scan-sql-interpolation.js --check` enforces exactly the same set.
 */
const ALLOWED_SQL_INTERPOLATIONS = require("./_sql_allowlist");

test("no SQL statement interpolates a raw, un-allow-listed value", () => {
  const violations = [];

  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    const allowed = ALLOWED_SQL_INTERPOLATIONS[key] || [];
    const allowedSet = new Set(allowed);

    for (const stmt of findSqlStatements(file)) {
      for (const ex of stmt.expressions) {
        const verdict = classifyInterpolation(ex.expr);
        if (verdict.safe) continue;
        if (allowedSet.has(ex.expr)) continue;

        violations.push(
          `${key}:${ex.line} — ${JSON.stringify(ex.expr)} (${verdict.reason})`
        );
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Unreviewed SQL interpolation(s) found:\n${violations.join("\n")}\n\n` +
      "Bind the value with a `?` placeholder, or add it to " +
      "ALLOWED_SQL_INTERPOLATIONS in test/security/_sql_allowlist.js with a justification."
  );
});

test("the SQL scan actually inspects the source tree", () => {
  // A guard against the scan silently finding nothing (e.g. a broken scanner
  // would make the test above pass vacuously).
  const files = walkFiles(SRC_DIR);
  assert.ok(files.length > 50, `expected the scanner to walk src/, saw ${files.length} files`);

  let interpolations = 0;
  for (const file of files) {
    for (const stmt of findSqlStatements(file)) interpolations += stmt.expressions.length;
  }
  assert.ok(
    interpolations > 200,
    `expected the scanner to find many SQL interpolations, saw ${interpolations}`
  );
});

test("placeholder helpers only ever emit `?` markers", () => {
  const helpers = ["src/services/orders.service.js", "src/services/pos.service.js"];
  for (const file of helpers) {
    const source = fs.readFileSync(path.join(SRC_DIR, "..", file), "utf8");
    const match = source.match(/function\s+idPlaceholders\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(match, `${file} must define an idPlaceholders() helper`);
    assert.match(
      match[1],
      /ids\.map\(\(\)\s*=>\s*"\?"\)\.join\(","\)/,
      `${file}: idPlaceholders() must only build "?" markers`
    );
  }
});

test("no service concatenates a request-supplied id list into SQL", () => {
  // The historical bug: `orderIds.join(",")` interpolated into `IN (...)`.
  // The ids come straight from `req.body.orderIds`.
  const offenders = [];
  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    const source = fs.readFileSync(file, "utf8");
    const lines = source.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!/\.join\(\s*["'],\s*["']\s*\)/.test(line)) return;
      if (!/\b(orderIds|addonIds|itemIds|ids|tableIds)\b/.test(line)) return;
      // A join of a placeholder list is fine; a join of raw values is not.
      if (/map\(\(\)\s*=>\s*"\?"\)/.test(line)) return;
      if (/idPlaceholders/.test(line)) return;
      offenders.push(`${key}:${index + 1} — ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], `Raw id list joined into SQL:\n${offenders.join("\n")}`);
});
