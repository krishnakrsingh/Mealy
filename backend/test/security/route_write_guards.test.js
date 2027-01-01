"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

const ROUTES_DIR = path.resolve(__dirname, "../../src/routes");
const ROUTE_FILES = fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith(".routes.js"));

test("No route file contains duplicate permissions inside the same authorize([...]) call", () => {
  const offenders = [];
  for (const file of ROUTE_FILES) {
    const src = fs.readFileSync(path.join(ROUTES_DIR, file), "utf8");
    const matches = src.matchAll(/authorize\(\s*\[([^\]]*)\]/g);
    for (const m of matches) {
      const perms = [...m[1].matchAll(/PERMISSIONS\.(\w+)/g)].map((p) => p[1]);
      const seen = new Set();
      for (const p of perms) {
        if (seen.has(p)) offenders.push(`${file}: duplicate PERMISSIONS.${p}`);
        seen.add(p);
      }
    }
  }
  assert.deepEqual(offenders, [], offenders.join("\n"));
});

test("Hardened mutating routes do not grant write access via *_VIEW permissions alone", () => {
  const checkedFiles = [
    "reservation.routes.js",
    "reservations-v2.routes.js",
    "inventory.routes.js",
    "customer.routes.js",
    "menu_item.routes.js",
    "settings.routes.js",
    "outlets.routes.js",
    "orders.routes.js",
    "guest.routes.js",
    "display.routes.js",
    "token-board.routes.js",
    "branch-sync.routes.js",
    "public-menu.routes.js",
    "setup-wizard.routes.js",
    "storage-quota.routes.js",
    "support.routes.js",
    "ai.routes.js",
  ];

  const offenders = [];
  for (const file of checkedFiles) {
    const src = fs.readFileSync(path.join(ROUTES_DIR, file), "utf8");
    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (!/router\.(post|put|patch|delete)\s*\(/.test(lines[i])) continue;
      // Stop window at the closing ");" of this route registration so we never spill into the next route
      let block = "";
      for (let j = i; j < Math.min(i + 20, lines.length); j += 1) {
        block += lines[j] + "\n";
        if (/\);\s*$/.test(lines[j])) break;
      }
      if (block.includes("RBAC-READ-ONLY-POST")) continue;
      const m = block.match(/authorize\(\s*\[([^\]]*)\]/);
      if (!m) continue;
      const perms = [...m[1].matchAll(/PERMISSIONS\.(\w+)/g)].map((p) => p[1]);
      const viewPerms = perms.filter((p) => p.endsWith("_VIEW"));
      if (viewPerms.length > 0) {
        offenders.push(`${file}:${i + 1} allows [${viewPerms.join(", ")}]`);
      }
    }
  }
  assert.deepEqual(offenders, [], offenders.join("\n"));
});

test("app.js does not double-mount /api/v1/reservations when the reservations addon is enabled", () => {
  const appSrc = fs.readFileSync(path.resolve(__dirname, "../../src/app.js"), "utf8");
  assert.match(
    appSrc,
    /if\s*\(\s*!featuresConfig\.isAddonEnabled\(["']reservations["']\)\s*\)/,
    "app.js should gate the legacy /api/v1/reservations mount when v2 addon is enabled"
  );
});

test("public-menu.routes.js declares /settings before /:tenantRef", () => {
  const src = fs.readFileSync(path.join(ROUTES_DIR, "public-menu.routes.js"), "utf8");
  const settingsIdx = src.indexOf('router.get("/settings"');
  const paramIdx = src.indexOf('router.get(\n  "/:tenantRef"');
  const paramIdxFallback = paramIdx >= 0 ? paramIdx : src.indexOf('"/:tenantRef"');
  assert.ok(settingsIdx >= 0 && paramIdxFallback >= 0, "Expected both /settings and /:tenantRef routes");
  assert.ok(settingsIdx < paramIdxFallback, "/settings must be registered before /:tenantRef");
});
