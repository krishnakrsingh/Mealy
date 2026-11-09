/**
 * Route-parity gate (node, no deps).
 *
 * Fails when:
 *   1. a FEATURE_ROUTES entry has no matching <Route> in src/App.jsx —
 *      neither as a hardcoded `path="..."` that resolves to the same URL
 *      nor as a `FEATURE_ROUTES.<area>.<key>` reference (optionally wrapped
 *      in `dash(...)`), i.e. the route registry and the router diverged;
 *   2. the same resolved route path is registered twice in App.jsx;
 *   3. an accounting (B1) or payments (B2) route is still hardcoded in
 *      App.jsx instead of reading from FEATURE_ROUTES (single source).
 *
 * Dashboard paths in FEATURE_ROUTES are absolute (`/dashboard/...`); inside
 * the nested `/dashboard` route App.jsx uses the relative form. The check
 * normalises both sides with `toRelative()` before comparing.
 * Public paths (`/m/...`, `/book`, ...) are compared as-is.
 *
 * Run: node scripts/route-parity-check.cjs
 */
"use strict";

const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const APP_JSX = path.join(SRC, "App.jsx");
const FEATURE_ROUTES = path.join(SRC, "config", "featureRoutes.js");

function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1 ");
}

/** Strip the `/dashboard` prefix, matching `dash()` in App.jsx. */
function toRelative(absolute) {
  return absolute.replace(/^\/dashboard\/?/, "");
}

/**
 * Parse `FEATURE_ROUTES` into a map: { <area>: { <key>: <value> } }.
 * The file declares one block per area:
 *   <area>: { key: "/dashboard/...", ... }
 */
function parseFeatureRoutes(file) {
  const raw = fs.readFileSync(file, "utf8");
  const code = stripComments(raw);
  const map = {};
  const areaRe = /^\s{2}(\w+):\s*\{\s*$/gm;
  let areaMatch;
  while ((areaMatch = areaRe.exec(code))) {
    const area = areaMatch[1];
    const rest = code.slice(areaRe.lastIndex);
    const endIdx = rest.search(/\n {2}\},/);
    const block = endIdx >= 0 ? rest.slice(0, endIdx) : rest;
    const entries = {};
    const entryRe = /(\w+):\s*"([^"]+)"/g;
    let entryMatch;
    while ((entryMatch = entryRe.exec(block))) {
      entries[entryMatch[1]] = entryMatch[2];
    }
    if (Object.keys(entries).length) map[area] = entries;
  }
  return map;
}

function main() {
  if (!fs.existsSync(APP_JSX)) {
    console.error(`Missing router: ${APP_JSX}`);
    process.exit(2);
  }
  if (!fs.existsSync(FEATURE_ROUTES)) {
    console.error(`Missing route registry: ${FEATURE_ROUTES}`);
    process.exit(2);
  }

  const routes = parseFeatureRoutes(FEATURE_ROUTES);
  const appRaw = fs.readFileSync(APP_JSX, "utf8");
  const appCode = stripComments(appRaw);

  // Resolved route paths registered in App.jsx (absolute form).
  const appPaths = new Map(); // absolute -> count
  const addPath = (absolute) => {
    appPaths.set(absolute, (appPaths.get(absolute) || 0) + 1);
  };

  // Routes after this marker belong to the superadmin subtree, where
  // relative paths resolve under `/superadmin/dashboard`, not `/dashboard`,
  // so they must not be read as dashboard paths.
  const mainSection = appCode.split('path="/superadmin"')[0];

  // The `settings` route nests children: its relative paths resolve under
  // `/dashboard/settings`, not `/dashboard`. They are self-closing siblings
  // followed by one closing `</Route>` for the parent, so the nested range
  // is [settingsIdx, first `</Route>` after it).
  const settingsIdx = mainSection.search(/path\s*=\s*"settings"/);
  const settingsEnd =
    settingsIdx >= 0 ? mainSection.indexOf("</Route>", settingsIdx) : -1;

  // 1. Hardcoded `path="..."` strings. Relative dashboard paths are read
  //    as `/dashboard/<relative>` because they live inside the nested
  //    `/dashboard` route; absolute paths are taken as-is.
  const hardcoded = [];
  const hardRe = /path\s*=\s*"([^"]+)"/g;
  let hardMatch;
  while ((hardMatch = hardRe.exec(mainSection))) {
    const rawPath = hardMatch[1];
    const inSettings =
      settingsIdx >= 0 &&
      hardMatch.index > settingsIdx &&
      settingsEnd >= 0 &&
      hardMatch.index < settingsEnd;
    const absolute = rawPath.startsWith("/")
      ? rawPath
      : inSettings
        ? `/dashboard/settings/${rawPath}`
        : `/dashboard/${rawPath}`;
    hardcoded.push({ rawPath, absolute });
    addPath(absolute);
  }

  // 2. `FEATURE_ROUTES.<area>.<key>` references — the single-source form.
  //    Wrapping in `dash(...)` does not change the check: only the
  //    reference matters, its value is resolved from the registry.
  const refs = new Set();
  const refRe = /FEATURE_ROUTES\.(\w+)\.(\w+)/g;
  let refMatch;
  while ((refMatch = refRe.exec(appCode))) {
    const area = refMatch[1];
    const key = refMatch[2];
    refs.add(`${area}.${key}`);
    const value = routes[area]?.[key];
    if (value) addPath(value);
  }

  const violations = [];

  // 3. Every registry entry must be registered in the router.
  let total = 0;
  let matched = 0;
  for (const [area, entries] of Object.entries(routes)) {
    for (const [key, value] of Object.entries(entries)) {
      total += 1;
      if (appPaths.has(value)) {
        matched += 1;
      } else {
        violations.push(
          `FEATURE_ROUTES.${area}.${key} = "${value}" has no <Route> in App.jsx`
        );
      }
    }
  }

  // 4. No duplicate registrations.
  for (const [absolute, count] of appPaths.entries()) {
    if (count > 1) {
      violations.push(`duplicate <Route> for "${absolute}" (${count} registrations)`);
    }
  }

  // 5. B1/B2 must be single-sourced: every accounting/payments entry must be
  //    referenced as FEATURE_ROUTES.<area>.<key>, not only hardcoded.
  const singleSourceAreas = ["accounting", "payments"];
  for (const area of singleSourceAreas) {
    const entries = routes[area] || {};
    for (const [key, value] of Object.entries(entries)) {
      if (!refs.has(`${area}.${key}`)) {
        const shadowed = hardcoded.some((h) => h.absolute === value);
        violations.push(
          `FEATURE_ROUTES.${area}.${key} is not single-sourced: App.jsx does not reference ` +
            `FEATURE_ROUTES.${area}.${key}` +
            (shadowed ? ` (hardcoded "${toRelative(value)}" still present)` : "")
        );
      }
    }
  }

  // Unmigrated legacy dashboard routes (in App.jsx but not in the registry)
  // are warnings only — they are not divergence of a defined entry.
  const registryValues = new Set(
    Object.values(routes).flatMap((entries) => Object.values(entries))
  );
  const unmigrated = hardcoded.filter((h) => !registryValues.has(h.absolute));

  if (violations.length) {
    console.error(
      `Route parity check FAILED (${matched}/${total} registry entries matched, ` +
        `${appPaths.size} distinct App.jsx paths):\n` +
        violations.map((v) => "  - " + v).join("\n")
    );
    process.exit(1);
  }

  console.log(
    `Route parity check passed (${matched}/${total} registry entries matched, ` +
      `${appPaths.size} distinct App.jsx paths, ` +
      `${refs.size} FEATURE_ROUTES references).`
  );
  if (unmigrated.length) {
    console.log(
      `note: ${unmigrated.length} App.jsx route(s) not yet in FEATURE_ROUTES ` +
        `(legacy, not a failure): ${unmigrated
          .slice(0, 8)
          .map((h) => h.absolute)
          .join(", ")}${unmigrated.length > 8 ? ", …" : ""}`
    );
  }
}

main();
