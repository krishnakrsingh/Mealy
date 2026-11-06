/**
 * The backend report registry and the frontend report catalog must stay in
 * sync. A report that exists in only one of them is invisible to the user or
 * broken at runtime.
 *
 * The frontend catalogue is a plain ES module that imports the icon set, so it
 * cannot be `require()`d from the backend test runner. The ids are extracted
 * from the source text instead â€” that is exactly the contract we want to
 * assert (the literal id strings of the catalogue).
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  REPORT_TITLES,
  REPORT_BUILDERS,
  REPORT_IDS,
} = require("../../src/services/reports.service");

const FRONTEND_ROOT = path.join(__dirname, "..", "..", "..", "frontend");
const CATALOG_FILE = path.join(FRONTEND_ROOT, "src", "config", "reportCatalog.js");
const REGISTRY_FILE = path.join(FRONTEND_ROOT, "src", "views", "reports", "reportPageRegistry.jsx");

/**
 * Strip the comments of a source file so a commented-out report entry is not
 * mistaken for a registered one.
 * @param {string} source
 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * Every `id: "..."` literal of the frontend catalogue.
 * @param {string} source
 */
function extractCatalogIds(source) {
  const ids = [];
  const pattern = /id:\s*"([a-z0-9-]+)"/g;
  let match = pattern.exec(stripComments(source));
  while (match !== null) {
    ids.push(match[1]);
    match = pattern.exec(stripComments(source));
  }
  return ids;
}

/**
 * Every key of the `REPORT_PAGE_COMPONENTS` map of the frontend registry.
 * @param {string} source
 */
function extractRegistryKeys(source) {
  const start = source.indexOf("const REPORT_PAGE_COMPONENTS");
  if (start === -1) return [];
  const open = source.indexOf("{", start);
  const close = source.indexOf("\n};", open);
  const block = source.slice(open, close === -1 ? source.length : close);

  const keys = [];
  const pattern = /"([a-z0-9-]+)":\s*[A-Za-z]/g;
  let match = pattern.exec(block);
  while (match !== null) {
    keys.push(match[1]);
    match = pattern.exec(block);
  }
  return keys;
}

const frontendAvailable = fs.existsSync(CATALOG_FILE) && fs.existsSync(REGISTRY_FILE);

test("every report builder has a title", () => {
  for (const reportId of REPORT_IDS) {
    assert.ok(REPORT_TITLES[reportId], `missing title for "${reportId}"`);
    assert.equal(typeof REPORT_TITLES[reportId], "string");
  }
});

test("every title has a builder", () => {
  for (const reportId of Object.keys(REPORT_TITLES)) {
    assert.ok(REPORT_BUILDERS[reportId], `missing builder for "${reportId}"`);
    assert.equal(typeof REPORT_BUILDERS[reportId], "function");
  }
});

test("the original 52 reports are still registered", () => {
  const original = [
    "sales-summary", "gross-sales", "net-sales", "sales-by-hour", "sales-by-day",
    "sales-by-month", "sales-by-order-type", "sales-by-table", "invoice-detail",
    "voids-cancellations", "average-order-value", "payment-summary", "cash-report",
    "card-report", "unpaid-orders", "payment-type-mix", "top-selling-items",
    "low-selling-items", "item-sales", "category-sales", "variant-sales",
    "addon-sales", "menu-price-audit", "customer-summary", "new-customers",
    "returning-customers", "top-customers", "customer-birthdays", "member-customers",
    "order-status", "kitchen-performance", "token-report", "qr-order-report",
    "table-turnover", "staff-created-orders", "inventory-summary", "low-stock",
    "stock-movements", "wastage", "recipe-usage", "stock-reorder", "tax-summary",
    "tax-by-item", "service-charge", "daily-close", "invoice-register",
    "reservation-summary", "upcoming-reservations", "reservation-no-show",
    "feedback-summary", "negative-feedback", "recommendation-score",
  ];

  for (const reportId of original) {
    assert.ok(REPORT_IDS.includes(reportId), `the report "${reportId}" disappeared`);
  }
});

test("the new analytics reports are registered", () => {
  const added = [
    "discount-audit", "void-audit", "refund-report", "payment-method-summary",
    "tips-report", "labour-cost", "overtime-report", "attendance-summary",
    "menu-engineering", "food-cost", "wastage-analysis", "stock-valuation",
    "reorder-suggestions", "table-turnover-extended", "waiter-performance",
    "peak-hours-staffing", "crm-retention", "gift-card-liability",
    "daily-close-summary", "gst-summary",
  ];

  for (const reportId of added) {
    assert.ok(REPORT_IDS.includes(reportId), `the report "${reportId}" is missing`);
    assert.ok(REPORT_TITLES[reportId], `the report "${reportId}" has no title`);
  }
});

test("the backend and the frontend catalogue list the same reports", (t) => {
  if (!frontendAvailable) {
    t.skip("the frontend checkout is not next to the backend");
    return;
  }

  const catalogIds = extractCatalogIds(fs.readFileSync(CATALOG_FILE, "utf8"));
  const backendIds = [...REPORT_IDS];

  const missingInFrontend = backendIds.filter((id) => !catalogIds.includes(id));
  const missingInBackend = catalogIds.filter((id) => !backendIds.includes(id));

  assert.deepEqual(missingInFrontend, [], "reports missing in the frontend catalogue");
  assert.deepEqual(missingInBackend, [], "reports missing in the backend registry");
  assert.equal(catalogIds.length, new Set(catalogIds).size, "the frontend catalogue has duplicates");
});

test("every report of the frontend catalogue has a page component", (t) => {
  if (!frontendAvailable) {
    t.skip("the frontend checkout is not next to the backend");
    return;
  }

  const registryKeys = extractRegistryKeys(fs.readFileSync(REGISTRY_FILE, "utf8"));
  const catalogIds = extractCatalogIds(fs.readFileSync(CATALOG_FILE, "utf8"));

  const missing = catalogIds.filter((id) => !registryKeys.includes(id));
  assert.deepEqual(missing, [], "reports without a page component in the frontend registry");
});
