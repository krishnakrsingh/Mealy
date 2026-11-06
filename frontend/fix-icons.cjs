/**
 * Verify and fix @tabler/icons-react imports across the frontend.
 * Replaces non-existent icon names with the closest real export.
 *
 * Usage: node fix-icons.cjs [--check]
 */
const fs = require("fs");
const path = require("path");

const icons = require("@tabler/icons-react");

// Misspelled / invented name -> real export.
const REPLACEMENTS = {
  IconUnlock: "IconLockOpen",
  IconImport: "IconDownload",
  IconExport: "IconUpload",
  IconChartPie2: "IconChartPie",
  IconReportMoney2: "IconReportMoney",
  IconBuildingStore2: "IconBuildingStore",
  IconCoinRupee2: "IconCoinRupee",
  IconShoppingCart2: "IconShoppingCart",
  IconTruckDelivery2: "IconTruckDelivery",
  IconUsersGroup2: "IconUsersGroup",
  IconCalendarStats2: "IconCalendarStats",
  IconChefHat2: "IconChefHat",
  IconReceiptTax2: "IconReceiptTax",
  IconSpeakerphone2: "IconSpeakerphone",
  IconFileSpreadsheet2: "IconFileSpreadsheet",
  IconDatabaseExport2: "IconDatabaseExport",
  IconDatabaseImport2: "IconDatabaseImport",
};

const check = process.argv.includes("--check");

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walk(full, files);
    } else if (/\.(jsx?|tsx?)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

const roots = ["src"];
let bad = 0;
const fixes = [];

for (const root of roots) {
  for (const file of walk(root)) {
    let content = fs.readFileSync(file, "utf8");
    let changed = false;

    // Only inspect tabler import statements.
    const importRe = /import\s*\{([^}]+)\}\s*from\s*"@tabler\/icons-react";/g;
    let match;
    const originals = [];
    while ((match = importRe.exec(content))) originals.push(match);

    for (const m of originals) {
      const names = m[1].split(",").map((s) => s.trim()).filter(Boolean);
      const fixed = names.map((n) => {
        if (icons[n]) return n;
        const repl = REPLACEMENTS[n];
        bad += 1;
        fixes.push(`${path.relative(process.cwd(), file)}: ${n} -> ${repl || "MISSING"}`);
        return repl || n;
      });
      if (fixed.join(", ") !== names.join(", ")) {
        content = content.replace(m[0], `import { ${fixed.join(", ")} } from "@tabler/icons-react";`);
        changed = true;
      }
    }

    if (changed && !check) fs.writeFileSync(file, content, "utf8");
  }
}

console.log(check ? `[check] ${bad} bad icon references` : `fixed ${bad} icon references`);
fixes.forEach((f) => console.log("  " + f));
if (check && bad > 0) process.exit(1);
