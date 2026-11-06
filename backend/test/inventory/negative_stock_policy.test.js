/**
 * MON-04 — one negative-stock policy.
 *
 * Every stock movement goes through `inventory.service.applyStockDelta`. The
 * POS used to write `inventory_items` itself and silently drive the quantity
 * negative, while the inventory service refused the same movement. Two
 * contradictory truths about the same row.
 *
 * The policy is now the tenant's POS profile setting:
 *   - `allow_negative_stock = 0` (the default) refuses the sale with
 *     `INSUFFICIENT_STOCK` and changes nothing;
 *   - `allow_negative_stock = 1` lets the sale through and writes an
 *     `audit_logs` row with the action `negative_stock`, so the oversell is
 *     visible to the owner.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const inventoryService = require("../../src/services/inventory.service");
const { applyInventoryDeduction } = require("../../src/services/pos.service");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(BACKEND_ROOT, "src");

/**
 * A connection double that behaves like the row it serves: the quantity is
 * mutated by the UPDATE, so a second movement in the same transaction sees
 * the first one.
 */
function createConn(initialQuantity) {
  const state = { quantity: initialQuantity, log: null, audit: null };
  const calls = [];

  return {
    state,
    calls,
    async query(sql, params = []) {
      calls.push({ sql: String(sql), params });

      if (/FROM menu_item_recipes/.test(sql)) {
        return [
          [
            {
              menu_item_id: 10,
              variant_id: 0,
              addon_id: 0,
              inventory_item_id: 77,
              recipe_quantity: 5,
              ingredient_title: "Flour",
              unit: "kg",
            },
          ],
          [],
        ];
      }

      if (/FROM inventory_items/.test(sql)) {
        return [
          [
            {
              id: 77,
              title: "Flour",
              quantity: state.quantity,
              unit: "kg",
              min_quantity_threshold: 1,
              status: "in",
              cost_price: 1,
            },
          ],
          [],
        ];
      }

      if (/UPDATE inventory_items/.test(sql)) {
        state.quantity = params[0];
        return [{ affectedRows: 1 }];
      }

      if (/INSERT INTO inventory_logs/.test(sql)) {
        state.log = params;
        return [{ insertId: 1 }];
      }

      if (/INSERT INTO audit_logs/.test(sql)) {
        state.audit = params;
        return [{ insertId: 7 }];
      }

      return [{ affectedRows: 0 }];
    },
  };
}

test("the default policy refuses a sale that would go negative", async () => {
  const conn = createConn(2);

  await assert.rejects(
    () =>
      applyInventoryDeduction(
        conn,
        1,
        [{ id: 10, quantity: 1, variant_id: 0, addons_ids: [] }],
        { invoiceId: 5, username: "cashier" }
      ),
    (error) => error.status === 409 && error.code === "INSUFFICIENT_STOCK"
  );

  assert.equal(conn.state.quantity, 2, "nothing was deducted");
  assert.equal(conn.state.log, null, "no ledger row was written");
  assert.equal(conn.state.audit, null, "no audit row was written");
});

test("a tenant that allows negative stock records the oversell", async () => {
  const conn = createConn(2);

  const movements = await applyInventoryDeduction(
    conn,
    1,
    [{ id: 10, quantity: 1, variant_id: 0, addons_ids: [] }],
    { invoiceId: 5, username: "cashier", allowNegative: true }
  );

  assert.equal(conn.state.quantity, -3, "2 - 5 = -3");
  assert.equal(movements.length, 1);
  assert.equal(movements[0].previous_quantity, 2);
  assert.equal(movements[0].new_quantity, -3);

  /* the ledger row is the stock history */
  const log = conn.state.log;
  assert.equal(log[2], "OUT");
  assert.equal(log[4], 2);
  assert.equal(log[5], -3);
  assert.equal(log[7], "cashier");

  /* and the audit row makes the oversell visible to the owner */
  const audit = conn.state.audit;
  assert.equal(audit[3], "negative_stock", "the audit action is distinct");
  assert.equal(audit[4], "inventory_item");
  assert.equal(String(audit[0]), "1");
  assert.equal(audit[1], "cashier");
  const meta = JSON.parse(audit[9]);
  assert.equal(meta.allowed_by, "allow_negative_stock");
  assert.equal(meta.reference_type, "invoice");
  assert.equal(meta.reference_id, "5");
});

test("the setting is read from the tenant's POS profile", () => {
  const pos = fs.readFileSync(path.join(SRC, "services", "pos.service.js"), "utf8");
  const delivery = fs.readFileSync(path.join(SRC, "services", "delivery.service.js"), "utf8");

  for (const source of [pos, delivery]) {
    assert.match(
      source,
      /getAllowNegativeStockDB\(/,
      "every sales path must resolve the tenant setting"
    );
  }

  assert.match(pos, /allowNegative/, "the checkout passes the setting to the deduction");
  assert.match(delivery, /allowNegative/, "the delivery order passes the setting to the deduction");
});

test("no sales service writes the stock quantity itself", () => {
  /* The shared primitive is the only place allowed to move `quantity`.
     Anything else can bypass the policy, the row lock and the audit trail. */
  const offenders = [];
  const files = [];

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) files.push(full);
    }
  };
  walk(SRC);

  for (const file of files) {
    if (file.endsWith(path.join("services", "inventory.service.js"))) continue;
    const source = fs.readFileSync(file, "utf8");
    if (/UPDATE\s+inventory_items[\s\S]{0,80}?SET[\s\S]{0,80}?quantity\s*=/i.test(source)) {
      offenders.push(path.relative(BACKEND_ROOT, file));
    }
  }

  assert.deepEqual(
    offenders,
    [],
    "stock quantity may only be written by inventory.service.applyStockDelta"
  );
});
