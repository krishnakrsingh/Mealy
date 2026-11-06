/**
 * G-16 — Receipt, invoice, GST export and dashboard must agree on the same
 * sale, to the paisa.
 *
 * 100 randomized carts run through the real production checkout
 * (`pos.service.createPosCheckoutDB`) against a scratch MySQL database that
 * this test creates, migrates and seeds itself — no live data is touched.
 *
 * For every cart it asserts that all four outputs carry the same numbers:
 *
 *   receipt    — buildOrderPayload + formatReceipt (what gets printed)
 *   invoice    — the `invoices` row the checkout persists
 *   gst export — getGstSummaryReport (what accounting exports) plus the
 *                per-order `order_items.tax_amount` sums
 *   dashboard  — getTodaysRevenueDB (what the dashboard shows)
 *
 * The suite is a no-op unless PARITY_TEST_DATABASE_URL is set, so `npm test`
 * works on machines without MySQL; CI provides one. Progress is appended to
 * `parity-<pid>.progress.log` next to this file, so a killed run still shows
 * how far it got.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const { URL } = require("url");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const DB_URL = process.env.PARITY_TEST_DATABASE_URL || null;

if (!DB_URL) {
  test("parity suite skipped (set PARITY_TEST_DATABASE_URL to run)", { skip: true }, () => {});
  return;
}

const url = new URL(DB_URL);
const DB_NAME = `restropro_parity_${process.pid}`;
const scratchUrl = `mysql://${url.username}:${url.password}@${url.hostname}:${url.port || 3306}/${DB_NAME}`;

/* Must be set before anything under src/ is required (they snapshot env). */
process.env.DATABASE_URL = scratchUrl;
process.env.DB_SSL_MODE = "require";

const TENANT_NAME = `Parity ${Date.now()}`;

const PROGRESS = path.join(__dirname, `parity-${process.pid}.progress.log`);
fs.rmSync(PROGRESS, { force: true });
function step(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  fs.appendFileSync(PROGRESS, line + "\n");
  console.log(line);
}

/* -------------------------------------------------------------------------- */
/* helpers                                                                    */
/* -------------------------------------------------------------------------- */

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function rootConn() {
  return mysql.createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: url.username,
    password: url.password,
    multipleStatements: true,
  });
}

/** Run a statement against the scratch database and return the rows. */
async function scratch(sql, params = []) {
  const conn = await rootConn();
  try {
    await conn.query(`USE \`${DB_NAME}\``);
    const [rows] = await conn.query(sql, params);
    return rows;
  } finally {
    await conn.end();
  }
}

/** Node child process for migrate / seed; throws with the child's output. */
function runNode(script, args) {
  step(`spawn: node ${script} ${args.join(" ")}`);
  const { spawnSync } = require("child_process");
  const res = spawnSync(process.execPath, [path.join(BACKEND_ROOT, script), ...args], {
    cwd: BACKEND_ROOT,
    env: { ...process.env, DATABASE_URL: scratchUrl },
    stdio: "pipe",
    encoding: "utf8",
    timeout: 240_000,
  });
  if (res.status !== 0) {
    throw new Error(`${script} failed (${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
  step(`spawn ok: ${script}`);
  return res.stdout;
}

async function dropScratch() {
  const conn = await rootConn();
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
  } finally {
    await conn.end();
  }
}

/* -------------------------------------------------------------------------- */
/* the parity run                                                             */
/* -------------------------------------------------------------------------- */

test("100 random carts: receipt, invoice, GST export and dashboard agree", async () => {
  step("start");

  const { createPosCheckoutDB } = require(path.join(BACKEND_ROOT, "src", "services", "pos.service.js"));
  const { buildOrderPayload } = require(path.join(BACKEND_ROOT, "src", "services", "print_job.service.js"));
  const formatter = require(path.join(BACKEND_ROOT, "src", "services", "print_formatter.service.js"));
  const money = require(path.join(BACKEND_ROOT, "src", "utils", "money.js"));

  /* Asserions throw; everything after the first failure is skipped. The DB
     pool keeps the event loop alive, so both paths exit the process
     explicitly — non-zero on failure, and only AFTER all assertions passed. */
  try {
    /* ---- scratch database: create, migrate, seed ---------------------- */
    await dropScratch();
    {
      const conn = await rootConn();
      try {
        await conn.query(
          `CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
      } finally {
        await conn.end();
      }
    }
    step("scratch database created");

    runNode("src/db/migrate.js", []);
    runNode("scripts/seed-dev.js", ["--tenant", TENANT_NAME]);
    step("scratch database migrated and seeded");

    /* ---- reference data ----------------------------------------------- */
    await scratch(
      "INSERT INTO taxes (title, rate, type, tenant_id) SELECT 'Parity GST 18%', 18, 'exclusive', id FROM tenants WHERE name = ? LIMIT 1",
      [TENANT_NAME]
    );
    await scratch(
      "INSERT INTO taxes (title, rate, type, tenant_id) SELECT 'Parity GST 5% inclusive', 5, 'inclusive', id FROM tenants WHERE name = ? LIMIT 1",
      [TENANT_NAME]
    );

    const tenantRows = await scratch(`SELECT id FROM tenants WHERE name = ? LIMIT 1`, [TENANT_NAME]);
    const TENANT_ID = tenantRows[0].id;
    const [cash] = await scratch(
      "SELECT id FROM payment_methods WHERE tenant_id = ? AND method_type = 'cash' AND is_active = 1 LIMIT 1",
      [TENANT_ID]
    );
    const CASH_ID = cash.id;

    const taxRows = await scratch(`SELECT id, rate, type FROM taxes WHERE tenant_id = ?`, [TENANT_ID]);
    const tax5 = taxRows.find((r) => Number(r.rate) === 5 && r.type === "exclusive").id;
    const tax18 = taxRows.find((r) => Number(r.rate) === 18 && r.type === "exclusive").id;
    const tax5inc = taxRows.find((r) => r.type === "inclusive").id;

    const [cat] = await scratch(
      "SELECT id FROM categories WHERE tenant_id = ? ORDER BY id ASC LIMIT 1",
      [TENANT_ID]
    );

    /* 18 extra items on top of the 6 seeded ones cover 5% / 18% / inclusive */
    const priceList = [420, 780, 260, 1150, 340, 660];
    for (let i = 0; i < 18; i += 1) {
      const taxId = i % 3 === 0 ? tax18 : i % 7 === 6 ? tax5inc : tax5;
      const price = priceList[i % priceList.length] + (i % 5) * 23;
      await scratch(
        `INSERT INTO menu_items (title, price, net_price, tax_id, category, tenant_id, is_enabled, description)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [`Parity Item ${i + 1}`, price, price, taxId, cat.id, TENANT_ID, `Parity Item ${i + 1}`]
      );
    }
    step("taxes and menu items prepared");

    const items = await scratch(`SELECT id, price, tax_id FROM menu_items WHERE tenant_id = ?`, [TENANT_ID]);

    /* ---- 100 deterministic carts (seeded RNG → reproducible failures) -- */
    const rand = mulberry32(0xc0ffee);
    const CARTS = [];
    for (let i = 0; i < 100; i += 1) {
      const lines = new Map();
      const count = 1 + Math.floor(rand() * 4);
      for (let j = 0; j < count; j += 1) {
        const item = items[Math.floor(rand() * items.length)];
        lines.set(item.id, (lines.get(item.id) || 0) + 1 + Math.floor(rand() * 3));
      }
      CARTS.push([...lines.entries()].map(([id, quantity]) => ({ id, quantity })));
    }
    step(`${CARTS.length} carts generated`);

    /* ---- run every cart through the production checkout ---------------- */
    let grandTotalMinor = 0;
    let sumSubTotalMinor = 0;
    let sumTaxMinor = 0;
    const orderIds = [];

    for (let i = 0; i < CARTS.length; i += 1) {
      const result = await createPosCheckoutDB(TENANT_ID, {
        cart: CARTS[i],
        payments: [{ payment_method_id: CASH_ID }],
        order_type: "dine_in",
        source: "pos",
        username: "admin",
        client_request_id: `parity-${process.pid}-${i}`,
      });
      const totals = result.totals;

      /* -- the invoice the checkout persisted -------------------------- */
      const invoiceRows = await scratch(
        `SELECT sub_total, tax_total, service_charge_total, total, paid_amount, discount_total
           FROM invoices WHERE id = ? AND tenant_id = ?`,
        [result.invoiceId, TENANT_ID]
      );
      const invoice = invoiceRows[0];
      assert.ok(invoice, `cart ${i}: invoice row exists`);
      assert.equal(money.toMinor(invoice.sub_total), totals.sub_total_minor, `cart ${i}: invoice sub_total`);
      assert.equal(money.toMinor(invoice.tax_total), totals.tax_minor, `cart ${i}: invoice tax_total`);
      assert.equal(money.toMinor(invoice.service_charge_total), totals.service_charge_minor, `cart ${i}: invoice service_charge`);
      assert.equal(money.toMinor(invoice.total), totals.total_minor, `cart ${i}: invoice total`);
      assert.equal(money.toMinor(invoice.discount_total), totals.discount_minor, `cart ${i}: invoice discount_total`);
      assert.equal(money.toMinor(invoice.paid_amount), totals.total_minor, `cart ${i}: invoice fully tendered`);

      /* -- the receipt the register would print ------------------------- */
      const payload = await buildOrderPayload(TENANT_ID, result.orderId);
      assert.equal(payload.total_minor, totals.total_minor, `cart ${i}: receipt payload total`);
      assert.equal(payload.subtotal_minor, totals.sub_total_minor, `cart ${i}: receipt payload subtotal`);
      assert.equal(payload.tax_total_minor, totals.tax_minor, `cart ${i}: receipt payload tax`);
      const receipt = formatter.formatReceipt(payload, { width: 42 });
      assert.equal(receipt.totals.totalMinor, totals.total_minor, `cart ${i}: receipt prints the total`);
      assert.equal(receipt.totals.taxMinor, totals.tax_minor, `cart ${i}: receipt prints the tax`);

      /* -- the GST export lines (order_items.tax_amount) ---------------- */
      const taxSums = await scratch(
        `SELECT CAST(COALESCE(SUM(tax_amount * 100), 0) AS SIGNED) AS tax_minor
           FROM order_items WHERE order_id = ? AND tenant_id = ?`,
        [result.orderId, TENANT_ID]
      );
      assert.equal(Number(taxSums[0].tax_minor), totals.tax_minor, `cart ${i}: line taxes sum to the invoice tax`);

      grandTotalMinor += totals.total_minor;
      sumSubTotalMinor += totals.sub_total_minor;
      sumTaxMinor += totals.tax_minor;
      orderIds.push(result.orderId);

      if ((i + 1) % 10 === 0) step(`carts completed: ${i + 1}/100 (total so far ${grandTotalMinor} paisa)`);
    }

    /* -- the dashboard sums the same money -------------------------------- */
    const { getTodaysRevenueDB } = require(path.join(BACKEND_ROOT, "src", "services", "dashboard.service.js"));
    const dashboard = await getTodaysRevenueDB(TENANT_ID);
    assert.equal(money.toMinor(dashboard.total_revenue), grandTotalMinor, "dashboard revenue == summed invoice totals");
    assert.equal(money.toMinor(dashboard.net_sales), sumSubTotalMinor, "dashboard net_sales == summed invoice subtotals");
    assert.equal(money.toMinor(dashboard.tax_total), sumTaxMinor, "dashboard tax == summed invoice taxes");
    assert.equal(Number(dashboard.invoice_count), orderIds.length, "dashboard invoice count");

    /* -- the GST summary export agrees to the paisa ------------------------ */
    const reports = require(path.join(BACKEND_ROOT, "src", "services", "reports.service.js"));
    const report = await reports.getReportByIdDB("gst-summary", "today", null, null, TENANT_ID);
    assert.equal(report.reportId, "gst-summary");
    const taxCollected = report.summary.find((entry) => entry.label === "Tax Collected");
    assert.ok(taxCollected, "the export reports Tax Collected");
    assert.equal(
      Math.round(Number(taxCollected.value) * 100),
      sumTaxMinor,
      "GST export tax == summed order line taxes"
    );

    step("ALL PARITY ASSERTIONS PASSED");
    await dropScratch();
    step("scratch database dropped — run PASSED, exiting");
    process.exit(0);
  } catch (err) {
    step(`FATAL: ${err && err.stack ? err.stack : String(err)}`);
    try {
      await dropScratch();
    } catch (dropErr) {
      step(`scratch drop also failed: ${dropErr.message}`);
    }
    process.exit(1);
  }
});
