#!/usr/bin/env node
/**
 * Data migration toolkit.
 *
 * Moves the data of another POS into RestroPro.
 *
 *   node scripts/migrate-data.js --from ./export.json --tenant 42 --dry-run
 *   node scripts/migrate-data.js --from ./csv-dir    --tenant 42 --apply
 *
 * Options
 *   --from <path>       a JSON bundle/file or a directory of CSV files
 *   --tenant <id>       the tenant the data belongs to (required)
 *   --entity <key>      only migrate this entity (repeatable)
 *   --mode <mode>       create | update | upsert (default: upsert)
 *   --dry-run           report only, nothing is written (default)
 *   --apply             write the data
 *   --report <path>     write the validation report as JSON
 *   --yes               do not ask for a confirmation
 *
 * The script is idempotent: the business key of every entity is the upsert
 * key, so running it twice never duplicates a row.
 */

"use strict";

const fs = require("fs");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const config = require("../src/services/import_config.service");
const engine = require("../src/services/import_engine.service");
const { AppError } = require("../src/utils/errors");

/**
 * The aliases a foreign POS export may use for our entities.
 */
const SOURCE_ALIASES = {
  categories: ["categories", "category", "menu_categories", "menuCategories"],
  menu_items: ["menu_items", "menuItems", "items", "products", "dishes", "menu"],
  variants: ["menu_item_variants", "variants", "item_variants", "sizes", "menu_item_size"],
  addons: ["menu_item_addons", "addons", "item_addons", "extras"],
  modifier_groups: ["modifier_groups", "modifiers", "modifierGroups", "groups"],
  taxes: ["taxes", "tax", "tax_rates", "gst"],
  payment_types: ["payment_types", "paymentTypes", "payments", "tenders"],
  floors: ["floors", "floor", "areas"],
  tables: ["store_tables", "tables", "dining_tables", "table"],
  customers: ["customers", "customer", "guests", "members"],
  suppliers: ["suppliers", "supplier", "vendors", "vendor"],
  inventory_items: ["inventory_items", "inventory", "stock_items", "ingredients", "raw_material"],
  recipes: ["menu_item_recipes", "recipes", "bom", "bill_of_materials"],
  employees: ["employees", "employee", "staff", "team"],
  staff: ["staff", "staff_members", "employees"],
  users: ["users", "user", "accounts", "logins"],
  discounts: ["discounts", "discount"],
  coupons: ["coupons", "coupon", "promo_codes"],
  menus: ["menus", "menu_groups"],
  kitchen_stations: ["kitchen_stations", "stations", "kitchens"],
  printers: ["printer_configs", "printers"],
  locations: ["locations", "location", "warehouses", "stores"],
  opening_stock: ["opening_stock", "openingStock", "stock_opening", "initial_stock"],
  orders: ["orders", "order", "sales", "bills"],
};

/**
 * Read the command line.
 * @param {string[]} argv
 * @returns {object}
 */
function parseArgs(argv) {
  const args = {
    from: null,
    tenant: null,
    entities: [],
    mode: "upsert",
    apply: false,
    dryRun: true,
    report: null,
    yes: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--from":
        args.from = argv[++i];
        break;
      case "--tenant":
        args.tenant = Number(argv[++i]);
        break;
      case "--entity":
        args.entities.push(argv[++i]);
        break;
      case "--mode":
        args.mode = argv[++i];
        break;
      case "--apply":
        args.apply = true;
        args.dryRun = false;
        break;
      case "--dry-run":
        args.dryRun = true;
        args.apply = false;
        break;
      case "--report":
        args.report = argv[++i];
        break;
      case "--yes":
        args.yes = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg && arg.startsWith("--")) {
          throw new Error(`Unknown option "${arg}".`);
        }
    }
  }

  return args;
}

/**
 * The usage of the script.
 * @returns {string}
 */
function usage() {
  return [
    "Usage: node scripts/migrate-data.js --from <json|csv-dir> --tenant <id> [--apply]",
    "",
    "  --from <path>     a JSON bundle/file or a directory of CSV files",
    "  --tenant <id>     the tenant the data belongs to",
    "  --entity <key>    only migrate this entity (repeatable)",
    "  --mode <mode>     create | update | upsert (default: upsert)",
    "  --dry-run         report only (default)",
    "  --apply           write the data",
    "  --report <path>   write the validation report as JSON",
    "  --yes             do not ask for a confirmation",
  ].join("\n");
}

/**
 * Find the records of an entity in a foreign export.
 * @param {object} source
 * @param {string} entityKey
 * @returns {object[]|null}
 */
function pickRecords(source, entityKey) {
  const aliases = SOURCE_ALIASES[entityKey] || [entityKey];

  const buckets = [];
  if (source && typeof source === "object") {
    if (source.tables && typeof source.tables === "object") buckets.push(source.tables);
    buckets.push(source);
  }

  for (const bucket of buckets) {
    for (const alias of aliases) {
      const value = bucket[alias];
      if (Array.isArray(value)) return value;
      // A bundle of a single tenant may nest the records one level deeper.
      if (value && typeof value === "object" && Array.isArray(value.rows)) return value.rows;
    }
  }

  return null;
}

/**
 * Turn the records of a foreign export into headers and rows.
 * @param {object[]} records
 * @returns {{headers: string[], rows: string[][]}}
 */
function recordsToTable(records) {
  const headers = [];
  for (const record of records) {
    if (!record || typeof record !== "object") continue;
    for (const key of Object.keys(record)) {
      if (!headers.includes(key)) headers.push(key);
    }
  }

  const rows = records.map((record) =>
    headers.map((header) => {
      const value = record ? record[header] : "";
      if (value === null || value === undefined) return "";
      if (typeof value === "object") return JSON.stringify(value);
      return String(value);
    })
  );

  return { headers, rows };
}

/**
 * Read every CSV file of a directory.
 * @param {string} dir
 * @returns {Map<string, {headers: string[], rows: string[][]}>}
 */
function readCsvDirectory(dir) {
  const out = new Map();

  for (const entry of fs.readdirSync(dir)) {
    if (!entry.toLowerCase().endsWith(".csv") && !entry.toLowerCase().endsWith(".tsv")) continue;

    const content = fs.readFileSync(path.join(dir, entry), "utf8");
    const parsed = engine.parseDelimited(content, entry.toLowerCase().endsWith(".tsv") ? "\t" : ",");

    const key = entry.replace(/\.(csv|tsv)$/i, "");
    const entityKey = config
      .listEntities()
      .find((entity) => entity.key === key || key.replace(/[_\s]/g, "") === entity.key.replace(/[_\s]/g, ""))
      ?.key;

    out.set(entityKey || key, parsed);
  }

  return out;
}

/**
 * The entity keys the migration will touch.
 * @param {object} args
 * @param {Map<string, object>} csvTables
 * @returns {string[]}
 */
function resolveEntityKeys(args, csvTables) {
  if (args.entities.length) {
    for (const key of args.entities) config.getEntity(key);
    return args.entities;
  }
  return [...csvTables.keys()];
}

/**
 * Run the migration.
 * @param {object} args
 * @returns {Promise<object>} the report
 */
async function run(args) {
  const tenantId = args.tenant;
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error("--tenant must be a positive integer.");
  }
  if (!args.from) {
    throw new Error("--from is required.");
  }

  const from = path.resolve(args.from);
  if (!fs.existsSync(from)) {
    throw new Error(`The path "${args.from}" does not exist.`);
  }

  const isDirectory = fs.statSync(from).isDirectory();
  const currency = await engine.getTenantCurrency(tenantId);
  const lookup = engine.createSqlLookup({ tenantId });
  const store = engine.createSqlStore({ tenantId, currency });

  const tables = new Map();

  if (isDirectory) {
    for (const [key, parsed] of readCsvDirectory(from)) {
      tables.set(key, { ...parsed, source: path.join(from, key) });
    }
  } else {
    const raw = fs.readFileSync(from, "utf8");
    let source = null;
    try {
      source = JSON.parse(raw);
    } catch (error) {
      throw new Error("The JSON file could not be parsed. Use a directory of CSV files instead.");
    }

    for (const entity of config.listEntities()) {
      const records = pickRecords(source, entity.key);
      if (!records || !records.length) continue;
      tables.set(entity.key, { ...recordsToTable(records), source: from });
    }
  }

  const entityKeys = resolveEntityKeys(args, tables);
  const report = {
    mode: args.mode,
    dryRun: args.dryRun,
    tenant: tenantId,
    generatedAt: new Date().toISOString(),
    entities: [],
    totals: { imported: 0, created: 0, updated: 0, skipped: 0, rejected: 0, warnings: 0 },
  };

  for (const entityKey of entityKeys) {
    const table = tables.get(entityKey);
    if (!table) {
      report.entities.push({ entity: entityKey, status: "skipped", reason: "no data in the source" });
      report.totals.skipped += 1;
      continue;
    }

    const entity = config.getEntity(entityKey);
    if (entity.readOnly) {
      report.entities.push({
        entity: entityKey,
        status: "skipped",
        reason: "the entity is read-only",
      });
      report.totals.skipped += 1;
      continue;
    }

    const mapping = config.autoMapHeaders(entityKey, table.headers).mapping;

    const review = await engine.reviewRows({
      entity,
      mapping,
      headers: table.headers,
      rows: table.rows,
      lookup,
      currency,
    });

    const outcome = await engine.applyImport({
      tenantId,
      entity,
      rows: review.rows,
      mode: args.mode,
      store,
      currency,
      dryRun: args.dryRun,
    });

    const rejected = review.rows
      .filter((row) => row.status === "error")
      .map((row) => ({
        row: row.index,
        errors: row.errors.map((error) => `${error.field}: ${error.message}`),
      }));

    const warnings = review.rows
      .filter((row) => row.status === "warning")
      .map((row) => ({
        row: row.index,
        warnings: row.warnings.map((warning) => `${warning.field}: ${warning.message}`),
      }));

    report.entities.push({
      entity: entityKey,
      status: "ok",
      source: table.source || null,
      mapping,
      summary: review.summary,
      created: outcome.created,
      updated: outcome.updated,
      skipped: outcome.skipped,
      failed: outcome.failed,
      rejected,
      warnings,
    });

    report.totals.imported += outcome.created + outcome.updated;
    report.totals.created += outcome.created;
    report.totals.updated += outcome.updated;
    report.totals.skipped += outcome.skipped;
    report.totals.rejected += rejected.length;
    report.totals.warnings += warnings.length;
  }

  return report;
}

/**
 * Print the report.
 * @param {object} report
 */
function printReport(report) {
  console.log("");
  console.log("RestroPro data migration");
  console.log("========================");
  console.log(`mode:    ${report.dryRun ? "dry run (nothing is written)" : "apply"}`);
  console.log(`tenant:  ${report.tenant}`);
  console.log("");

  for (const entity of report.entities) {
    if (entity.status !== "ok") {
      console.log(`- ${entity.entity}: skipped (${entity.reason})`);
      continue;
    }
    console.log(
      `- ${entity.entity}: ${entity.summary.total} row(s) — ` +
        `${entity.created} created, ${entity.updated} updated, ${entity.skipped} skipped, ` +
        `${entity.rejected.length} rejected, ${entity.warnings.length} warning(s)`
    );
    for (const rejected of entity.rejected.slice(0, 20)) {
      console.log(`    ! row ${rejected.row}: ${rejected.errors.join("; ")}`);
    }
    if (entity.rejected.length > 20) {
      console.log(`    ! ... and ${entity.rejected.length - 20} more rejected row(s)`);
    }
  }

  console.log("");
  console.log(
    `total: ${report.totals.imported} imported, ${report.totals.rejected} rejected, ` +
      `${report.totals.skipped} skipped, ${report.totals.warnings} warning(s)`
  );
}

/**
 * The entry point.
 */
async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exit(1);
    return;
  }

  if (args.help) {
    console.log(usage());
    return;
  }

  let report;
  try {
    report = await run(args);
  } catch (error) {
    console.error(`The migration failed: ${error.message}`);
    if (error instanceof AppError) console.error(`(${error.code})`);
    process.exit(1);
    return;
  }

  printReport(report);

  if (args.report) {
    fs.writeFileSync(path.resolve(args.report), JSON.stringify(report, null, 2), "utf8");
    console.log(`The report was written to ${path.resolve(args.report)}.`);
  }

  if (args.dryRun) {
    console.log("");
    console.log("This was a dry run. Re-run with --apply to write the data.");
  }
}

if (require.main === module) {
  main();
}

module.exports = { parseArgs, pickRecords, recordsToTable, readCsvDirectory, run, usage };
