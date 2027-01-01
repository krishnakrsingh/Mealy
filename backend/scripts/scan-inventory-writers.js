#!/usr/bin/env node
/**
 * ARC-04 gate: inventory.service is the only writer of inventory_items.
 * Any other service issuing `UPDATE inventory_items` (or INSERT) directly
 * re-introduces the divergent stock rules that caused the negative-stock
 * divergence. Cost writes go through inventory().updateInventoryCost(conn).
 *
 * Usage: node scripts/scan-inventory-writers.js
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

function scan() {
  const violations = [];
  for (const file of walk(SRC)) {
    if (file.endsWith(path.join("services", "inventory.service.js"))) continue;
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/\b(UPDATE|INSERT INTO)\s+inventory_items\b/i.test(line)) {
        violations.push({ file: path.relative(ROOT, file), line: idx + 1, text: line.trim() });
      }
    });
  }
  return violations;
}

if (require.main === module) {
  const violations = scan();
  if (violations.length) {
    console.error(`Inventory-writer violations: ${violations.length} direct writes outside inventory.service`);
    for (const v of violations) console.error(`  ${v.file}:${v.line} ${v.text}`);
    process.exit(1);
  }
  console.log("Inventory-writer scan clean — inventory.service is the only writer of inventory_items.");
}

module.exports = { scan };
