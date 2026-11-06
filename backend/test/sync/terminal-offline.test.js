/**
 * The offline behaviour of the terminal.
 *
 * The pure parts of the frontend infrastructure (the cash-only rule, the
 * backoff, the conflict auto-retry and the connectivity state machine) are
 * imported straight from the frontend source, so the rules the terminal
 * enforces are covered by the same test run as the server.
 */

"use strict";

const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const FRONTEND_ROOT = path.resolve(__dirname, "..", "..", "..", "frontend");
const OFFLINE_DIR = path.join(FRONTEND_ROOT, "src", "infrastructure", "offline");

/**
 * Import a module of the frontend infrastructure.
 * @param {string} name
 */
function load(name) {
  return import(pathToFileURL(path.join(OFFLINE_DIR, name)).href);
}

let outbox;
let payments;
let conflicts;
let connectivity;

before(async () => {
  [outbox, payments, conflicts, connectivity] = await Promise.all([
    load("outbox.js"),
    load("offlinePayments.js"),
    load("conflictPolicy.js"),
    load("connectivity.js"),
  ]);
});

/* -------------------------------------------------------------------------- */
/* Only cash may be taken offline                                               */
/* -------------------------------------------------------------------------- */

test("a cash payment may be taken offline", () => {
  const verdict = payments.evaluateOfflinePayments([
    { payment_method_id: 1, method_type: "cash", amount_minor: 500 },
  ]);
  assert.equal(verdict.allowed, true);
});

test("a card payment is refused offline", () => {
  const verdict = payments.evaluateOfflinePayments([
    { payment_method_id: 2, method_type: "card", amount_minor: 500 },
  ]);

  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, "OFFLINE_NON_CASH_PAYMENT");
  assert.equal(verdict.offending.method_type, "card");
});

test("a UPI payment is refused offline", () => {
  const verdict = payments.evaluateOfflinePayments([
    { payment_method_id: 3, method_type: "upi", amount_minor: 500 },
  ]);
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, "OFFLINE_NON_CASH_PAYMENT");
});

test("a split tender that contains a card is refused offline", () => {
  const verdict = payments.evaluateOfflinePayments([
    { payment_method_id: 1, method_type: "cash", amount_minor: 300 },
    { payment_method_id: 2, method_type: "card", amount_minor: 200 },
  ]);
  assert.equal(verdict.allowed, false);
});

test("a payment whose method is unknown is refused offline", () => {
  const verdict = payments.evaluateOfflinePayments([
    { payment_method_id: 99, amount_minor: 200 },
  ]);
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.offending.method_type, "unknown");
});

test("a payment without any method is refused offline", () => {
  const verdict = payments.evaluateOfflinePayments([{ amount_minor: 200 }]);
  assert.equal(verdict.allowed, false);
});

test("the method type is resolved from the payment method list", () => {
  const methods = { 1: "cash", 2: "card" };
  assert.equal(payments.resolveMethodType({ payment_method_id: 2 }, methods), "card");
  assert.equal(payments.resolveMethodType({ payment_method_id: 1 }, methods), "cash");
  assert.equal(payments.resolveMethodType({ payment_method_id: 7 }, methods), "unknown");
});

test("the refusal throws an error the POS can show", () => {
  assert.throws(
    () => payments.assertOfflinePaymentsAllowed([{ method_type: "card" }]),
    (error) => {
      assert.equal(error.code, "OFFLINE_NON_CASH_PAYMENT");
      return true;
    }
  );
});

test("a cash sale passes the offline check", () => {
  assert.doesNotThrow(() =>
    payments.assertOfflinePaymentsAllowed([{ method_type: "cash" }])
  );
});

/* -------------------------------------------------------------------------- */
/* The backoff                                                                  */
/* -------------------------------------------------------------------------- */

test("the backoff starts at two seconds and doubles", () => {
  assert.equal(outbox.backoffDelayMs(1), 2000);
  assert.equal(outbox.backoffDelayMs(2), 4000);
  assert.equal(outbox.backoffDelayMs(3), 8000);
  assert.equal(outbox.backoffDelayMs(4), 16000);
});

test("the backoff is capped at five minutes", () => {
  assert.equal(outbox.backoffDelayMs(10), 300000);
  assert.equal(outbox.backoffDelayMs(50), 300000);
  assert.equal(outbox.BACKOFF_MAX_MS, 5 * 60 * 1000);
});

test("a failed attempt schedules the next one", () => {
  const row = { operation_id: "op-1", attempts: 0, status: "pending", next_attempt_at: 1000 };
  const updated = outbox.markAttemptFailed(row, { now: 1000, error: "network" });

  assert.equal(updated.attempts, 1);
  assert.equal(updated.status, "pending");
  assert.equal(updated.next_attempt_at, 3000);
  assert.equal(updated.last_error, "network");
});

test("a row is flagged as failed after the retry limit", () => {
  let row = { operation_id: "op-1", attempts: 0, status: "pending", next_attempt_at: 0 };
  for (let i = 0; i < outbox.MAX_ATTEMPTS; i += 1) {
    row = outbox.markAttemptFailed(row, { now: 0 });
  }

  assert.equal(row.attempts, outbox.MAX_ATTEMPTS);
  assert.equal(row.status, "failed");
});

test("a row is only sent when its backoff elapsed", () => {
  const row = { operation_id: "op-1", status: "pending", next_attempt_at: 5000 };

  assert.equal(outbox.isReady(row, 4999), false);
  assert.equal(outbox.isReady(row, 5000), true);
});

test("a conflicted row is never sent automatically", () => {
  const row = { operation_id: "op-1", status: "conflict", next_attempt_at: 0 };
  assert.equal(outbox.isReady(row, 10_000), false);
});

test("the ready rows are sent in the order they were created", () => {
  const rows = [
    { operation_id: "c", status: "pending", next_attempt_at: 0, sequence: 3 },
    { operation_id: "a", status: "pending", next_attempt_at: 0, sequence: 1 },
    { operation_id: "b", status: "pending", next_attempt_at: 0, sequence: 2 },
    { operation_id: "d", status: "pending", next_attempt_at: 99_999, sequence: 4 },
  ];

  const ready = outbox.selectReadyRows(rows, 0, 10);
  assert.deepEqual(
    ready.map((row) => row.operation_id),
    ["a", "b", "c"]
  );
});

test("the summary counts the pending, the failed and the conflicted rows", () => {
  const summary = outbox.summarise([
    { status: "pending" },
    { status: "pending" },
    { status: "failed" },
    { status: "conflict" },
    { status: "accepted" },
  ]);

  assert.deepEqual(summary, { pending: 2, failed: 1, conflict: 1 });
});

/* -------------------------------------------------------------------------- */
/* The bounded automatic retry of the conflicts                                 */
/* -------------------------------------------------------------------------- */

test("a conflict is retried automatically after a cooldown", () => {
  const now = 1000;
  const state = conflicts.noteConflictAutoRetry(undefined, now);

  assert.equal(state.attempts, 1);
  assert.equal(state.nextAt, now + 15_000);
  assert.equal(conflicts.conflictAutoRetryEligible(state, now), false);
  assert.equal(conflicts.conflictAutoRetryEligible(state, now + 15_000), true);
});

test("the automatic retry gives up after a bounded number of attempts", () => {
  let state;
  for (let i = 0; i < conflicts.AUTO_RETRY_MAX_ATTEMPTS; i += 1) {
    state = conflicts.noteConflictAutoRetry(state, 0);
  }

  assert.equal(state.attempts, conflicts.AUTO_RETRY_MAX_ATTEMPTS);
  assert.equal(conflicts.conflictAutoRetryExhausted(state), true);
  assert.equal(conflicts.conflictAutoRetryEligible(state, 10_000_000), false);
});

test("only the conflicts the terminal can fix itself are retried", () => {
  assert.equal(conflicts.isAutoRetryable({ code: "NOT_OWNER" }), true);
  assert.equal(conflicts.isAutoRetryable({ code: "VERSION_CONFLICT" }), true);
  assert.equal(conflicts.isAutoRetryable({ code: "FINANCIAL_OPERATION_IMMUTABLE" }), false);
  assert.equal(conflicts.isAutoRetryable({ code: "OFFLINE_NON_CASH_PAYMENT" }), false);
});

/* -------------------------------------------------------------------------- */
/* The connectivity state machine                                               */
/* -------------------------------------------------------------------------- */

test("a fast answer means the terminal is online", () => {
  const verdict = connectivity.evaluateConnectivity({
    navigatorOnline: true,
    probe: { ok: true, latencyMs: 120 },
  });
  assert.equal(verdict.state, "online");
});

test("a slow answer means the terminal is degraded", () => {
  const verdict = connectivity.evaluateConnectivity({
    navigatorOnline: true,
    probe: { ok: true, latencyMs: 4000 },
  });
  assert.equal(verdict.state, "degraded");
});

test("a failed probe means the terminal is offline", () => {
  const verdict = connectivity.evaluateConnectivity({
    navigatorOnline: true,
    probe: { ok: false, error: "network_error" },
  });
  assert.equal(verdict.state, "offline");
});

test("the browser knows best that there is no network", () => {
  const verdict = connectivity.evaluateConnectivity({
    navigatorOnline: false,
    probe: { ok: true, latencyMs: 10 },
  });
  assert.equal(verdict.state, "offline");
  assert.equal(verdict.reason, "browser_offline");
});

test("only a fully offline terminal may queue a sale", () => {
  assert.equal(connectivity.allowsOfflineSale(connectivity.CONNECTIVITY_STATE.OFFLINE), true);
  assert.equal(connectivity.allowsOfflineSale(connectivity.CONNECTIVITY_STATE.DEGRADED), false);
  assert.equal(connectivity.allowsOfflineSale(connectivity.CONNECTIVITY_STATE.ONLINE), false);
});
