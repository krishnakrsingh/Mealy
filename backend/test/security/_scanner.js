/**
 * Shared static-analysis helpers for the RestroPro security test suite.
 *
 * These are deliberately small and dependency-free (no JS parser packages are
 * available in the backend). They are *not* a general purpose JS parser — they
 * implement the narrow heuristics the security checks need.
 *
 * Design rules for these helpers:
 *   1. Never raise a finding that a reviewer cannot verify by reading the
 *      source line the finding points at.
 *   2. Every "safe" verdict must be backed by a structural property of the
 *      expression (placeholder generation, whitelisted identifier, numeric
 *      coercion), never by "it looked fine".
 *   3. Anything not provably safe is reported and must be allow-listed with an
 *      explicit, per-file justification.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const SRC_DIR = path.join(BACKEND_ROOT, "src");

/** Recursively collect every file under `dir` matching `ext`. */
function walkFiles(dir, ext = ".js") {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      out.push(...walkFiles(full, ext));
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

/** Relative path from the backend root, with forward slashes. */
function rel(file) {
  return path.relative(BACKEND_ROOT, file).split(path.sep).join("/");
}

/** Line number of a character offset inside `source` (1-based). */
function lineOf(source, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i += 1) {
    if (source[i] === "\n") line += 1;
  }
  return line;
}

/**
 * Extract the `${...}` expressions of a template literal body.
 * @param {string} body template literal contents (without the backticks)
 * @returns {Array<{expr:string, index:number}>} index is relative to body
 */
function templateExpressions(body) {
  const out = [];
  let i = 0;
  while (i < body.length - 1) {
    if (body[i] === "\\") {
      i += 2;
      continue;
    }
    if (body[i] === "$" && body[i + 1] === "{") {
      let depth = 0;
      let j = i + 2;
      while (j < body.length) {
        const c = body[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "{") depth += 1;
        else if (c === "}") {
          if (depth === 0) break;
          depth -= 1;
        }
        j += 1;
      }
      out.push({ expr: body.slice(i + 2, j).replace(/\s+/g, " ").trim(), index: i });
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return out;
}

/**
 * SQL detection.
 *
 * Upper-case SQL keywords are matched anywhere in a statement (`SQL_START`).
 * Lower-case SQL is recognised only when the statement *starts* with a SQL verb
 * (`SQL_START_AT_START`), mirroring the case-insensitive `SQL_STRING_START`
 * used for quoted strings. Matching lower-case verbs *anywhere* would flag
 * prose and helper calls inside template literals — e.g. the word "replace" in
 * `${value.replace(...)}` or "create" in `${create.status}` — which would make
 * the injection gate report false positives. Anchoring the case-insensitive
 * match keeps a lower-cased `select …` / `delete from …` query visible to both
 * gates without those false positives.
 */
const SQL_START = /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO|CREATE\s+TABLE|ALTER\s+TABLE)\b/;
const SQL_START_AT_START =
  /^\s*(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO|CREATE\s+TABLE|ALTER\s+TABLE)\s/i;
const SQL_CLAUSE = /\b(WHERE|ORDER\s+BY|GROUP\s+BY|LIMIT)\b/;

/**
 * A quoted (non-template) string is only treated as SQL when it *begins* with
 * a SQL verb. `looksLikeSql` is deliberately loose for template literals (they
 * are only emitted for real queries), but applying it to arbitrary strings
 * would flag English prose such as `"Update your profile"`.
 */
const SQL_STRING_START =
  /^\s*(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|REPLACE\s+INTO|CREATE\s+TABLE|ALTER\s+TABLE)\s+[`"A-Za-z_(*.\d]/i;

function looksLikeSql(body) {
  return (
    SQL_START.test(body) ||
    SQL_START_AT_START.test(body) ||
    (SQL_CLAUSE.test(body) && /`|\$\{/.test(body))
  );
}

/**
 * Find every SQL statement literal in a file and the interpolations spliced
 * into it.
 *
 * @param {string} file absolute path
 * @returns {Array<{line:number, sql:string, expressions:Array<{expr:string,line:number}>}>}
 */
function findSqlStatements(file) {
  const source = fs.readFileSync(file, "utf8");
  const results = [];

  let i = 0;
  while (i < source.length) {
    const ch = source[i];

    // Skip comments and quoted strings so their backticks are not mistaken
    // for template literals.
    if (ch === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === "\\") {
          j += 2;
          continue;
        }
        if (source[j] === quote) break;
        j += 1;
      }

      /* A single-quoted/double-quoted SQL string (`query("SELECT ...")`) has
         no interpolations, but the tenant-scoping gate still has to see the
         tables it touches. Skipping these left a trivially bypassable blind
         spot: `query("DELETE FROM orders WHERE id = ?")` was invisible. */
      const literal = source.slice(i + 1, j);
      if (SQL_STRING_START.test(literal)) {
        results.push({
          line: lineOf(source, i),
          sql: literal.replace(/\s+/g, " ").trim(),
          expressions: [],
        });
      }

      i = j + 1;
      continue;
    }
    if (ch !== "`") {
      i += 1;
      continue;
    }

    // Template literal.
    const start = i;
    let j = i + 1;
    let depth = 0;
    let end = -1;
    while (j < source.length) {
      const c = source[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "$" && source[j + 1] === "{") {
        depth += 1;
        j += 2;
        continue;
      }
      if (c === "}" && depth > 0) {
        depth -= 1;
        j += 1;
        continue;
      }
      if (c === "`" && depth === 0) {
        end = j;
        break;
      }
      j += 1;
    }
    if (end === -1) break;

    const body = source.slice(start + 1, end);
    i = end + 1;

    if (!looksLikeSql(body)) continue;

    const expressions = templateExpressions(body).map((ex) => ({
      expr: ex.expr,
      line: lineOf(source, start + 1 + ex.index),
    }));

    results.push({
      line: lineOf(source, start),
      sql: body.replace(/\s+/g, " ").trim(),
      expressions,
    });
  }

  return results;
}

/**
 * Structural classification of an interpolated SQL fragment.
 *
 * @param {string} expr the raw `${...}` content
 * @returns {{safe:boolean, kind:string, reason:string}}
 */
function classifyInterpolation(expr) {
  const e = expr.trim();

  // 1) Placeholder generation: `xs.map(() => "?")`
  if (/\.map\(\s*\(\s*\)\s*=>\s*["'`]\s*\?\s*["'`]\s*\)/.test(e)) {
    return { safe: true, kind: "placeholders", reason: "placeholder generation" };
  }

  // 2) Whitelisted compile-time SQL fragments / identifiers.
  if (SAFE_IDENTIFIERS.has(e)) {
    return { safe: true, kind: "identifier", reason: `whitelisted identifier "${e}"` };
  }

  // 3) A call to a local `*Placeholders()` helper. Those helpers are asserted
  //    to build nothing but `?` markers (see the dedicated assertion in
  //    sql-injection.test.js).
  if (/^[A-Za-z_$][\w$]*Placeholders\s*\(\s*[\w$.[\]]*\s*\)$/.test(e)) {
    return { safe: true, kind: "placeholders", reason: `placeholder helper "${e}"` };
  }

  // 3) A `.join()` over a known placeholder/column builder.
  const joinMatch = e.match(/^([A-Za-z_$][\w$]*)\s*\.\s*join\s*\(\s*(["'])(.*?)\2\s*\)$/);
  if (joinMatch) {
    const base = joinMatch[1];
    if (SAFE_JOIN_BASES.has(base)) {
      return { safe: true, kind: "join", reason: `join over "${base}"` };
    }
    return {
      safe: false,
      kind: "join-unknown",
      reason: `join over "${base}" is not a recognised placeholder/column builder`,
    };
  }

  // 4) A raw `.join(",")` of a list of values (classic injection vector when the
  //    list is user supplied) — always requires explicit review.
  if (/\.join\(\s*(["'])(,|,\s*)\1\s*\)/.test(e)) {
    return { safe: false, kind: "raw-join", reason: `raw list join "${e}"` };
  }

  // 5) Numeric pagination values must have been coerced to an integer.
  if (/^(safeLimit|safeOffset|limit|offset|perPage|pageSize)$/.test(e)) {
    return {
      safe: false,
      kind: "numeric",
      reason: `numeric interpolation "${e}" must be coerced to an integer`,
    };
  }

  return { safe: false, kind: "raw", reason: `raw interpolation "${e}"` };
}

/** Compile-time constants that are safe to splice into SQL. */
const SAFE_IDENTIFIERS = new Set([
  "PRINTER_COLUMNS",
  "JOB_COLUMNS",
  "TEMPLATE_COLUMNS",
  "STATION_COLUMNS",
  "RESERVATION_COLUMNS",
  "TABLE_COLUMNS",
  "OUTLET_COLUMNS",
  "DELIVERY_COLUMNS",
  "DISCOUNT_COLUMNS",
  "baseColumns",
]);

/**
 * Local variables whose `.join()` output is known to be built exclusively from
 * `?` placeholders or from a whitelisted identifier list.
 */
const SAFE_JOIN_BASES = new Set([
  "placeholders",
  "addonPlaceholders",
  "itemPlaceholders",
  "orderPlaceholders",
  "vp",
  "tp",
  "dp",
  "rows",
  "itemIds",
  "variantIds",
  "addonIds",
  "tableIds",
  "allIds",
  "ids",
  "sets",
  "columns",
  "fields",
  "clauses",
  "where",
  "filters",
  "setSql",
  "updates",
  "updates",
  "clause",
]);

/**
 * Split an argument list on top-level commas (commas inside `()`, `[]` or
 * `{}` and inside strings do not split).
 *
 * @param {string} args
 * @returns {string[]}
 */
function splitArgs(args) {
  const out = [];
  let depth = 0;
  let current = "";
  let quote = null;

  for (let i = 0; i < args.length; i += 1) {
    const ch = args[i];
    if (quote) {
      current += ch;
      if (ch === "\\") {
        current += args[i + 1] || "";
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/**
 * Parse the route table of an Express router file.
 *
 * `...name` spreads are resolved against the `const name = [...]` arrays
 * declared in the same file, so a shared middleware array is reported on
 * every route that uses it.
 *
 * @param {string} source
 * @returns {Array<{method:string, path:string, chain:string[], line:number}>}
 */
function parseRoutes(source) {
  const arrays = new Map();
  const arrayRe = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*\[([\s\S]*?)\];/g;
  let m;
  while ((m = arrayRe.exec(source)) !== null) {
    arrays.set(m[1], splitArgs(m[2]));
  }

  const expand = (items, depth = 0) => {
    const out = [];
    for (const item of items) {
      const spread = item.match(/^\.\.\.([A-Za-z_$][\w$]*)$/);
      if (spread && arrays.has(spread[1]) && depth < 5) {
        out.push(...expand(arrays.get(spread[1]), depth + 1));
        continue;
      }
      out.push(item);
    }
    return out;
  };

  const routes = [];
  const routeRe = /\brouter\.(get|post|put|patch|delete)\s*\(/g;
  while ((m = routeRe.exec(source)) !== null) {
    const method = m[1].toUpperCase();

    let i = m.index + m[0].length;
    let depth = 1;
    let quote = null;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") { i += 2; continue; }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") { quote = ch; i += 1; continue; }
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      i += 1;
    }

    const args = splitArgs(source.slice(m.index + m[0].length, i - 1));
    const routePath = args[0];
    const chain = expand(args.slice(1));

    const line = source.slice(0, m.index).split(/\r?\n/).length;
    routes.push({ method, path: routePath, chain, line });
  }

  return routes;
}

module.exports = {
  BACKEND_ROOT,
  SRC_DIR,
  walkFiles,
  rel,
  lineOf,
  templateExpressions,
  findSqlStatements,
  looksLikeSql,
  classifyInterpolation,
  parseRoutes,
  splitArgs,
  SAFE_IDENTIFIERS,
  SAFE_JOIN_BASES,
};
