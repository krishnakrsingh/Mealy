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

test("every generic builder allow-list entry is cross-checked by the proof", () => {
  // P097-08: the old guard hard-coded four (file, expr) pairs, so ~150 other
  // generic builder entries were blessed without any tenant-predicate proof.
  const proof = ALLOWED_SQL_INTERPOLATIONS.__proof;
  assert.ok(proof && typeof proof.genericBuilderBase === "function");

  const generic = [];
  for (const exprs of Object.values(ALLOWED_SQL_INTERPOLATIONS)) {
    if (!Array.isArray(exprs)) continue;
    for (const expr of exprs) {
      if (proof.genericBuilderBase(expr) !== null) generic.push(expr);
    }
  }
  assert.ok(
    generic.length > 100,
    `expected every generic builder entry to be reviewed, saw ${generic.length}`
  );
  assert.equal(
    proof.stats().genericEntryCount,
    generic.length,
    "the allow-list proof must iterate every generic builder entry"
  );
});

test("the builder proof parses the full definition, not a fixed line window", () => {
  // P097-07: a 12-line block / 140-line window misses distant definitions and
  // can be fooled by an unrelated `tenant_id`. The proof below must read the
  // whole definition and ignore commented-out predicates.
  const proof = ALLOWED_SQL_INTERPOLATIONS.__proof;
  const lines = [
    "async function listRows() {",
    '  const where = ["status = ?"];',
    ...Array.from({ length: 20 }, (_, i) => `  const pad${i} = ${i};`),
    '  where.push("tenant_id = ?");',
    "  return query(",
    '    `SELECT * FROM orders WHERE ${where.join(" AND ")}`',
    "  );",
    "}",
  ];
  const source = lines.join("\n");
  const offset = source.indexOf("SELECT * FROM orders");
  const where = () => proof.builderIsTenantScoped(source, source.indexOf("SELECT * FROM orders"), "where");
  assert.equal(where(), true, "a tenant predicate far from the statement must still be proven");

  const unscoped = source.replace('where.push("tenant_id = ?");', 'where.push("status = ?");');
  assert.equal(
    proof.builderIsTenantScoped(unscoped, unscoped.indexOf("SELECT * FROM orders"), "where"),
    false,
    "a builder without a tenant predicate must fail closed"
  );

  const commented = source.replace('where.push("tenant_id = ?");', '// where.push("tenant_id = ?");');
  assert.equal(
    proof.builderIsTenantScoped(commented, commented.indexOf("SELECT * FROM orders"), "where"),
    false,
    "a tenant predicate in a JS comment is not proof"
  );

  // SQL comments embedded in the fragment are not proof either.
  for (const hidden of [
    'where.push("-- tenant_id = ?");',
    'where.push("/* tenant_id = ? */");',
  ]) {
    const sqlCommented = source.replace('where.push("tenant_id = ?");', hidden);
    assert.equal(
      proof.builderIsTenantScoped(
        sqlCommented,
        sqlCommented.indexOf("SELECT * FROM orders"),
        "where"
      ),
      false,
      `a tenant predicate inside SQL comments is not proof: ${hidden}`
    );
  }
  assert.ok(offset > 0);
});
