/**
 * Notification template rendering — pure logic, no database.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_TEMPLATES,
  DEFAULT_EVENT_KEYS,
  CHANNELS,
  renderTemplate,
  renderDefault,
} = require("../../src/services/notification_template.service");

test("the built-in template set covers every required event", () => {
  const required = [
    "order.paid",
    "order.ready",
    "low_stock",
    "reservation.reminder",
    "refund.requested",
    "shift.open",
    "shift.close",
    "gift_card.expiring",
    "new_review",
    "payment.failed",
  ];

  for (const eventKey of required) {
    assert.ok(DEFAULT_TEMPLATES[eventKey], `missing default template for "${eventKey}"`);
  }
});

test("the default template set and the event key list agree", () => {
  assert.deepEqual([...DEFAULT_EVENT_KEYS].sort(), Object.keys(DEFAULT_TEMPLATES).sort());
});

test("a placeholder is replaced by its value", () => {
  assert.equal(renderTemplate("Hello {{name}}!", { name: "Ada" }), "Hello Ada!");
});

test("a placeholder tolerates surrounding whitespace", () => {
  assert.equal(renderTemplate("Hello {{ name }}!", { name: "Ada" }), "Hello Ada!");
});

test("an unknown placeholder is left untouched", () => {
  assert.equal(renderTemplate("Hello {{name}} {{unknown}}", { name: "Ada" }), "Hello Ada {{unknown}}");
});

test("a null variable is left untouched", () => {
  assert.equal(renderTemplate("Hello {{name}}", { name: null }), "Hello {{name}}");
});

test("a template without variables is returned unchanged", () => {
  assert.equal(renderTemplate("Plain text", {}), "Plain text");
});

test("an empty template renders to an empty string", () => {
  assert.equal(renderTemplate("", {}), "");
  assert.equal(renderTemplate(null, {}), "");
  assert.equal(renderTemplate(undefined, {}), "");
});

test("the default template renders its title, subject and body", () => {
  const rendered = renderDefault("order.paid", {
    order_no: "42",
    amount: "₹500",
    method: "Cash",
    invoice_no: "INV-42",
  });

  assert.equal(rendered.title, "Order #42 paid");
  assert.equal(rendered.subject, "Payment received for order #42");
  assert.ok(rendered.body.includes("Order #42"));
  assert.ok(rendered.body.includes("₹500"));
  assert.equal(rendered.severity, "success");
  assert.equal(rendered.source, "default");
});

test("an unknown event key falls back to the supplied title and body", () => {
  const rendered = renderDefault("does.not.exist", { title: "Fallback", body: "Body" });
  assert.equal(rendered.title, "Fallback");
  assert.equal(rendered.body, "Body");
  assert.equal(rendered.severity, "info");
});

test("every default template declares the variables it consumes", () => {
  for (const [eventKey, definition] of Object.entries(DEFAULT_TEMPLATES)) {
    assert.ok(Array.isArray(definition.variables), `"${eventKey}" has no variable list`);
    assert.ok(definition.title, `"${eventKey}" has no title`);
    assert.ok(definition.body, `"${eventKey}" has no body`);
    assert.ok(definition.subject, `"${eventKey}" has no subject`);
  }
});

test("the channel list is the one the notification engine understands", () => {
  assert.deepEqual([...CHANNELS].sort(), ["email", "in_app", "push", "sms", "whatsapp"]);
});
