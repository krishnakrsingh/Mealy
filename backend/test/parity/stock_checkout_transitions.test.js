/**
 * MySQL-backed stock state transitions for the real POS checkout.
 *
 * Opt-in like the other DB parity suite: set PARITY_TEST_DATABASE_URL to a
 * MySQL URL with CREATE DATABASE rights. The suite creates its own scratch
 * database, migrates and seeds it, and drops ONLY that scratch database.
 *
 * It proves the two transitions that matter for inventory integrity:
 *   1. an explicit stock IN movement updates inventory_items and writes a log;
 *   2. a POS checkout consumes the item's recipe quantity inside the same
 *      transaction and records a sale movement with the order reference.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { spawnSync } = require("child_process");
const mysql = require("mysql2/promise");
const { URL } = require("url");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const DB_URL = process.env.PARITY_TEST_DATABASE_URL || null;

if (!DB_URL) {
  test("stock transitions skipped (set PARITY_TEST_DATABASE_URL)", { skip: true }, () => {});
} else {
  test("stock IN and checkout recipe consumption persist and log correctly", async () => {
    const url = new URL(DB_URL);
    const DB_NAME = `restropro_stock_${process.pid}`;
    const scratchUrl = `mysql://${url.username}:${url.password}@${url.hostname}:${url.port || 3306}/${DB_NAME}`;
    process.env.DATABASE_URL = scratchUrl;
    process.env.DB_SSL_MODE = "require";

    const root = () =>
      mysql.createConnection({
        host: url.hostname,
        port: Number(url.port || 3306),
        user: url.username,
        password: url.password,
        multipleStatements: true,
      });

    async function query(sql, params = []) {
      const conn = await root();
      try {
        await conn.query(`USE \`${DB_NAME}\``);
        const [rows] = await conn.query(sql, params);
        return rows;
      } finally {
        await conn.end();
      }
    }

    function run(script, args = []) {
      const result = spawnSync(process.execPath, [path.join(BACKEND_ROOT, script), ...args], {
        cwd: BACKEND_ROOT,
        env: { ...process.env, DATABASE_URL: scratchUrl },
        encoding: "utf8",
        timeout: 300_000,
      });
      if (result.status !== 0) {
        throw new Error(`${script} failed: ${result.stdout}\n${result.stderr}`);
      }
    }

    let created = false;
    try {
      const conn = await root();
      try {
        await conn.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
        await conn.query(
          `CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
        );
        created = true;
      } finally {
        await conn.end();
      }

      run("src/db/migrate.js");
      run("scripts/seed-dev.js", ["--tenant", `Stock ${Date.now()}`]);

      const [tenant] = await query("SELECT id FROM tenants ORDER BY id DESC LIMIT 1");
      const tenantId = tenant.id;
      const [payment] = await query(
        "SELECT id FROM payment_methods WHERE tenant_id = ? AND method_type = 'cash' LIMIT 1",
        [tenantId]
      );
      const [menuItem] = await query(
        "SELECT id FROM menu_items WHERE tenant_id = ? ORDER BY id LIMIT 1",
        [tenantId]
      );

      const { addInventoryItemDB, addInventoryItemStockMovementDB } = require(
        path.join(BACKEND_ROOT, "src/services/inventory.service.js")
      );
      const { createPosCheckoutDB } = require(
        path.join(BACKEND_ROOT, "src/services/pos.service.js")
      );

      const itemId = await addInventoryItemDB(
        "Parity Flour",
        10,
        "kg",
        1,
        tenantId,
        "admin",
        { cost_price: 10 }
      );
      assert.ok(itemId, "inventory item created");

      await query(
        `INSERT INTO menu_item_recipes
           (menu_item_id, inventory_item_id, quantity, tenant_id, unit)
         VALUES (?, ?, 2.0000, ?, 'kg')`,
        [menuItem.id, itemId, tenantId]
      );

      // Transition 1: explicit stock IN.
      await addInventoryItemStockMovementDB(
        { __: (key) => key },
        itemId,
        "IN",
        5,
        "parity stock in",
        tenantId,
        "admin"
      );
      let [row] = await query(
        "SELECT quantity FROM inventory_items WHERE id = ? AND tenant_id = ?",
        [itemId, tenantId]
      );
      assert.equal(Number(row.quantity), 15, "manual IN movement persisted on the item row");

      // Transition 2: checkout consumes 3 x 2kg of the recipe.
      const result = await createPosCheckoutDB(tenantId, {
        cart: [{ id: menuItem.id, quantity: 3 }],
        payments: [{ payment_method_id: payment.id }],
        order_type: "dine_in",
        source: "pos",
        username: "admin",
        client_request_id: `stock-parity-${process.pid}`,
      });
      assert.ok(result.orderId && result.invoiceId, "checkout persisted order and invoice");

      [row] = await query(
        "SELECT quantity FROM inventory_items WHERE id = ? AND tenant_id = ?",
        [itemId, tenantId]
      );
      assert.equal(Number(row.quantity), 9, "checkout consumed 6kg under the recipe");

      const logs = await query(
        `SELECT type, quantity_change, balance_after, reference_type
           FROM inventory_logs
          WHERE tenant_id = ? AND inventory_item_id = ?
          ORDER BY id ASC`,
        [tenantId, itemId]
      );
      // addInventoryItemDB writes the opening-stock IN row itself.
      assert.equal(logs.length, 3, "opening, manual IN and checkout sale each wrote a log");
      assert.equal(logs[0].type, "IN");
      assert.equal(Number(logs[0].quantity_change), 10);
      assert.equal(logs[1].type, "IN");
      assert.equal(Number(logs[1].quantity_change), 5);
      assert.equal(logs[2].type, "OUT");
      // The log stores magnitude; direction is carried by `type` (OUT).
      assert.equal(Number(logs[2].quantity_change), 6);
      assert.equal(Number(logs[2].balance_after), 9);
      assert.equal(logs[2].reference_type, "invoice");

      // A second checkout with a fresh idempotency key consumes more stock;
      // replaying the SAME key must not consume it twice.
      await createPosCheckoutDB(tenantId, {
        cart: [{ id: menuItem.id, quantity: 1 }],
        payments: [{ payment_method_id: payment.id }],
        order_type: "dine_in",
        source: "pos",
        username: "admin",
        client_request_id: `stock-parity-${process.pid}-replay`,
      });
      const beforeReplay = (
        await query("SELECT quantity FROM inventory_items WHERE id = ?", [itemId])
      )[0].quantity;
      await createPosCheckoutDB(tenantId, {
        cart: [{ id: menuItem.id, quantity: 1 }],
        payments: [{ payment_method_id: payment.id }],
        order_type: "dine_in",
        source: "pos",
        username: "admin",
        client_request_id: `stock-parity-${process.pid}-replay`,
      });
      const afterReplay = (
        await query("SELECT quantity FROM inventory_items WHERE id = ?", [itemId])
      )[0].quantity;
      assert.equal(Number(afterReplay), Number(beforeReplay), "idempotent replay does not consume stock twice");
      assert.equal(Number(afterReplay), 7, "stock after one replayed checkout is 7kg");
      console.log("STOCK PARITY: all state transitions passed");
    } catch (error) {
      console.error("STOCK PARITY FAILED:", error && error.stack ? error.stack : error);
      process.exitCode = 1;
    } finally {
      if (created) {
        const conn = await root();
        try {
          await conn.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
        } finally {
          await conn.end();
        }
      }
      // The mysql2 pool keeps the event loop alive; follow the existing
      // parity suite and exit explicitly after the scratch DB is removed.
      process.exit(process.exitCode || 0);
    }
  });
}
