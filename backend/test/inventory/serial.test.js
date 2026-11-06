/**
 * Serial-number tracking: the lifecycle, the reservation gate and the
 * consistency of reserve -> consume -> return.
 *
 * The consume step is verified against an in-memory serial store that
 * mirrors the SQL: rows are locked, every requested serial must be
 * `reserved` (by this order) before anything is written, and consuming more
 * serials than were reserved is rejected.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SERIAL_STATUSES,
  canTransitionSerialStatus,
  assertSerialTransition,
  isReservableStatus,
  normalizeSerialList,
  assertSerialsReservable,
  assertSerialsConsumable,
  partitionConsumableSerials,
  generateSerialCodes,
} = require("../../src/services/serial.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                               */
/* -------------------------------------------------------------------------- */

test("the serial statuses are the documented ones", () => {
  assert.deepEqual([...SERIAL_STATUSES].sort(), [
    "available",
    "defective",
    "lost",
    "reserved",
    "returned",
    "scrapped",
    "sold",
  ]);
});

test("a serial follows available -> reserved -> sold -> returned", () => {
  assert.equal(canTransitionSerialStatus("available", "reserved"), true);
  assert.equal(canTransitionSerialStatus("reserved", "sold"), true);
  assert.equal(canTransitionSerialStatus("sold", "returned"), true);
});

test("a serial can never skip a state", () => {
  assert.equal(canTransitionSerialStatus("available", "sold"), false);
  assert.equal(canTransitionSerialStatus("reserved", "returned"), false);
  assert.equal(canTransitionSerialStatus("sold", "available"), false);
});

test("an invalid transition raises an AppError", () => {
  assert.throws(
    () => assertSerialTransition("sold", "reserved"),
    (error) => error.status === 409 && error.code === "INVALID_SERIAL_TRANSITION"
  );
  assert.throws(
    () => assertSerialTransition("available", "bogus"),
    (error) => error.status === 400
  );
});

test("only available and returned serials are reservable", () => {
  assert.equal(isReservableStatus("available"), true);
  assert.equal(isReservableStatus("returned"), true);
  assert.equal(isReservableStatus("reserved"), false);
  assert.equal(isReservableStatus("sold"), false);
  assert.equal(isReservableStatus("scrapped"), false);
});

/* -------------------------------------------------------------------------- */
/* Reservation gate                                                            */
/* -------------------------------------------------------------------------- */

test("reserving serials that are already sold is rejected", () => {
  const rows = [
    { serial: "SN1", status: "available" },
    { serial: "SN2", status: "sold" },
  ];
  assert.throws(
    () => assertSerialsReservable(rows, ["SN1", "SN2"]),
    (error) => error.status === 409 && error.code === "SERIALS_NOT_AVAILABLE"
  );
});

test("reserving an unknown serial is rejected", () => {
  assert.throws(
    () => assertSerialsReservable([{ serial: "SN1", status: "available" }], ["NOPE"]),
    (error) => error.code === "SERIALS_NOT_AVAILABLE"
  );
});

test("a duplicate serial list collapses to unique serials", () => {
  assert.deepEqual(normalizeSerialList([" A1 ", "a1", "", "B2"]), ["A1", "B2"]);
});

/* -------------------------------------------------------------------------- */
/* The consume gate — the acceptance criterion                                 */
/* -------------------------------------------------------------------------- */

test("consuming a serial that was never reserved is rejected", () => {
  const rows = [
    { serial: "SN1", status: "available", order_id: null },
    { serial: "SN2", status: "reserved", order_id: 7 },
  ];
  assert.throws(
    () => assertSerialsConsumable(rows, ["SN1"], 7),
    (error) => error.status === 409 && error.code === "SERIALS_NOT_RESERVED"
  );
});

test("consuming a serial reserved by ANOTHER order is rejected", () => {
  const rows = [{ serial: "SN2", status: "reserved", order_id: 99 }];
  assert.throws(
    () => assertSerialsConsumable(rows, ["SN2"], 7),
    (error) => error.code === "SERIALS_NOT_RESERVED"
  );
});

test("consuming more serials than were reserved is rejected", () => {
  const rows = [{ serial: "SN1", status: "reserved", order_id: 7 }];
  assert.throws(
    () => assertSerialsConsumable(rows, ["SN1", "SN2", "SN3"], 7),
    (error) => error.code === "SERIALS_NOT_RESERVED"
  );
});

test("consuming exactly the reserved serials of this order passes", () => {
  const rows = [
    { serial: "SN1", status: "reserved", order_id: 7 },
    { serial: "SN2", status: "reserved", order_id: 7 },
  ];
  assert.doesNotThrow(() => assertSerialsConsumable(rows, ["SN1", "SN2"], 7));
});

test("partitioning splits reserved from unreserved serials", () => {
  const rows = [
    { serial: "SN1", status: "reserved", order_id: 7 },
    { serial: "SN2", status: "available", order_id: null },
  ];
  const { consumable, missing } = partitionConsumableSerials(rows, ["SN1", "SN2"]);
  assert.deepEqual(consumable, ["SN1"]);
  assert.deepEqual(missing, ["SN2"]);
});

/* -------------------------------------------------------------------------- */
/* Serial code generation                                                      */
/* -------------------------------------------------------------------------- */

test("generated serial codes are sequential and stamped", () => {
  const codes = generateSerialCodes("SN42", 3, new Date(2026, 9, 23), 5);
  assert.equal(codes.length, 3);
  assert.deepEqual(codes, [
    "SN42-261023-00005",
    "SN42-261023-00006",
    "SN42-261023-00007",
  ]);
});

/* -------------------------------------------------------------------------- */
/* Atomicity of reserve -> consume -> return                                   */
/* -------------------------------------------------------------------------- */

/**
 * An in-memory stand-in for the `serial_numbers` table that follows the same
 * rules as the SQL: rows are locked, the consume gate is checked before any
 * write, and the whole movement applies or not at all.
 */
function createSerialStore(initial = []) {
  const rows = new Map(initial.map((row) => [row.serial, { ...row }]));
  const movements = [];

  const lock = (serials) => serials.map((s) => rows.get(s)).filter(Boolean);

  return {
    rows,
    movements,
    /** The equivalent of reserveSerialsDB. */
    reserve(serials, orderId) {
      const requested = normalizeSerialList(serials);
      const locked = lock(requested);
      assertSerialsReservable(locked, requested);
      locked.forEach((row) => {
        movements.push({ serial: row.serial, from: row.status, to: "reserved" });
        row.status = "reserved";
        row.order_id = orderId;
      });
      return locked.map((row) => row.serial);
    },
    /** The equivalent of consumeSerialsDB — atomic, all or nothing. */
    consume(serials, orderId, saleId) {
      const requested = normalizeSerialList(serials);
      const locked = lock(requested);
      /* the gate runs FIRST: no write happens when it fails */
      assertSerialsConsumable(locked, requested, orderId);
      locked.forEach((row) => {
        movements.push({ serial: row.serial, from: row.status, to: "sold" });
        row.status = "sold";
        row.sale_id = saleId;
      });
      return locked.map((row) => row.serial);
    },
    /** The equivalent of releaseSerialsDB (refund: sold -> returned). */
    release(serials, target) {
      const requested = normalizeSerialList(serials);
      const locked = lock(requested);
      locked.forEach((row) => {
        assertSerialTransition(row.status, target);
        movements.push({ serial: row.serial, from: row.status, to: target });
        row.status = target;
        row.order_id = null;
        if (target === "available") row.sale_id = null;
      });
      return locked.map((row) => row.serial);
    },
  };
}

test("reserve -> consume -> return keeps the ledger consistent", () => {
  const store = createSerialStore([
    { serial: "SN1", status: "available", order_id: null, sale_id: null },
    { serial: "SN2", status: "available", order_id: null, sale_id: null },
  ]);

  store.reserve(["SN1", "SN2"], 7);
  assert.equal(store.rows.get("SN1").status, "reserved");
  assert.equal(store.rows.get("SN1").order_id, 7);

  store.consume(["SN1", "SN2"], 7, 42);
  assert.equal(store.rows.get("SN1").status, "sold");
  assert.equal(store.rows.get("SN1").sale_id, 42);

  store.release(["SN1"], "returned");
  assert.equal(store.rows.get("SN1").status, "returned");
  assert.equal(store.rows.get("SN2").status, "sold");

  /* the returned unit is sellable again */
  store.reserve(["SN1"], 9);
  assert.equal(store.rows.get("SN1").status, "reserved");

  assert.deepEqual(store.movements.map((m) => m.to), [
    "reserved",
    "reserved",
    "sold",
    "sold",
    "returned",
    "reserved",
  ]);
});

test("a failed consume leaves every serial untouched", () => {
  const store = createSerialStore([
    { serial: "SN1", status: "reserved", order_id: 7, sale_id: null },
    { serial: "SN2", status: "available", order_id: null, sale_id: null },
  ]);

  assert.throws(() => store.consume(["SN1", "SN2"], 7, 42));

  /* nothing was written — SN1 is still reserved, SN2 still available */
  assert.equal(store.rows.get("SN1").status, "reserved");
  assert.equal(store.rows.get("SN2").status, "available");
  assert.equal(store.movements.length, 0);
});

test("a refunded serial returns to stock and can be sold again", () => {
  const store = createSerialStore([
    { serial: "SN1", status: "sold", order_id: 7, sale_id: 42 },
  ]);

  store.release(["SN1"], "returned");
  store.reserve(["SN1"], 8);
  store.consume(["SN1"], 8, 43);

  assert.equal(store.rows.get("SN1").status, "sold");
  assert.equal(store.rows.get("SN1").sale_id, 43);
});
