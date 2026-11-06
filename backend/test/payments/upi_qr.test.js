/**
 * The dynamic UPI QR (9.7).
 *
 * The QR must quote the amount that is really due — the share of a split when
 * a part of the bill is settled, never more than the open balance. A captured
 * payment that does not match the QR is FLAGGED, never accepted.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const service = require("../../src/services/gateway_credential.service");

test("a QR may quote the amount that is due", () => {
  assert.equal(service.assertQrAmount(50000, 50000), 50000);
  assert.equal(service.assertQrAmount(20000, 50000), 20000, "a split share is allowed");
});

test("a QR may never quote more than the amount that is due", () => {
  assert.throws(
    () => service.assertQrAmount(60000, 50000),
    (error) => error.code === "QR_AMOUNT_EXCEEDS_DUE"
  );
});

test("a QR must quote a positive amount", () => {
  assert.throws(
    () => service.assertQrAmount(0, 50000),
    (error) => error.code === "INVALID_AMOUNT"
  );
  assert.throws(
    () => service.assertQrAmount(-100, 50000),
    (error) => error.code === "INVALID_AMOUNT"
  );
});

test("a captured payment that matches the QR is accepted", () => {
  const result = service.reconcileQrAmount({ amountMinor: 50000, qrAmountMinor: 50000 });
  assert.equal(result.matched, true);
  assert.equal(result.difference_minor, 0);
});

test("a captured payment that does not match the QR is flagged", () => {
  const result = service.reconcileQrAmount({ amountMinor: 40000, qrAmountMinor: 50000 });
  assert.equal(result.matched, false);
  assert.equal(result.expected_minor, 50000);
  assert.equal(result.received_minor, 40000);
  assert.equal(result.difference_minor, -10000);
});

test("the amount that is due is the invoice total minus the captured payments", async () => {
  const { createDbStub, installStub, uninstallStub } = require("./_stub");

  const stub = createDbStub({
    rules: [
      {
        match: "FROM invoices i",
        rows: [{ total: 1000, paid: 400 }],
      },
    ],
  });
  installStub(stub);

  try {
    const due = await service.getAmountDueMinor(7, 12);
    assert.equal(due, 60000, "1000.00 - 400.00 is 600.00");

    const call = stub.callsMatching("FROM invoices i")[0];
    assert.match(call.sql, /tenant_id/);
    assert.ok(call.params.includes(7));
  } finally {
    uninstallStub();
  }
});
