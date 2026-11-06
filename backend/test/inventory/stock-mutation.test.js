/**
 * The stock mutation primitives (`applyStockDelta`, `applyLocationStockDelta`).
 *
 * The connection is an in-memory double that records the statements and
 * returns canned rows, so the behaviour (locking, the quantity arithmetic,
 * the log row and the low stock event) can be verified without a database.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const inventoryService = require("../../src/services/inventory.service");

/**
 * A minimal in-memory connection double.
 *
 * @param {object} state { items: {id: row}, locationStock: {key: row} }
 */
function createConn(state) {
  const statements = [];

  return {
    statements,
    async query(sql, params = []) {
      statements.push({ sql: sql.replace(/\s+/g, " ").trim(), params });

      /* SELECT ... FROM inventory_items ... FOR UPDATE */
      if (sql.includes("FROM inventory_items")) {
        const row = state.items[params[0]];
        return [[row].filter(Boolean)];
      }

      /* SELECT ... FROM location_stock ... FOR UPDATE */
      if (sql.includes("FROM location_stock")) {
        const key = `${params[0]}:${params[1]}`;
        const row = state.locationStock[key];
        return [[row].filter(Boolean)];
      }

      /* INSERT INTO location_stock */
      if (sql.includes("INSERT INTO location_stock")) {
        const key = `${params[0]}:${params[1]}`;
        state.locationStock[key] = {
          id: Object.keys(state.locationStock).length + 1,
          quantity: 0,
          average_cost: 0,
        };
        return [{ insertId: state.locationStock[key].id }];
      }

      /* UPDATE inventory_items */
      if (sql.includes("UPDATE inventory_items")) {
        const item = state.items[params[2]];
        if (item) {
          item.quantity = params[0];
          item.status = params[1];
        }
        return [{ affectedRows: 1 }];
      }

      /* UPDATE location_stock */
      if (sql.includes("UPDATE location_stock")) {
        const key = Object.keys(state.locationStock).find((k) =>
          state.locationStock[k].id === params[2]
        );
        if (key) {
          state.locationStock[key].quantity = params[0];
          state.locationStock[key].average_cost = params[1];
        }
        return [{ affectedRows: 1 }];
      }

      /* INSERT INTO inventory_logs */
      if (sql.includes("INSERT INTO inventory_logs")) {
        state.logs = state.logs || [];
        state.logs.push(params);
        return [{ insertId: state.logs.length }];
      }

      return [{ affectedRows: 0 }];
    },
  };
}

test("a positive delta increases the quantity and writes an IN log", async () => {
  const state = {
    items: {
      7: {
        id: 7,
        title: "Tomatoes",
        quantity: 10,
        unit: "kg",
        min_quantity_threshold: 5,
        status: "in",
        cost_price: 20,
      },
    },
    locationStock: {},
  };
  const conn = createConn(state);

  const result = await inventoryService.applyStockDelta(conn, {
    tenantId: 1,
    itemId: 7,
    delta: 4,
    type: "IN",
    log: { note: "Goods received", referenceType: "purchase_receipt", referenceId: 12, unitCost: 25 },
  });

  assert.equal(result.previousQuantity, 10);
  assert.equal(result.newQuantity, 14);
  assert.equal(result.status, "in");
  assert.equal(state.items[7].quantity, 14);

  assert.equal(state.logs.length, 1);
  const log = state.logs[0];
  assert.equal(log[2], "IN");
  assert.equal(log[3], 4); // quantity_change
  assert.equal(log[4], 10); // previous_quantity
  assert.equal(log[5], 14); // new_quantity
  assert.equal(log[10], "purchase_receipt"); // reference_type
  assert.equal(log[11], "12"); // reference_id
  assert.equal(log[12], 25); // unit_cost
  assert.equal(log[13], 14); // balance_after
});

test("a negative delta reduces the quantity and writes an OUT log", async () => {
  const state = {
    items: {
      7: {
        id: 7,
        title: "Tomatoes",
        quantity: 10,
        unit: "kg",
        min_quantity_threshold: 5,
        status: "in",
        cost_price: 20,
      },
    },
    locationStock: {},
  };
  const conn = createConn(state);

  const result = await inventoryService.applyStockDelta(conn, {
    tenantId: 1,
    itemId: 7,
    delta: -3,
    type: "OUT",
    log: { note: "Sale" },
  });

  assert.equal(result.newQuantity, 7);
  assert.equal(state.logs[0][2], "OUT");
  assert.equal(state.logs[0][3], 3); // the absolute value
});

test("the delta never takes the stock below zero", async () => {
  const state = {
    items: {
      7: {
        id: 7,
        title: "Tomatoes",
        quantity: 2,
        unit: "kg",
        min_quantity_threshold: 5,
        status: "low",
        cost_price: 20,
      },
    },
    locationStock: {},
  };
  const conn = createConn(state);

  await assert.rejects(
    () =>
      inventoryService.applyStockDelta(conn, {
        tenantId: 1,
        itemId: 7,
        delta: -5,
        type: "OUT",
        log: {},
      }),
    (error) => error.status === 409 && error.code === "INSUFFICIENT_STOCK"
  );

  /* nothing was written */
  assert.equal(state.items[7].quantity, 2);
  assert.equal(state.logs, undefined);
});

test("a missing item raises a not found error", async () => {
  const conn = createConn({ items: {}, locationStock: {} });
  await assert.rejects(
    () =>
      inventoryService.applyStockDelta(conn, {
        tenantId: 1,
        itemId: 99,
        delta: 1,
        type: "IN",
        log: {},
      }),
    (error) => error.status === 404 && error.code === "INVENTORY_ITEM_NOT_FOUND"
  );
});

test("the status follows the threshold after the movement", async () => {
  const state = {
    items: {
      7: {
        id: 7,
        title: "Tomatoes",
        quantity: 10,
        unit: "kg",
        min_quantity_threshold: 5,
        status: "in",
        cost_price: 20,
      },
    },
    locationStock: {},
  };
  const conn = createConn(state);

  const result = await inventoryService.applyStockDelta(conn, {
    tenantId: 1,
    itemId: 7,
    delta: -6,
    type: "OUT",
    log: {},
  });

  assert.equal(result.newQuantity, 4);
  assert.equal(result.status, "low");
  assert.equal(state.items[7].status, "low");
});

test("the location stock rolls its own weighted average cost forward", async () => {
  const state = {
    items: {},
    locationStock: {
      "1:7": { id: 5, quantity: 10, average_cost: 20 },
    },
  };
  const conn = createConn(state);

  const result = await inventoryService.applyLocationStockDelta(conn, {
    tenantId: 1,
    locationId: 1,
    itemId: 7,
    delta: 10,
    unitCost: 30,
  });

  assert.equal(result.quantity, 20);
  assert.equal(result.average_cost, 25); // (10*20 + 10*30) / 20
  assert.equal(state.locationStock["1:7"].quantity, 20);
  assert.equal(state.locationStock["1:7"].average_cost, 25);
});

test("a location stock row is created when it does not exist yet", async () => {
  const state = { items: {}, locationStock: {} };
  const conn = createConn(state);

  const result = await inventoryService.applyLocationStockDelta(conn, {
    tenantId: 1,
    locationId: 3,
    itemId: 7,
    delta: 8,
    unitCost: 12.5,
  });

  assert.equal(result.quantity, 8);
  assert.equal(result.average_cost, 12.5);
});

test("a location transfer that exceeds the source stock is rejected", async () => {
  const state = {
    items: {},
    locationStock: {
      "1:7": { id: 5, quantity: 2, average_cost: 20 },
    },
  };
  const conn = createConn(state);

  await assert.rejects(
    () =>
      inventoryService.applyLocationStockDelta(conn, {
        tenantId: 1,
        locationId: 1,
        itemId: 7,
        delta: -5,
      }),
    (error) => error.status === 409 && error.code === "INSUFFICIENT_LOCATION_STOCK"
  );

  assert.equal(state.locationStock["1:7"].quantity, 2);
});

test("a missing location stock row can be skipped", async () => {
  const state = { items: {}, locationStock: {} };
  const conn = createConn(state);

  const result = await inventoryService.applyLocationStockDelta(conn, {
    tenantId: 1,
    locationId: 9,
    itemId: 7,
    delta: -5,
    skipWhenMissing: true,
  });

  assert.equal(result.skipped, true);
  assert.equal(state.locationStock["9:7"], undefined);
});
