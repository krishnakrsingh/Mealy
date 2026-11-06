/**
 * The translation audit.
 *
 * It walks through the feature areas, collects every `t("…")` call of the
 * screens and checks it against the English catalogue of the area. A key that
 * is used but never defined is reported as missing.
 *
 * Run it with:
 *
 *   node src/utils/i18nAudit.js
 *
 * The script is a development tool: it is never imported by the application,
 * so the `node:fs` import below is never part of a bundle.
 */

/* eslint-disable no-console */

const AREAS = ["core", "guest", "kitchen", "analytics", "billing", "dining", "inventory", "workforce"];

/**
 * Flatten a nested catalogue into `a.b.c` keys.
 *
 * @param {object} source
 * @param {string} [prefix]
 * @param {Record<string, unknown>} [target]
 * @returns {Record<string, unknown>}
 */
export function flattenCatalogue(source, prefix = "", target = {}) {
  for (const [name, value] of Object.entries(source || {})) {
    const key = prefix ? `${prefix}.${name}` : name;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenCatalogue(value, key, target);
    } else {
      target[key] = value;
    }
  }
  return target;
}

/**
 * Every `t("…")` key of a piece of code.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function collectTranslationKeys(source) {
  const keys = [];
  const pattern = /\bt\(\s*["'`]([^"'`]+)["'`]/g;
  let match = pattern.exec(source);
  while (match) {
    keys.push(match[1]);
    match = pattern.exec(source);
  }
  return keys;
}

/**
 * The audit of one area.
 *
 * @param {object} options
 * @param {string} options.area
 * @param {object} options.catalogue The parsed `en.json` of the area.
 * @param {Record<string, unknown>} [options.legacy] The legacy catalogue.
 * @param {Record<string, string[]>} [options.usage] The keys per file.
 * @returns {{area: string, total: number, missing: Array<{key: string, files: string[]}>}}
 */
export function auditArea({ area, catalogue, legacy = {}, usage = {} }) {
  const flat = flattenCatalogue(catalogue);
  const legacyFlat = flattenCatalogue(legacy);
  const missing = new Map();
  const dynamic = new Map();

  for (const [file, keys] of Object.entries(usage)) {
    for (const key of keys) {
      // The area can be addressed with or without its own prefix.
      const bare = key.startsWith(`${area}.`) ? key.slice(area.length + 1) : key;

      if (bare in flat || key in flat) continue;
      if (bare in legacyFlat || key in legacyFlat) continue;

      // A dynamic key (`t("purchase_orders.status_${status}")`) can only be
      // checked as a family: at least one key of the family must exist.
      if (key.includes("${")) {
        const family = key.slice(0, key.indexOf("${"));
        const bareFamily = family.startsWith(`${area}.`)
          ? family.slice(area.length + 1)
          : family;

        const exists = (catalogueKeys, legacyKeys) =>
          catalogueKeys.some((entry) => entry.startsWith(family) || entry.startsWith(bareFamily)) ||
          legacyKeys.some((entry) => entry.startsWith(family) || entry.startsWith(bareFamily));

        if (exists(Object.keys(flat), Object.keys(legacyFlat))) continue;

        if (!dynamic.has(key)) dynamic.set(key, []);
        dynamic.get(key).push(file);
        continue;
      }

      if (!missing.has(key)) missing.set(key, []);
      missing.get(key).push(file);
    }
  }

  return {
    area,
    total: Object.values(usage).reduce((sum, keys) => sum + keys.length, 0),
    missing: [...missing.entries()].map(([key, files]) => ({ key, files })),
    dynamic: [...dynamic.entries()].map(([key, files]) => ({ key, files })),
  };
}

/**
 * A dynamic import that the bundlers do not analyse.
 *
 * The audit is a Node script: it must never end up in a browser bundle, and
 * the import of the Node modules must not break a build that happens to walk
 * over this file.
 *
 * @param {string} specifier
 * @returns {Promise<any>}
 */
const importNode = new Function("specifier", "return import(specifier)");

/**
 * Run the audit from the command line.
 */
export async function main() {
  const fs = await importNode("node:fs");
  const path = await importNode("node:path");
  const url = await importNode("node:url");

  const here = path.dirname(url.fileURLToPath(import.meta.url));
  const srcDir = path.resolve(here, "..");
  const featuresDir = path.join(srcDir, "views", "features");
  const legacyFile = path.join(srcDir, "..", "public", "locales", "en", "translation.json");

  const legacy = fs.existsSync(legacyFile)
    ? JSON.parse(fs.readFileSync(legacyFile, "utf8"))
    : {};

  let totalKeys = 0;
  let totalMissing = 0;
  let totalDynamic = 0;

  for (const area of AREAS) {
    const catalogueFile = path.join(srcDir, "i18n", "features", area, "en.json");
    if (!fs.existsSync(catalogueFile)) continue;

    const catalogue = JSON.parse(fs.readFileSync(catalogueFile, "utf8"));
    const areaDir = path.join(featuresDir, area);

    const usage = {};
    if (fs.existsSync(areaDir)) {
      for (const file of fs.readdirSync(areaDir)) {
        if (!/\.jsx?$/.test(file)) continue;
        const source = fs.readFileSync(path.join(areaDir, file), "utf8");
        const keys = collectTranslationKeys(source);
        if (keys.length) usage[file] = keys;
      }
    }

    const report = auditArea({ area, catalogue, legacy, usage });
    totalKeys += report.total;
    totalMissing += report.missing.length;
    totalDynamic += report.dynamic.length;

    console.log(
      `${area.padEnd(10)} ${String(report.total).padStart(4)} keys used · ` +
        `${report.missing.length} missing · ${report.dynamic.length} dynamic`
    );
    for (const entry of report.missing) {
      console.log(`    missing "${entry.key}" (${entry.files.join(", ")})`);
    }
    for (const entry of report.dynamic) {
      console.log(`    unresolved dynamic "${entry.key}" (${entry.files.join(", ")})`);
    }
  }

  console.log(
    `\n${totalKeys} translation keys checked, ${totalMissing} missing, ` +
      `${totalDynamic} unresolved dynamic.`
  );
  return totalMissing === 0 && totalDynamic === 0;
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  process.argv[1].endsWith("i18nAudit.js");

if (isMain) {
  main().then((ok) => {
    if (!ok) process.exitCode = 1;
  });
}

export default auditArea;
