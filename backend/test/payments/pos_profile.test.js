/**
 * The POS profiles (9.11) — the per terminal payment method allow-list.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const service = require("../../src/services/pos_profile.service");
const { createDbStub, installStub, uninstallStub } = require("./_stub");

const METHODS = [
  {
    id: 1,
    title: "Cash",
    code: "cash",
    method_type: "cash",
    gateway: null,
    gateway_mode: "sandbox",
    icon: null,
    is_active: 1,
    is_refundable: 1,
    allow_partial: 1,
    sort_order: 10,
  },
  {
    id: 2,
    title: "UPI",
    code: "upi",
    method_type: "upi",
    gateway: "razorpay",
    gateway_mode: "sandbox",
    icon: null,
    is_active: 1,
    is_refundable: 1,
    allow_partial: 1,
    sort_order: 20,
  },
  {
    id: 3,
    title: "Card",
    code: "card",
    method_type: "card",
    gateway: "stripe",
    gateway_mode: "sandbox",
    icon: null,
    is_active: 0,
    is_refundable: 1,
    allow_partial: 1,
    sort_order: 30,
  },
];

test("the allowed ids are parsed from every storage shape", () => {
  assert.deepEqual(service.parseAllowedIds("[1,2,3]"), [1, 2, 3]);
  assert.deepEqual(service.parseAllowedIds([1, 2]), [1, 2]);
  assert.deepEqual(service.parseAllowedIds("1,2"), [1, 2]);
  assert.deepEqual(service.parseAllowedIds(null), []);
  assert.deepEqual(service.parseAllowedIds(""), []);
  assert.deepEqual(service.parseAllowedIds("[]"), []);
  assert.deepEqual(service.parseAllowedIds(['{"a":1}']), []);
  assert.deepEqual(service.parseAllowedIds([0, -1, 2.5, 7]), [7]);
});

test("a profile without a list allows every active method", () => {
  const allowed = service.resolveAllowedMethods({ allowed_payment_method_ids: "[]" }, METHODS);
  assert.deepEqual(allowed.map((m) => m.id), [1, 2]);
});

test("a profile only allows the methods it lists", () => {
  const allowed = service.resolveAllowedMethods(
    { allowed_payment_method_ids: "[2]" },
    METHODS
  );
  assert.deepEqual(allowed.map((m) => m.id), [2]);
  assert.equal(allowed[0].gateway, "razorpay");
});

test("an inactive method is never allowed", () => {
  const allowed = service.resolveAllowedMethods(
    { allowed_payment_method_ids: "[1,2,3]" },
    METHODS
  );
  assert.deepEqual(allowed.map((m) => m.id), [1, 2]);
});

test("a profile that forbids refunds makes every method non refundable", () => {
  const allowed = service.resolveAllowedMethods(
    { allowed_payment_method_ids: "[1,2]", allow_refunds: 0 },
    METHODS
  );
  assert.ok(allowed.every((m) => m.is_refundable === false));
});

test("a method that is not refundable stays non refundable", () => {
  const methods = METHODS.map((m) => (m.id === 2 ? { ...m, is_refundable: 0 } : m));
  const allowed = service.resolveAllowedMethods({ allow_refunds: 1 }, methods);
  const upi = allowed.find((m) => m.id === 2);
  assert.equal(upi.is_refundable, false);
});

test("the effective allow-list is resolved from the database", async () => {
  const stub = createDbStub({
    rules: [
      {
        match: "FROM pos_profiles",
        rows: [
          {
            id: 5,
            tenant_id: 7,
            name: "Front counter",
            outlet_id: 2,
            allowed_payment_method_ids: "[1,2]",
            allow_refunds: 1,
            print_format: "standard",
            allow_negative_stock: 0,
            is_default: 1,
            is_active: 1,
          },
        ],
      },
      { match: "FROM payment_methods", rows: METHODS },
    ],
  });
  installStub(stub);

  try {
    const result = await service.getAllowedPaymentMethods(5, 7);

    assert.equal(result.profile.name, "Front counter");
    assert.deepEqual(result.allowed_payment_methods.map((m) => m.id), [1, 2]);
    assert.equal(result.allow_refunds, true);
    assert.equal(result.print_format, "standard");
    assert.equal(result.allow_negative_stock, false);

    /* the profile query must be scoped to the tenant */
    const profileCall = stub.callsMatching("FROM pos_profiles")[0];
    assert.match(profileCall.sql, /tenant_id\s*=/);
    assert.ok(profileCall.params.includes(7));
  } finally {
    uninstallStub();
  }
});

test("without a profile the tenant default is used", async () => {
  const stub = createDbStub({
    rules: [
      { match: "FROM pos_profiles", rows: [] },
      { match: "FROM payment_methods", rows: METHODS },
    ],
  });
  installStub(stub);

  try {
    const result = await service.getAllowedPaymentMethods(null, 7);
    assert.equal(result.profile, null);
    assert.deepEqual(result.allowed_payment_methods.map((m) => m.id), [1, 2]);
    assert.equal(result.allow_refunds, true);
  } finally {
    uninstallStub();
  }
});

test("the print formats are a closed list", () => {
  assert.ok(service.PRINT_FORMATS.includes("standard"));
  assert.ok(service.PRINT_FORMATS.includes("kiosk"));
  assert.equal(service.PRINT_FORMATS.includes("pdf"), false);
});
