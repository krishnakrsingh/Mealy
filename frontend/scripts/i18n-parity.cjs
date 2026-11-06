/**
 * i18n parity check for the public locale catalogues.
 *
 *   node scripts/i18n-parity.cjs           # report; missing keys are warnings
 *   node scripts/i18n-parity.cjs --strict  # fail when any key is missing
 *   node scripts/i18n-parity.cjs --fix     # add missing keys with the English text
 *
 * English is the source of truth (i18next falls back to it). The check treats
 * these as hard failures in every mode:
 *   - a locale file that is not valid JSON
 *   - a key that exists only outside English (catalogue drift)
 *   - an empty translation for a non-empty English string
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const LOCALES_DIR = path.join(ROOT, "public", "locales");
const FEATURES_DIR = path.join(ROOT, "src", "i18n", "features");
const SOURCE = "en";

const args = new Set(process.argv.slice(2));
const strict = args.has("--strict");
const fix = args.has("--fix");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function flatten(value, prefix = "", out = {}) {
  for (const [key, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      flatten(child, full, out);
    } else {
      out[full] = child;
    }
  }
  return out;
}

function setDeep(target, dotted, value) {
  const parts = dotted.split(".");
  let node = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    if (!node[part] || typeof node[part] !== "object" || Array.isArray(node[part])) {
      node[part] = {};
    }
    node = node[part];
  }
  node[parts[parts.length - 1]] = value;
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function featureCatalogueStatus(languages) {
  if (!fs.existsSync(FEATURES_DIR)) return [];
  return fs
    .readdirSync(FEATURES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = path.join(FEATURES_DIR, entry.name);
      const source = path.join(dir, `${SOURCE}.json`);
      if (!fs.existsSync(source)) return null;
      const present = languages.filter((language) => fs.existsSync(path.join(dir, `${language}.json`)));
      return { area: entry.name, present, total: languages.length };
    })
    .filter(Boolean);
}

function main() {
  const sourceFile = path.join(LOCALES_DIR, SOURCE, "translation.json");
  if (!fs.existsSync(sourceFile)) {
    console.error(`Missing source catalogue: ${sourceFile}`);
    process.exit(2);
  }

  const languages = fs
    .readdirSync(LOCALES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((language) => fs.existsSync(path.join(LOCALES_DIR, language, "translation.json")));

  const source = readJson(sourceFile);
  const sourceFlat = flatten(source);
  const sourceKeys = Object.keys(sourceFlat);

  console.log(`source: public/locales/${SOURCE}/translation.json (${sourceKeys.length} keys)`);

  let drift = 0;
  let empty = 0;
  let totalMissing = 0;
  const report = [];

  for (const language of languages) {
    if (language === SOURCE) continue;
    const file = path.join(LOCALES_DIR, language, "translation.json");

    let catalogue;
    try {
      catalogue = readJson(file);
    } catch (error) {
      console.error(`\n[${language}] invalid JSON: ${error.message}`);
      drift += 1;
      continue;
    }

    const flat = flatten(catalogue);
    const missing = sourceKeys.filter((key) => !(key in flat));
    const extra = Object.keys(flat).filter((key) => !(key in sourceFlat));
    const blanks = sourceKeys.filter(
      (key) => key in flat && sourceFlat[key] !== "" && String(flat[key]).trim() === ""
    );

    if (fix) {
      for (const key of missing) setDeep(catalogue, key, sourceFlat[key]);
      if (missing.length || blanks.length) writeJson(file, catalogue);
    }

    totalMissing += missing.length;
    drift += extra.length;
    empty += blanks.length;
    report.push({ language, missing, extra, blanks, keys: Object.keys(flat).length });

    const summary = [`${Object.keys(flat).length} keys`];
    if (missing.length) summary.push(`${missing.length} missing`);
    if (extra.length) summary.push(`${extra.length} extra`);
    if (blanks.length) summary.push(`${blanks.length} empty`);
    console.log(`[${language}] ${summary.join(", ")}`);
    if (missing.length && !fix) {
      console.log(`  missing: ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ", ..." : ""}`);
    }
    if (extra.length) {
      console.log(`  extra:   ${extra.slice(0, 8).join(", ")}${extra.length > 8 ? ", ..." : ""}`);
    }
  }

  const features = featureCatalogueStatus(languages);
  if (features.length) {
    console.log("");
    console.log("feature catalogues (src/i18n/features):");
    for (const area of features) {
      console.log(`  ${area.area}: ${area.present.join(", ") || "none"} of ${area.total} locale(s)`);
    }
  }

  if (fix && totalMissing) {
    console.log(`\nfilled ${totalMissing} missing key(s) with the English text.`);
  }

  console.log("");
  console.log(
    `result: ${languages.length} locales, ${totalMissing} missing, ${drift} extra, ${empty} empty`
  );

  if (drift || empty) process.exit(2);
  if (strict && totalMissing) process.exit(1);
  if (totalMissing) {
    console.log("missing keys fall back to English; run with --strict to make this blocking.");
  }
}

main();
