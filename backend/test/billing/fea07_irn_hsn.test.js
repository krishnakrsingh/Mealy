/**
 * FEA-07 — IRN determinism + format, HSN violation detection.
 * Pure helpers, no database.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const gst = require("../../src/services/gst.service");

const SAMPLE = {
  invoice_number: "INV/25-26/000042",
  invoice_date: "2026-04-15",
  supplier_gstin: "27ABCDE1234F1Z5",
  recipient_gstin: "29FGHIJ5678K1Z6",
  invoice_value: 11800,
};

test("IRN is deterministic for identical inputs", () => {
  assert.equal(gst.generateIrn(SAMPLE), gst.generateIrn(SAMPLE));
});

test("IRN is 64 hex chars and changes when any field changes", () => {
  const irn = gst.generateIrn(SAMPLE);
  assert.match(irn, /^[0-9a-f]{64}$/);
  assert.ok(gst.isValidIrn(irn));
  for (const change of [
    { invoice_number: "INV/25-26/000043" },
    { invoice_date: "2026-04-16" },
    { supplier_gstin: "27ABCDE1234F1Z9" },
    { recipient_gstin: "29FGHIJ5678K1Z8" },
    { invoice_value: 11801 },
  ]) {
    const other = gst.generateIrn({ ...SAMPLE, ...change });
    assert.notEqual(irn, other, JSON.stringify(change));
  }
});

test("IRN matches an independent SHA-256 over the documented payload string", () => {
  const expected = crypto
    .createHash("sha256")
    .update("INV/25-26/000042|15-04-2026|27ABCDE1234F1Z5|29FGHIJ5678K1Z6|11800.00", "utf8")
    .digest("hex");
  assert.equal(gst.generateIrn(SAMPLE), expected);
});

test("isValidIrn rejects bad shapes", () => {
  for (const bad of ["", "abc", "a".repeat(63), "z".repeat(64), 123, null]) {
    assert.equal(gst.isValidIrn(bad), false, String(bad));
  }
});

test("B2B detection relies on a valid recipient GSTIN", () => {
  assert.equal(gst.isB2bInvoice({ customer_gstin: "29FGHIJ5678K1Z6" }), true);
  assert.equal(gst.isB2bInvoice({ customer_gstin: "not-a-gstin" }), false);
  assert.equal(gst.isB2bInvoice({ customer_gstin: null, invoice_type: "B2B" }), true);
});

test("HSN violations: missing, malformed and rate mismatch are collected", () => {
  const rates = { "100101": 18, "996331": 5 };
  const violations = gst.validateHsnLines(
    [
      { id: "a", hsn_code: null, sac_code: null, rate: 18 },
      { id: "b", hsn_code: "123", rate: 18 },
      { id: "c", hsn_code: "100101", rate: 5 }, // master says 18
      { id: "d", hsn_code: "996331", rate: 5 }, // ok
      { id: "e", sac_code: "998319", rate: 18 }, // service ok (SAC 6 digits)
    ],
    rates
  );
  const codes = violations.map((v) => v.code);
  assert.ok(codes.includes("HSN_MISSING"));
  assert.ok(codes.includes("HSN_INVALID_FORMAT"));
  assert.ok(codes.includes("HSN_RATE_MISMATCH"));
  assert.equal(violations.filter((v) => v.line_id === "d").length, 0);
  assert.equal(violations.filter((v) => v.line_id === "e").length, 0);
  assert.equal(violations.length, 3);
});

test("computeGst attaches hsn violations only when hsnRates is supplied", () => {
  const lines = [{ id: "L1", amount_minor: 10000, quantity: 1, tax: { rate: 18, type: "exclusive" }, hsn_code: "100101" }];
  assert.deepEqual(gst.computeGst(lines).hsn_violations, []);
  const checked = gst.computeGst(lines, { hsnRates: { "100101": 5 } });
  assert.equal(checked.hsn_violations.length, 1);
  assert.equal(checked.hsn_violations[0].code, "HSN_RATE_MISMATCH");
});
