/**
 * The anomaly and duplicate-transaction detector.
 *
 * The rules are pure functions over a plain data set.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const anomaly = require("../../src/services/ai_anomaly.service");

const AT = (iso) => new Date(iso).toISOString().slice(0, 19).replace("T", " ");

test("two payments of the same invoice are a duplicate", () => {
  const found = anomaly.detectDuplicatePayments([
    { id: 1, invoice_id: 9, amount: 500, method_type: "cash", created_at: AT("2026-10-22T10:00:00") },
    { id: 2, invoice_id: 9, amount: 500, method_type: "cash", created_at: AT("2026-10-22T10:01:00") },
  ]);

  assert.equal(found.length, 1);
  assert.equal(found[0].type, "duplicate_payment");
  assert.equal(found[0].severity, "critical");
  assert.equal(found[0].entityId, "9");
});

test("payments far apart are not duplicates", () => {
  const found = anomaly.detectDuplicatePayments([
    { id: 1, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:00:00") },
    { id: 2, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T14:00:00") },
  ]);
  assert.deepEqual(found, []);
});

test("payments of a different amount are not duplicates", () => {
  const found = anomaly.detectDuplicatePayments([
    { id: 1, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:00:00") },
    { id: 2, invoice_id: 9, amount: 700, created_at: AT("2026-10-22T10:01:00") },
  ]);
  assert.deepEqual(found, []);
});

test("two identical orders inside the window are a duplicate", () => {
  const found = anomaly.detectIdenticalOrders([
    { id: 11, total: 450, item_count: 2, item_signature: "1x2|4x1", created_at: AT("2026-10-22T19:00:00") },
    { id: 12, total: 450, item_count: 2, item_signature: "1x2|4x1", created_at: AT("2026-10-22T19:00:30") },
  ]);

  assert.equal(found.length, 1);
  assert.equal(found[0].type, "identical_order");
  assert.equal(found[0].entityId, "12");
});

test("an abnormal discount is reported", () => {
  const found = anomaly.detectAbnormalDiscountUsage([
    { id: 3, order_id: 8, type: "percentage", value: 80, discount_amount: 400, created_by: "chef" },
  ]);

  assert.equal(found.length, 1);
  assert.equal(found[0].type, "abnormal_discount");
  assert.equal(found[0].details.percent, 80);
});

test("a normal discount is not reported", () => {
  assert.deepEqual(
    anomaly.detectAbnormalDiscountUsage([
      { id: 3, order_id: 8, type: "percentage", value: 10, discount_amount: 50 },
    ]),
    []
  );
});

test("a refund spike is reported", () => {
  const found = anomaly.detectRefundSpike(
    [
      { amount: 900, created_at: AT("2026-10-22T10:00:00") },
      { amount: 900, created_at: AT("2026-10-22T11:00:00") },
    ],
    { baseline: 500, factor: 3, minimum: 1000 }
  );

  assert.equal(found.length, 1);
  assert.equal(found[0].type, "refund_spike");
  assert.equal(found[0].details.refund_total, 1800);
});

test("a refund total inside the baseline is not a spike", () => {
  assert.deepEqual(
    anomaly.detectRefundSpike([{ amount: 100 }], { baseline: 500, factor: 3, minimum: 1000 }),
    []
  );
});

test("an off-hours transaction is reported", () => {
  const found = anomaly.detectOffHoursTransactions([
    { id: 4, amount: 900, hour: 2, created_at: AT("2026-10-22T02:10:00") },
  ]);

  assert.equal(found.length, 1);
  assert.equal(found[0].type, "off_hours_transaction");
});

test("an impossible amount is reported", () => {
  const found = anomaly.detectImpossibleAmounts([
    { id: 5, amount: -100, created_at: AT("2026-10-22T12:00:00") },
    { id: 6, amount: 99999999, created_at: AT("2026-10-22T12:00:00") },
  ]);

  assert.equal(found.length, 2);
  assert.ok(found.every((entry) => entry.type === "impossible_amount"));
});

test("every anomaly carries a stable fingerprint", () => {
  const first = anomaly.detectDuplicatePayments([
    { id: 1, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:00:00") },
    { id: 2, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:01:00") },
  ]);
  const second = anomaly.detectDuplicatePayments([
    { id: 1, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:00:00") },
    { id: 2, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:01:00") },
  ]);

  assert.equal(first[0].fingerprint, second[0].fingerprint);
  assert.match(first[0].fingerprint, /^[a-f0-9]{40}$/);
});

test("the detector runs every rule of the data set", () => {
  const found = anomaly.evaluateAnomalies({
    payments: [
      { id: 1, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:00:00") },
      { id: 2, invoice_id: 9, amount: 500, created_at: AT("2026-10-22T10:01:00") },
    ],
    orders: [
      { id: 11, total: 450, item_signature: "1x2", created_at: AT("2026-10-22T19:00:00") },
      { id: 12, total: 450, item_signature: "1x2", created_at: AT("2026-10-22T19:00:30") },
    ],
    discounts: [{ id: 3, order_id: 8, type: "percentage", value: 80, created_at: AT("2026-10-22T10:00:00") }],
    refunds: [{ amount: 5000, created_at: AT("2026-10-22T10:00:00") }],
    transactions: [{ id: 6, amount: -1, hour: 2, created_at: AT("2026-10-22T02:00:00") }],
  }, { baseline: 500 });

  const types = found.map((entry) => entry.type);
  assert.ok(types.includes("duplicate_payment"));
  assert.ok(types.includes("identical_order"));
  assert.ok(types.includes("abnormal_discount"));
  assert.ok(types.includes("refund_spike"));
  assert.ok(types.includes("off_hours_transaction"));
  assert.ok(types.includes("impossible_amount"));
});
