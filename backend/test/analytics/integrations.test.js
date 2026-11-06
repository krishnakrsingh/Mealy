/**
 * The integration registry, the webhook signature and the CSV builder.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const integrations = require("../../src/services/integration.service");

test("the registry exposes every required provider", () => {
  const ids = integrations.INTEGRATION_REGISTRY.map((provider) => provider.id);
  for (const id of [
    "google-sheets",
    "csv-export",
    "tse-fiscal-register",
    "twilio-whatsapp",
    "webhook",
  ]) {
    assert.ok(ids.includes(id), `the provider "${id}" is missing`);
  }
});

test("every provider declares its name, category and config schema", () => {
  for (const provider of integrations.INTEGRATION_REGISTRY) {
    assert.ok(provider.name, `"${provider.id}" has no name`);
    assert.ok(provider.category, `"${provider.id}" has no category`);
    assert.equal(typeof provider.configSchema, "object");
    assert.equal(typeof provider.implemented, "boolean");
  }
});

test("the TSE provider is explicitly marked as not implemented", () => {
  const tse = integrations.REGISTRY_BY_ID.get("tse-fiscal-register");
  assert.equal(tse.implemented, false);
  assert.ok(/NOT IMPLEMENTED/i.test(tse.note));
});

test("the webhook signature is a HMAC of the timestamp and the body", () => {
  const secret = "shhh";
  const body = '{"event":"order.paid"}';
  const timestamp = 1700000000;

  const signature = integrations.signWebhookPayload(secret, body, timestamp);
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");

  assert.equal(signature, expected);
  assert.equal(signature.length, 64);
});

test("a different body produces a different signature", () => {
  const a = integrations.signWebhookPayload("secret", "body-a", 1700000000);
  const b = integrations.signWebhookPayload("secret", "body-b", 1700000000);
  assert.notEqual(a, b);
});

test("without a secret no signature is produced", () => {
  assert.equal(integrations.signWebhookPayload("", "body", 1700000000), "");
  assert.equal(integrations.signWebhookPayload(null, "body", 1700000000), "");
});

test("a report table is exported to CSV", () => {
  const csv = integrations.tableToCsv({
    title: "Items",
    columns: [
      { key: "item", label: "Item" },
      { key: "quantity", label: "Qty" },
    ],
    rows: [
      { item: "Paneer Tikka", quantity: 3 },
      { item: "Dal Makhani", quantity: 5 },
    ],
  });

  const lines = csv.split("\n");
  assert.equal(lines[0], "Item,Qty");
  assert.equal(lines[1], "Paneer Tikka,3");
  assert.equal(lines[2], "Dal Makhani,5");
});

test("the CSV export escapes the delimiter and the quotes", () => {
  const csv = integrations.tableToCsv({
    columns: [{ key: "item", label: "Item" }],
    rows: [{ item: 'A, "special"' }],
  });

  assert.ok(csv.includes('"A, ""special"""'));
});

test("the header row can be switched off", () => {
  const csv = integrations.tableToCsv(
    { columns: [{ key: "item", label: "Item" }], rows: [{ item: "X" }] },
    { includeHeader: false }
  );

  assert.equal(csv, "X");
});

test("a custom delimiter is honoured", () => {
  const csv = integrations.tableToCsv(
    { columns: [{ key: "a", label: "A" }, { key: "b", label: "B" }], rows: [{ a: 1, b: 2 }] },
    { delimiter: ";" }
  );

  assert.ok(csv.includes("A;B"));
});
