/**
 * Phase 2 backend: public takeaway ordering (reuse of the order engine).
 *
 * Stub-pool only (no MySQL). Proves:
 *  - `mapOrder` exposes `customer_name` + `pickup_time`,
 *  - `normalizePickupTime` accepts ASAP (null) + a future ISO date and
 *    rejects past / malformed values with 400 INVALID_PICKUP_TIME,
 *  - `placeGuestOrder` with `channel: "takeaway"` persists customer_name +
 *    pickup_time + `delivery_type='takeaway'`, applies the packing charge
 *    on TOP of the repriced totals and returns it in totals,
 *  - dine-in behaviour is unchanged (no packing, delivery_type from params).
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const guestOrder = require("../../src/services/guest_order.service");

const TENANT_ID = 7;
const ITEM = {
  id: 5,
  title: "Masala Dosa",
  price: "100.00",
  tax_id: null,
  category_id: 1,
  is_enabled: 1,
  is_available: 1,
  available_from: null,
  available_to: null,
  available_days: null,
  archived_at: null,
  tax_rate: 0,
  tax_type: "other",
  category_is_enabled: 1,
  category_is_guest_visible: 1,
  parcel_charge: null,
};

function futureIso(offsetMs = 2 * 60 * 60 * 1000) {
  return new Date(Date.now() + offsetMs).toISOString();
}

function pastIso() {
  return new Date(Date.now() - 60 * 1000).toISOString();
}

function createMemoryStore() {
  const entries = new Map();
  const keyOf = (tenantId, scope, key) => `${tenantId}:${scope}:${key}`;
  return {
    entries,
    async claim(tenantId, scope, key) {
      const id = keyOf(tenantId, scope, key);
      if (!entries.has(id)) {
        entries.set(id, { state: "claimed", body: null });
        return { state: "claimed" };
      }
      const entry = entries.get(id);
      if (entry.state === "completed") {
        return { state: "completed", body: entry.body, statusCode: 200 };
      }
      return { state: "in_progress" };
    },
    async complete(tenantId, scope, key, { body } = {}) {
      entries.set(keyOf(tenantId, scope, key), { state: "completed", body });
    },
    async release(tenantId, scope, key) {
      entries.delete(keyOf(tenantId, scope, key));
    },
  };
}

function installStub(captured = {}) {
  captured.qrInsert = null;
  captured.events = [];
  captured.sessionToken = "takeaway-session-token";

  const sessionRow = {
    id: 1,
    tenant_id: TENANT_ID,
    table_id: null,
    session_token: captured.sessionToken,
    guest_name: "Asha",
    guest_phone: "9999999999",
    status: "active",
    cart_payload: "[]",
    last_seen_at: new Date(),
    expires_at: new Date(Date.now() + 60 * 60 * 1000),
    created_at: new Date(),
  };

  pool.setPool({
    query: async (sql, params = []) => {
      if (/INSERT INTO guest_sessions/i.test(sql)) return { insertId: 1 };
      if (/FROM guest_sessions/i.test(sql)) {
        if (/WHERE id = \?/i.test(sql)) return [sessionRow];
        return [sessionRow];
      }
      if (/UPDATE guest_sessions/i.test(sql)) return { affectedRows: 1 };
      if (/FROM store_details/i.test(sql)) {
        return [
          {
            tenant_id: TENANT_ID,
            store_image: null,
            store_name: "Test Store",
            address: null,
            phone: null,
            email: null,
            currency: "INR",
            is_qr_menu_enabled: 1,
            unique_qr_code: "STORE",
            is_qr_order_enabled: 1,
            is_feedback_enabled: 1,
            unique_id: null,
            service_charge: 0,
            packing_charge: "10.00",
            packing_charge_per_item: 0,
            packing_charge_tax_rate: 0,
          },
        ];
      }
      // loadChannelMenuData item lookup
      if (/FROM menu_items i/i.test(sql) || /FROM menu_items\s+i/i.test(sql)) {
        return [ITEM];
      }
      // parcel lookup (id, parcel_charge)
      if (/SELECT id, parcel_charge FROM menu_items/i.test(sql)) {
        return [{ id: 5, parcel_charge: null }];
      }
      if (/FROM menu_items_map/i.test(sql) || /JOIN menu_items_map/i.test(sql)) {
        return [
          {
            id: 1,
            name: "Takeaway Menu",
            channel: "takeaway",
            available_from: null,
            available_to: null,
            available_days: null,
            ends_on_next_day: 0,
            is_active: 1,
            menu_item_id: 5,
            price_override: null,
            channel_price_overrides: null,
          },
        ];
      }
      if (/FROM menu_item_variants/i.test(sql) || /FROM menu_item_addons/i.test(sql)) return [];
      if (/FROM qr_orders/i.test(sql)) {
        const pickup = captured.pickupForFinal || null;
        return [
          {
            id: 99,
            date: new Date(),
            delivery_type: captured.deliveryTypeForFinal || null,
            customer_type: "CUSTOMER",
            customer_id: "9999999999",
            customer_name: captured.customerNameForFinal ?? "Asha",
            pickup_time: pickup,
            table_id: null,
            status: "created",
            payment_status: "pending",
            order_source: "qr",
            session_token: captured.sessionToken,
            subtotal: 100,
            tax_total: 0,
            service_charge: 0,
            total_amount: captured.totalForFinal ?? 100,
            currency: "INR",
          },
        ];
      }
      return [];
    },
    withTransaction: async (fn) => {
      const conn = {
        execute: async (sql, params = []) => {
          if (/INSERT INTO qr_orders/i.test(sql)) {
            captured.qrInsert = { sql, params };
            return [{ insertId: 99 }];
          }
          if (/INSERT INTO order_events/i.test(sql)) {
            captured.events.push({ sql, params });
            return [{ insertId: captured.events.length }];
          }
          return [{}];
        },
        query: async (sql, params = []) => {
          if (/INSERT INTO qr_orders/i.test(sql)) {
            captured.qrInsert = { sql, params };
            return [[{ insertId: 99 }], []];
          }
          return [[{}], []];
        },
      };
      return fn(conn);
    },
  });
  return captured;
}

test("mapOrder exposes customer_name and pickup_time (and nulls when absent)", () => {
  const mapped = guestOrder.mapOrder({
    id: 3,
    customer_name: "Asha",
    pickup_time: "2026-11-07 10:00:00",
    table_id: null,
    status: "created",
    payment_status: "pending",
    subtotal: 100,
    tax_total: 0,
    service_charge: 0,
    total_amount: 110,
    currency: "INR",
  });
  assert.equal(mapped.customer_name, "Asha");
  assert.equal(mapped.pickup_time, "2026-11-07 10:00:00");

  const legacy = guestOrder.mapOrder({
    id: 4,
    table_id: 1,
    status: "created",
    payment_status: "pending",
    subtotal: 0,
    tax_total: 0,
    service_charge: 0,
    total_amount: 0,
    currency: "INR",
  });
  assert.equal(legacy.customer_name, null);
  assert.equal(legacy.pickup_time, null);
});

test("normalizePickupTime allows ASAP (null) and a future ISO date", () => {
  assert.equal(guestOrder.normalizePickupTime(null), null);
  assert.equal(guestOrder.normalizePickupTime(undefined), null);
  assert.equal(guestOrder.normalizePickupTime(""), null);
  const future = futureIso();
  const parsed = guestOrder.normalizePickupTime(future);
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.toISOString(), new Date(future).toISOString());
  const asDate = new Date(Date.now() + 3600_000);
  assert.equal(guestOrder.normalizePickupTime(asDate).getTime(), asDate.getTime());
});

test("normalizePickupTime rejects past and malformed values with 400", () => {
  assert.throws(
    () => guestOrder.normalizePickupTime(pastIso()),
    (e) => e.status === 400 && e.code === "INVALID_PICKUP_TIME"
  );
  assert.throws(
    () => guestOrder.normalizePickupTime("not-a-date"),
    (e) => e.status === 400 && e.code === "INVALID_PICKUP_TIME"
  );
  assert.throws(
    () => guestOrder.normalizePickupTime("Nov 6 2026"),
    (e) => e.status === 400 && e.code === "INVALID_PICKUP_TIME"
  );
  assert.throws(
    () => guestOrder.normalizePickupTime(12345),
    (e) => e.code === "INVALID_PICKUP_TIME"
  );
});

test("placeGuestOrder (takeaway) persists customer/pickup + packing on top", async () => {
  const captured = installStub({});
  const pickup = futureIso();
  captured.pickupForFinal = pickup;
  captured.deliveryTypeForFinal = "takeaway";
  captured.totalForFinal = 110;
  try {
    const result = await guestOrder.placeGuestOrder(TENANT_ID, {
      items: [{ item_id: 5, quantity: 1 }],
      customer: { name: "Asha", phone: "9999999999" },
      channel: "takeaway",
      pickupTime: pickup,
      store: createMemoryStore(),
    });

    assert.ok(captured.qrInsert, "qr_orders INSERT must run");
    const sql = captured.qrInsert.sql;
    assert.match(sql, /customer_name/);
    assert.match(sql, /pickup_time/);
    // params: [deliveryType, customerType, customerPhone, tableId, tenantId,
    //   sessionToken, sessionId, clientRequestId, subtotal, tax, service,
    //   total, currency, source, customerName, pickupTime]
    const p = captured.qrInsert.params;
    assert.equal(p[0], "takeaway", "takeaway marks delivery_type");
    assert.equal(p[14], "Asha");
    assert.ok(p[15] instanceof Date, "pickup_time persisted as Date");
    assert.equal(Number(p[11]), 110, "payable includes the 10 packing charge");

    assert.equal(Number(result.totals.totals.payable_total_minor), 11000);
    assert.equal(Number(result.totals.totals.packing_charge_minor), 1000);
    assert.equal(Number(result.totals.packing_charge_minor), 1000);
    assert.equal(result.order.customer_name, "Asha");
    assert.ok(result.order.pickup_time, "pickup_time is exposed");
    assert.equal(result.order.delivery_type, "takeaway");
  } finally {
    pool.setPool(null);
  }
});

test("placeGuestOrder (takeaway, ASAP) persists a null pickup_time", async () => {
  const captured = installStub({});
  captured.deliveryTypeForFinal = "takeaway";
  captured.totalForFinal = 110;
  try {
    const result = await guestOrder.placeGuestOrder(TENANT_ID, {
      items: [{ item_id: 5, quantity: 1 }],
      customer: { name: "Asha", phone: "9999999999" },
      channel: "takeaway",
      pickupTime: null,
      store: createMemoryStore(),
    });
    assert.equal(captured.qrInsert.params[15], null);
    assert.equal(result.order.pickup_time, null);
    assert.equal(Number(result.totals.totals.packing_charge_minor), 1000);
  } finally {
    pool.setPool(null);
  }
});

test("placeGuestOrder (dine-in) is unchanged: no packing, no takeaway marker", async () => {
  const captured = installStub({});
  captured.deliveryTypeForFinal = null;
  captured.totalForFinal = 100;
  try {
    const result = await guestOrder.placeGuestOrder(TENANT_ID, {
      items: [{ item_id: 5, quantity: 1 }],
      customer: { name: "Asha", phone: "9999999999" },
      store: createMemoryStore(),
    });
    const p = captured.qrInsert.params;
    assert.equal(p[0], null, "dine-in keeps the legacy delivery_type");
    assert.equal(Number(p[11]), 100, "no packing folded in");
    assert.equal(result.totals.packing_charge, undefined, "no packing payload for dine-in");
    assert.equal(result.totals.totals.packing_charge_minor, undefined);
    assert.equal(Number(result.totals.totals.payable_total_minor), 10000);
  } finally {
    pool.setPool(null);
  }
});

test("placeGuestOrder rejects a past pickup_time before inserting", async () => {
  const captured = installStub({});
  try {
    await assert.rejects(
      () =>
        guestOrder.placeGuestOrder(TENANT_ID, {
          items: [{ item_id: 5, quantity: 1 }],
          customer: { name: "Asha", phone: "9999999999" },
          channel: "takeaway",
          pickupTime: pastIso(),
          store: createMemoryStore(),
        }),
      (e) => e.status === 400 && e.code === "INVALID_PICKUP_TIME"
    );
    assert.equal(captured.qrInsert, null, "no INSERT must run for an invalid pickup time");
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Controller: channel validation + takeaway customer gate + quote packing     */
/* -------------------------------------------------------------------------- */

const qrmenuController = require("../../src/controllers/qrmenu.controller");

function mockReq(body, qrcode = "STORE") {
  return {
    params: { qrcode },
    query: {},
    body,
    get: () => undefined,
    __: (s) => s,
  };
}
function mockRes() {
  return {
    code: null,
    payload: null,
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

function installControllerStub(captured = {}) {
  const base = installStub(captured);
  // resolveQrContext: table-token lookup first, then store-level lookup.
  const prevQuery = pool.getPool().query;
  pool.setPool({
    query: async (sql, params = []) => {
      if (/FROM store_tables/i.test(sql) && /qr_token/i.test(sql)) return [];
      if (/FROM store_details/i.test(sql) && /unique_qr_code/i.test(sql)) {
        return [{ tenant_id: TENANT_ID }];
      }
      return prevQuery(sql, params);
    },
    withTransaction: pool.getPool().withTransaction,
  });
  return base;
}

test("placeOrderViaQrMenu rejects an unknown channel with 400 INVALID_CHANNEL", async () => {
  const captured = installControllerStub({});
  try {
    await assert.rejects(
      () =>
        qrmenuController.placeOrderViaQrMenu(
          mockReq({ items: [{ item_id: 5, quantity: 1 }], channel: "carrier_pigeon" }),
          mockRes()
        ),
      (e) => e.status === 400 && e.code === "INVALID_CHANNEL"
    );
  } finally {
    pool.setPool(null);
  }
});

test("placeOrderViaQrMenu requires customer name + phone for takeaway", async () => {
  const captured = installControllerStub({});
  captured.deliveryTypeForFinal = "takeaway";
  captured.totalForFinal = 110;
  try {
    await assert.rejects(
      () =>
        qrmenuController.placeOrderViaQrMenu(
          mockReq({ items: [{ item_id: 5, quantity: 1 }], channel: "takeaway" }),
          mockRes()
        ),
      (e) => e.status === 400 && e.code === "TAKEAWAY_CUSTOMER_REQUIRED"
    );
    await assert.rejects(
      () =>
        qrmenuController.placeOrderViaQrMenu(
          mockReq({
            items: [{ item_id: 5, quantity: 1 }],
            channel: "takeaway",
            customer: { name: "Asha", phone: "" },
          }),
          mockRes()
        ),
      (e) => e.code === "TAKEAWAY_CUSTOMER_REQUIRED"
    );
    assert.equal(captured.qrInsert, null, "no order is placed when the gate fails");
  } finally {
    pool.setPool(null);
  }
});

test("placeOrderViaQrMenu does not require a customer for dine-in", async () => {
  const captured = installControllerStub({});
  captured.deliveryTypeForFinal = null;
  captured.totalForFinal = 100;
  try {
    const res = mockRes();
    await qrmenuController.placeOrderViaQrMenu(
      mockReq({ items: [{ item_id: 5, quantity: 1 }] }),
      res
    );
    assert.equal(res.code, 200);
    assert.equal(res.payload.success, true);
    assert.ok(captured.qrInsert, "dine-in order placed without a customer");
  } finally {
    pool.setPool(null);
  }
});

test("quoteCart returns the packing charge for takeaway only", async () => {
  const captured = installControllerStub({});
  try {
    const takeawayRes = mockRes();
    await qrmenuController.quoteCart(
      mockReq({ items: [{ item_id: 5, quantity: 1 }], channel: "takeaway" }),
      takeawayRes
    );
    assert.equal(takeawayRes.code, 200);
    assert.ok(takeawayRes.payload.packing_charge, "takeaway quote carries packing_charge");
    assert.equal(Number(takeawayRes.payload.packing_charge.charge_minor), 1000);
    assert.equal(Number(takeawayRes.payload.totals.payable_total_minor), 11000);
    assert.equal(Number(takeawayRes.payload.totals.packing_charge_minor), 1000);

    const dineInRes = mockRes();
    await qrmenuController.quoteCart(
      mockReq({ items: [{ item_id: 5, quantity: 1 }] }),
      dineInRes
    );
    assert.equal(dineInRes.code, 200);
    assert.equal(dineInRes.payload.packing_charge, undefined, "dine-in quote has no packing");
    assert.equal(Number(dineInRes.payload.totals.payable_total_minor), 10000);
  } finally {
    pool.setPool(null);
  }
});
