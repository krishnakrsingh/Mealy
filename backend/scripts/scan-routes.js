#!/usr/bin/env node
/**
 * Ad-hoc triage helper: dump every route in `src/routes/*.routes.js` with the
 * middleware chain that guards it. Used to build the allow-lists in
 * `test/security/authz.test.js`.
 *
 * Usage:
 *   node scripts/scan-routes.js                 # every route
 *   node scripts/scan-routes.js --mutating      # only mutating routes
 *   node scripts/scan-routes.js <file-substring>
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { SRC_DIR, walkFiles, rel } = require("../test/security/_scanner");

const ROUTES_DIR = path.join(SRC_DIR, "routes");
const filter = process.argv.slice(2).find((a) => !a.startsWith("--")) || "";
const onlyMutating = process.argv.includes("--mutating");

/**
 * Split a route argument list on top-level commas.
 * @param {string} args
 * @returns {string[]}
 */
function splitArgs(args) {
  const out = [];
  let depth = 0;
  let current = "";
  let quote = null;
  for (const ch of args) {
    if (quote) {
      current += ch;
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
 * Parse the route table of a router file.
 * @param {string} source
 * @returns {Array<{method:string, path:string, chain:string[]}>}
 */
function parseRoutes(source) {
  // Collect `const name = [ ... ];` arrays so `...name` can be expanded.
  const arrays = new Map();
  const arrayRe = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*\[([\s\S]*?)\];/g;
  let m;
  while ((m = arrayRe.exec(source)) !== null) {
    arrays.set(m[1], splitArgs(m[2]));
  }

  const routes = [];
  const routeRe = /\brouter\.(get|post|put|patch|delete)\s*\(/g;
  while ((m = routeRe.exec(source)) !== null) {
    const method = m[1].toUpperCase();
    // Find the matching close paren.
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
    let chain = args.slice(1);

    // Expand `...name` spreads (recursively).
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
    chain = expand(chain);

    const line = source.slice(0, m.index).split(/\r?\n/).length;
    routes.push({ method, path: routePath, chain, line });
  }
  return routes;
}

for (const file of walkFiles(ROUTES_DIR)) {
  const key = rel(file);
  if (filter && !key.includes(filter)) continue;
  const source = fs.readFileSync(file, "utf8");
  for (const route of parseRoutes(source)) {
    if (onlyMutating && route.method === "GET") continue;
    const names = route.chain
      .map((c) => c.replace(/\s+/g, " ").slice(0, 60))
      .filter((c) => c && !c.startsWith("validate(") && c !== "controller.x");
    console.log(
      `${key}:${route.line} ${route.method} ${route.path}\n    ${names.join(" | ")}`
    );
  }
}
