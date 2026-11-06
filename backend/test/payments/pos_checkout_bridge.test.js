/**
 * The register never decides what a bill costs (MON-01).
 *
 * The authoritative checkout prices the cart from the database, records the
 * tender, and reserves the daily token. The legacy endpoint that accepted the
 * browser's totals must stay a thin wrapper: every client-supplied money
 * field is discarded there, not merely hidden by the UI.
 *
 * The money path is stubbed out everywhere else in this suite, so these
 * invariants are asserted on the source — the same pattern the MON-03
 * ordering rules use. They hold regardless of the stub.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const FRONTEND_POS = path.resolve(BACKEND_ROOT, "..", "frontend", "src", "views", "POSPage.jsx");
const FRONTEND_CONTROLLER = path.resolve(BACKEND_ROOT, "..", "frontend", "src", "controllers", "pos.controller.js");

const checkout = fs.readFileSync(
  path.join(BACKEND_ROOT, "src", "services", "pos.service.js"),
  "utf8"
);

const legacyWrapper = fs.readFileSync(
  path.join(BACKEND_ROOT, "src", "controllers", "pos.controller.js"),
  "utf8"
);

const migration036 = fs.readFileSync(
  path.join(BACKEND_ROOT, "migrations", "2026_10_22_036_payment_method_bridge.sql"),
  "utf8"
);

const settings = fs.readFileSync(
  path.join(BACKEND_ROOT, "src", "services", "settings.service.js"),
  "utf8"
);

test("the legacy tender id is translated before any total is priced", () => {
  const resolve = checkout.indexOf("resolvePaymentMethodsDB(tenantId, payments)");
  const discounts = checkout.indexOf("const chosenPaymentMethodId");
  const payments = checkout.indexOf("/* the payments */");

  assert.ok(resolve !== -1, "the checkout must translate the tender ids");
  assert.ok(discounts !== -1, "the discount section must exist");
  assert.ok(payments !== -1, "the payments section must exist");
  assert.ok(
    resolve < discounts,
    "the tender must be canonical before discounts and payment-method discounts are evaluated"
  );
  assert.ok(resolve < payments, "the tender must be canonical before the payment is recorded");
});

test("a payment method that does not exist is rejected, not defaulted to cash", () => {
  assert.ok(checkout.includes("PAYMENT_METHOD_NOT_FOUND"));
  assert.ok(checkout.includes("PAYMENT_METHOD_INACTIVE"));
});

test("the checkout accepts a payment with no client-supplied amount", () => {
  /* an amount omitted from a tender must settle the server-computed remainder */
  assert.ok(checkout.includes("outstandingMinor"), "the remainder must be tracked server-side");
  assert.ok(
    /omitted/i.test(checkout),
    "the checkout must treat an omitted amount as 'settle the remainder'"
  );
});

test("the register no longer posts any client total or price to the backend", () => {
  /* ARC-02: the register logic lives in views/pos/* (POSPage.jsx is the
     orchestrator) — scan the whole POS area, not just the entry file. */
  const posDir = path.resolve(BACKEND_ROOT, "..", "frontend", "src", "views", "pos");
  const posFiles = [FRONTEND_POS, ...fs.readdirSync(posDir).filter((f) => f.endsWith(".js") || f.endsWith(".jsx")).map((f) => path.join(posDir, f))];
  const pos = posFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

  assert.ok(!pos.includes("createOrderAndInvoice("), "the register must not call the legacy endpoint");
  assert.ok(pos.includes("posApi.checkout("), "the register must call the authoritative checkout");

  /* the money fields the old endpoint accepted must be absent from the call */
  const call = pos.slice(
    pos.indexOf("posApi.checkout("),
    pos.indexOf("posApi.checkout(") + 600
  );
  for (const forbidden of ["netTotal", "taxTotal", "serviceChargeTotal", "payableTotal", "itemsTotal", "total:"]) {
    assert.equal(call.includes(forbidden), false, `checkout call must not carry ${forbidden}`);
  }
});

test("the frontend no longer exports or imports the legacy call", () => {
  const controller = fs.readFileSync(FRONTEND_CONTROLLER, "utf8");
  assert.ok(!controller.includes("createOrderAndInvoice"));
});

test("the legacy endpoint discards every money field it used to trust", () => {
  const wrapper = legacyWrapper.slice(
    legacyWrapper.indexOf("DEPRECATED"),
    legacyWrapper.indexOf("exports.createCheckout")
  );

  assert.ok(wrapper.includes("createPosCheckoutDB"), "the wrapper must delegate to the authoritative checkout");
  for (const forbidden of ["netTotal", "taxTotal", "payableTotal", "itemsTotal", "createInvoiceDB", "createOrderDB("]) {
    assert.equal(wrapper.includes(forbidden), false, `the wrapper must not use ${forbidden}`);
  }
});

test("the bridge migration backfills canonical methods from legacy payment types", () => {
  assert.ok(migration036.includes("INSERT INTO `payment_methods`"));
  assert.ok(migration036.includes("legacy_payment_type_id"));
  assert.ok(migration036.includes("uq_payment_method_legacy"));
  /* the backfill must be replayable against a database that already has methods */
  assert.ok(/pm\.`id` IS NULL/.test(migration036));
});

test("the settings screen mirrors a legacy tender into canonical table", () => {
  assert.ok(settings.includes("mirrorPaymentTypeDB"));
  assert.ok(/mirrorPaymentTypeDB\(conn, tenantId, result\.insertId/.test(settings));
  assert.ok(/legacy_payment_type_id = \?/.test(settings));
});

test("the checkout reserves the daily token inside the same transaction", () => {
  assert.ok(checkout.includes("token_sequences"));
  const tokenIndex = checkout.indexOf("token_sequences");
  const endIndex = checkout.indexOf("/* the payments */");
  assert.ok(tokenIndex !== -1 && endIndex !== -1 && tokenIndex < endIndex,
    "the token must be allocated before the payments are recorded, inside one transaction");
});
