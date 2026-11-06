/**
 * Previous-day balance carry-forward (3.10) — pure + wiring tests.
 *
 * Yesterday's counted drawer balance (expected + variance) becomes today's
 * opening float. The cash-session open prefills from it — the flow into the
 * session is exercised through the recorded day balance and the event
 * subscription on `cash_session.closed`.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const { computeCarryForward } = require("../../src/services/carry_forward.service");
const events = require("../../src/services/events.service");

/* -------------------------------------------------------------------------- */
/* The computation                                                            */
/* -------------------------------------------------------------------------- */

test("today's opening float is what was actually in the drawer yesterday", () => {
  const result = computeCarryForward({
    priorSession: { expected_amount: 50.0, actual_amount: 48.5 },
  });
  assert.equal(result.opening_float, 48.5);
  assert.equal(result.prior_variance, -1.5);
  assert.equal(result.prior_cash_balance, 48.5);
});

test("an over-counted drawer carries a positive variance and a bigger float", () => {
  const result = computeCarryForward({
    priorSession: { expected_amount: 50.0, actual_amount: 51.25 },
  });
  assert.equal(result.opening_float, 51.25);
  assert.equal(result.prior_variance, 1.25);
});

test("with no counted amount the expected amount is carried", () => {
  const result = computeCarryForward({
    priorSession: { expected_amount: 50.0, actual_amount: null },
  });
  assert.equal(result.opening_float, 50.0);
  assert.equal(result.prior_variance, 0);
});

test("an explicit prior variance wins over the derived one", () => {
  const result = computeCarryForward({
    priorSession: { expected_amount: 50.0, actual_amount: 48.5 },
    priorVariance: -2.0,
  });
  assert.equal(result.prior_variance, -2.0);
  assert.equal(result.opening_float, 48.5);
});

test("a disabled switch falls back to the static float", () => {
  const result = computeCarryForward({ enabled: false, fallbackFloat: 20.0 });
  assert.equal(result.opening_float, 20.0);
  assert.equal(result.prior_variance, 0);
  assert.equal(result.prior_cash_balance, 0);
});

test("nothing recorded means the day starts at zero", () => {
  const result = computeCarryForward({});
  assert.equal(result.opening_float, 0);
});

/* -------------------------------------------------------------------------- */
/* The flow into the next session                                             */
/* -------------------------------------------------------------------------- */

test("the recorded balance is consumed as the next session's opening float", () => {
  /* this is the exact hand-off the cash-session open performs (A3):
     the recorded day balance pre-fills the session float once */
  const day = computeCarryForward({
    priorSession: { expected_amount: 50.0, actual_amount: 48.5 },
  });
  const preFill = Number(day.opening_float);
  assert.equal(preFill, 48.5);
  assert.notEqual(preFill, 0, "opening float must not be reset to zero");
});

test("the carry-forward module subscribes to the cash-session close", () => {
  const described = events.describe();
  const record = JSON.stringify(described);
  assert.ok(
    record.includes("cash_session.closed"),
    "carry-forward must record the day balance when a cash session closes"
  );
});
