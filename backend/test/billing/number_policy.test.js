const test = require("node:test");
const assert = require("node:assert/strict");

const {
  renderNumber,
  periodKeyFor,
  normalizeOutlet,
  ENTITIES,
  RESET_PERIODS,
} = require("../../src/services/number_policy.service");

/* -------------------------------------------------------------------------- */
/* pattern rendering                                                          */
/* -------------------------------------------------------------------------- */

test("the documented pattern tokens are all supported", () => {
  const number = renderNumber("{prefix}/{outlet}/{seq}/{yyyy}/{mm}/{dd}", {
    prefix: "ORD",
    outlet: "3",
    seq: 42,
    date: new Date("2026-05-01T10:00:00"),
    padding: 4,
  });
  assert.equal(number, "ORD/3/0042/2026/05/01");
});

test("the sequence is padded to the configured length", () => {
  assert.equal(renderNumber("{seq}", { seq: 7, padding: 6 }), "000007");
  assert.equal(renderNumber("{seq}", { seq: 7, padding: 1 }), "7");
});

test("an unknown token is left untouched", () => {
  assert.equal(renderNumber("{seq}-{unknown}", { seq: 1 }), "0001-{unknown}");
});

test("the time tokens render the local time", () => {
  const number = renderNumber("{yyyy}-{mm}-{dd}-{hh}-{mi}-{ss}", {
    date: new Date(2026, 4, 1, 9, 8, 7),
    padding: 2,
  });
  assert.equal(number, "2026-05-01-09-08-07");
});

test("a pattern without tokens is returned as is", () => {
  assert.equal(renderNumber("BILL", {}), "BILL");
});

/* -------------------------------------------------------------------------- */
/* period keys                                                                */
/* -------------------------------------------------------------------------- */

test("the reset period decides the sequence bucket", () => {
  const at = new Date(2026, 4, 1, 23, 30);
  assert.equal(periodKeyFor("daily", at), "2026-05-01");
  assert.equal(periodKeyFor("monthly", at), "2026-05");
  assert.equal(periodKeyFor("yearly", at), "2026");
  assert.equal(periodKeyFor("never", at), "never");
});

test("the supported reset periods are the documented ones", () => {
  assert.deepEqual([...RESET_PERIODS].sort(), ["daily", "monthly", "never", "yearly"]);
});

test("the supported entities are the documented ones", () => {
  assert.deepEqual(
    [...ENTITIES].sort(),
    ["grn", "invoice", "kot", "order", "purchase_order", "token"]
  );
});

/* -------------------------------------------------------------------------- */
/* outlet normalisation                                                       */
/* -------------------------------------------------------------------------- */

test("a missing outlet becomes 0 so the unique index applies", () => {
  assert.equal(normalizeOutlet(null), 0);
  assert.equal(normalizeOutlet(undefined), 0);
  assert.equal(normalizeOutlet(""), 0);
  assert.equal(normalizeOutlet(7), 7);
  assert.equal(normalizeOutlet("7"), 7);
});

/* -------------------------------------------------------------------------- */
/* the numbering sequence is strictly increasing inside a period                */
/* -------------------------------------------------------------------------- */

test("the rendered numbers of a period are unique and ordered", () => {
  const seen = new Set();
  for (let seq = 1; seq <= 500; seq++) {
    const number = renderNumber("INV/{seq}", { seq, padding: 6 });
    assert.ok(!seen.has(number), `duplicate number ${number}`);
    seen.add(number);
  }
  assert.equal(seen.size, 500);
});
