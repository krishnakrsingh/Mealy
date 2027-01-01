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
 *
 * The scan also inspects SQL assembled with `+=` appended fragments (e.g.
 * `query += \` AND name LIKE '${value}'\``), which `findSqlStatements()` alone
 * does not recognise as SQL. Without this, an injection appended to a query
 * was invisible to the scan while it still reported "clean".
 */

"use strict";

const fs = require("fs");

const {
  SRC_DIR,
  walkFiles,
  rel,
  findSqlStatements,
  classifyInterpolation,
  templateExpressions,
  lineOf,
} = require("../test/security/_scanner");

const ALLOWED_SQL_INTERPOLATIONS = require("../test/security/_sql_allowlist");

/**
 * Mark every offset that is inside a comment or a quoted string/template so a
 * `+=` that merely appears in prose or a literal is never mistaken for real
 * code. Template contents (including ${ }) are treated as opaque here; that is
 * fine because we only look for top-level `X += "SQL fragment"` assignments.
 *
 * @param {string} source
 * @returns {boolean[]} true where the offset is not executable code
 */
function nonCodeMask(source) {
  const mask = new Array(source.length).fill(false);
  const mark = (from, to) => {
    for (let k = from; k < to && k < source.length; k += 1) mask[k] = true;
  };
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === "/" && n === "/") {
      let end = source.indexOf("\n", i);
      if (end === -1) end = source.length;
      mark(i, end);
      i = end;
      continue;
    }
    if (c === "/" && n === "*") {
      let end = source.indexOf("*/", i + 2);
      end = end === -1 ? source.length : end + 2;
      mark(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === "\\") { mark(j, j + 2); j += 2; continue; }
        if (source[j] === c) { mark(j, j + 1); j += 1; break; }
        j += 1;
      }
      mark(i, j);
      i = j;
      continue;
    }
    i += 1;
  }
  return mask;
}

/**
 * SQL is frequently assembled by appending fragments to an accumulator:
 *
 *   let query = `SELECT ... WHERE 1=1`;
 *   query += ` AND ${filter}`;                       // interpolation
 *   query += " AND (name LIKE '" + search + "')";    // concatenation
 *
 * `findSqlStatements()` only recognises a template literal as SQL when it
 * *starts* with a SQL verb or itself contains WHERE/ORDER BY/GROUP BY/LIMIT.
 * Appended fragments such as ` AND (name LIKE '${search}')` satisfy neither
 * test and are therefore invisible to the main scan. That blind spot is what
 * let the real injection through while the scan still reported "clean".
 *
 * This helper closes that gap: it finds interpolation-bearing fragments
 * appended with `+=` and feeds them through the exact same
 * classifyInterpolation()/allow-list checks as the rest of the query, so a
 * `${search}` or `+ userInput` spliced into an appended fragment is no longer
 * silently skipped.
 *
 * @param {string} file absolute path
 * @returns {Array<{line:number, expressions:Array<{expr:string,line:number}>}>}
 */
function findAppendedSqlFragments(file) {
  const source = fs.readFileSync(file, "utf8");
  const nonCode = nonCodeMask(source);
  const results = [];
  const assignRe = /([A-Za-z_$][\w$]*)\s*\+=\s*/g;
  let m;

  while ((m = assignRe.exec(source)) !== null) {
    if (nonCode[m.index]) continue;
    let i = assignRe.lastIndex;
    while (i < source.length && /\s/.test(source[i])) i += 1;
    const quote = source[i];
    if (quote !== "`" && quote !== '"' && quote !== "'") continue;

    if (quote === "`") {
      // Walk to the closing backtick, honouring ${ } nesting and escapes.
      let j = i + 1;
      let depth = 0;
      let end = -1;
      while (j < source.length) {
        const c = source[j];
        if (c === "\\") { j += 2; continue; }
        if (c === "$" && source[j + 1] === "{") { depth += 1; j += 2; continue; }
        if (c === "}" && depth > 0) { depth -= 1; j += 1; continue; }
        if (c === "`" && depth === 0) { end = j; break; }
        j += 1;
      }
      if (end === -1) continue;

      const body = source.slice(i + 1, end);
      const expressions = templateExpressions(body).map((ex) => ({
        expr: ex.expr,
        line: lineOf(source, i + 1 + ex.index),
      }));
      if (expressions.length) {
        results.push({ line: lineOf(source, m.index), expressions });
      }
      assignRe.lastIndex = end + 1;
      continue;
    }

    // Quoted string fragment. Walk to the end of the `+= ...;` statement,
    // respecting nested strings/brackets, then look for values spliced in via
    // `+ value` concatenation or a nested template literal's ${ ... }.
    let end = i + 1;
    while (end < source.length) {
      const c = source[end];
      if (c === "\\") { end += 2; continue; }
      if (c === quote) { end += 1; break; }
      end += 1;
    }
    let depth = 0;
    let innerQuote = null;
    while (end < source.length) {
      const c = source[end];
      if (innerQuote) {
        if (c === "\\") { end += 2; continue; }
        if (c === innerQuote) innerQuote = null;
        end += 1;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") { innerQuote = c; end += 1; continue; }
      if (c === "(" || c === "[" || c === "{") depth += 1;
      if (c === ")" || c === "]" || c === "}") depth -= 1;
      if (c === ";" && depth === 0) break;
      end += 1;
    }

    const stmt = source.slice(i, end);
    const expressions = [];

    // Identifiers concatenated onto the string: `"..." + value + "..."`.
    // Mask quoted spans first so `+` inside a literal can't create a finding.
    let masked = "";
    let q = null;
    for (let k = 0; k < stmt.length; k += 1) {
      const c = stmt[k];
      if (q) {
        masked += " ";
        if (c === "\\") { masked += " "; k += 1; }
        else if (c === q) q = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") { q = c; masked += " "; continue; }
      masked += c;
    }
    const concatRe = /\+\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;
    let cm;
    while ((cm = concatRe.exec(masked)) !== null) {
      const pos = cm.index + cm[0].indexOf(cm[1]);
      expressions.push({ expr: cm[1], line: lineOf(source, i + pos) });
    }

    // ${ ... } inside any template literal in the statement.
    const tickRe = /`[\s\S]*?`/g;
    let tm;
    while ((tm = tickRe.exec(stmt)) !== null) {
      for (const ex of templateExpressions(tm[0].slice(1, -1))) {
        expressions.push({
          expr: ex.expr,
          line: lineOf(source, i + tm.index + 1 + ex.index),
        });
      }
    }

    if (expressions.length) {
      results.push({ line: lineOf(source, m.index), expressions });
    }
    assignRe.lastIndex = end + 1;
  }

  return results;
}

const args = process.argv.slice(2);
const mode = args.includes("--allow") ? "allow" : "check";

if (mode === "allow") {
  const perFile = new Map();

  for (const file of walkFiles(SRC_DIR).sort()) {
    const statements = [
      ...findSqlStatements(file),
      ...findAppendedSqlFragments(file),
    ];
    for (const stmt of statements) {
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

  const statements = [
    ...findSqlStatements(file),
    ...findAppendedSqlFragments(file),
  ];
  for (const stmt of statements) {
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
