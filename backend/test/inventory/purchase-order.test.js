/**
 * Purchase order lifecycle, totals and the goods receipt.
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  canTransitionPoStatus,
  assertPoTransition,
  computePurchaseOrderTotals,
  statusAfterReceipt,
  computeReceiptPriceVariance,
  formatPurchaseOrderNumber,
  PO_STATUSES,
  PO_TRANSITIONS,
} = require("../../src/services/purchase.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                                */
/* -------------------------------------------------------------------------- */

test("the purchase order statuses are the documented ones", () => {
  assert.deepEqual([...PO_STATUSES].sort(), [
    "approved",
    "cancelled",
    "draft",
    "ordered",
    "partially_received",
    "pending_approval",
    "received",
  ]);
});

test("the lifecycle follows draft -> pending_approval -> approved -> ordered", () => {
  assert.equal(canTransitionPoStatus("draft", "pending_approval"), true);
  assert.equal(canTransitionPoStatus("pending_approval", "approved"), true);
  assert.equal(canTransitionPoStatus("approved", "ordered"), true);
});

test("a purchase order can never skip a state", () => {
  assert.equal(canTransitionPoStatus("draft", "approved"), false);
  assert.equal(canTransitionPoStatus("draft", "ordered"), false);
  assert.equal(canTransitionPoStatus("draft", "received"), false);
});

test("a received purchase order is final", () => {
  assert.deepEqual(PO_TRANSITIONS.received, []);
  assert.equal(canTransitionPoStatus("received", "cancelled"), false);
});

test("a cancelled purchase order is final", () => {
  assert.deepEqual(PO_TRANSITIONS.cancelled, []);
});

test("a pending purchase order can be sent back to the draft", () => {
  assert.equal(canTransitionPoStatus("pending_approval", "draft"), true);
});

test("an invalid transition raises an AppError", () => {
  assert.throws(
    () => assertPoTransition("draft", "received"),
    (error) => error.status === 409 && error.code === "INVALID_PO_TRANSITION"
  );
  assert.throws(
    () => assertPoTransition("draft", "not_a_status"),
    (error) => error.status === 400 && error.code === "INVALID_PO_STATUS"
  );
});

/* -------------------------------------------------------------------------- */
/* Totals                                                                      */
/* -------------------------------------------------------------------------- */

test("an empty purchase order has zero totals", () => {
  const totals = computePurchaseOrderTotals([]);
  assert.equal(totals.sub_total_minor, 0);
  assert.equal(totals.tax_total_minor, 0);
  assert.equal(totals.total_amount_minor, 0);
});

test("the sub total is the sum of the lines", () => {
  const totals = computePurchaseOrderTotals([
    { quantity: 10, unit_price: 25, tax_rate: 0 },
    { quantity: 2, unit_price: 12.5, tax_rate: 0 },
  ]);
  assert.equal(totals.sub_total_minor, 27500);
  assert.equal(totals.total_amount_minor, 27500);
  assert.equal(totals.sub_total, 275);
});

test("the tax is added on top for an exclusive tax", () => {
  const totals = computePurchaseOrderTotals([
    { quantity: 1, unit_price: 100, tax_rate: 18 },
  ]);
  assert.equal(totals.sub_total_minor, 10000);
  assert.equal(totals.tax_total_minor, 1800);
  assert.equal(totals.total_amount_minor, 11800);
});

test("a fractional quantity is supported", () => {
  const totals = computePurchaseOrderTotals([
    { quantity: 2.5, unit_price: 10, tax_rate: 0 },
  ]);
  assert.equal(totals.sub_total_minor, 2500);
});

test("the tax of several lines is summed up", () => {
  const totals = computePurchaseOrderTotals([
    { quantity: 1, unit_price: 100, tax_rate: 10 },
    { quantity: 1, unit_price: 200, tax_rate: 5 },
  ]);
  assert.equal(totals.sub_total_minor, 30000);
  assert.equal(totals.tax_total_minor, 1000 + 1000);
  assert.equal(totals.total_amount_minor, 32000);
});

test("the money is exposed in minor units", () => {
  const totals = computePurchaseOrderTotals([
    { quantity: 1, unit_price: 12.34, tax_rate: 0 },
  ]);
  assert.equal(totals.sub_total_minor, 1234);
  assert.equal(totals.sub_total, 12.34);
});

/* -------------------------------------------------------------------------- */
/* The goods receipt                                                            */
/* -------------------------------------------------------------------------- */

test("a partial receipt moves the order to partially_received", () => {
  assert.equal(statusAfterReceipt("ordered", false), "partially_received");
  assert.equal(statusAfterReceipt("partially_received", false), "partially_received");
});

test("a complete receipt moves the order to received", () => {
  assert.equal(statusAfterReceipt("ordered", true), "received");
  assert.equal(statusAfterReceipt("partially_received", true), "received");
});

test("goods cannot be received against a draft order", () => {
  assert.throws(
    () => statusAfterReceipt("draft", true),
    (error) => error.status === 409 && error.code === "INVALID_PO_TRANSITION"
  );
  assert.throws(
    () => statusAfterReceipt("cancelled", true),
    (error) => error.code === "INVALID_PO_TRANSITION"
  );
});

test("the price variance is the difference against the purchase order", () => {
  const variance = computeReceiptPriceVariance(100, 110, 5);
  assert.equal(variance.variance, 10);
  assert.equal(variance.variance_amount, 50);
});

test("a cheaper delivery produces a negative variance", () => {
  const variance = computeReceiptPriceVariance(100, 90, 2);
  assert.equal(variance.variance, -10);
  assert.equal(variance.variance_amount, -20);
});

test("a delivery at the ordered price has no variance", () => {
  const variance = computeReceiptPriceVariance(100, 100, 3);
  assert.equal(variance.variance, 0);
  assert.equal(variance.variance_amount, 0);
});

/* -------------------------------------------------------------------------- */
/* The number format                                                            */
/* -------------------------------------------------------------------------- */

test("the fallback purchase order number is PO-{outlet}-{year}-{seq}", () => {
  assert.equal(formatPurchaseOrderNumber(2, 2026, 7), "PO-2-2026-0007");
  assert.equal(formatPurchaseOrderNumber(0, 2026, 1234), "PO-0-2026-1234");
});
