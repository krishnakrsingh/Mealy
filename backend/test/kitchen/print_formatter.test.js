const test = require("node:test");
const assert = require("node:assert/strict");

const formatter = require("../../src/services/print_formatter.service");

const RECEIPT_PAYLOAD = {
  store: { name: "RestroPro", address: "12 MG Road", phone: "9999999999", gstin: "29ABCDE1234F1Z5" },
  order: {
    id: 42,
    token_no: 7,
    date: "2026-10-22T10:30:00.000Z",
    customer_name: "Ravi",
    table_title: "T-4",
    delivery_type: "dinein",
    customer_type: "WALKIN",
    created_by: "admin",
  },
  items: [
    {
      title: "Paneer Butter Masala",
      quantity: 1,
      price_minor: 25000,
      addons: [{ title: "Extra Cheese", price_minor: 5000 }],
      notes: "less spicy",
    },
    { title: "Veg Biryani", quantity: 2, price_minor: 18000 },
    {
      title: "Masala Chai",
      quantity: 1,
      price_minor: 3000,
      addons: [{ title: "Ginger", price_minor: 1000 }],
    },
  ],
  taxes: [{ name: "GST 5%", amount_minor: 500 }],
  subtotal_minor: 70000,
  tax_total_minor: 500,
  service_charge_minor: 2000,
  total_minor: 72500,
  currency: "INR",
};

/**
 * The exact expected line list for the receipt above (3 items, 2 addons,
 * one tax line and a service charge).
 */
const EXPECTED_LINES = [
  "RestroPro",
  "12 MG Road",
  "Ph: 9999999999  GSTIN: 29ABCDE1234F1Z5",
  "------------------------------------------",
  "Token: 7                        Table: T-4",
  "Date: 22/10/2026 10:30           By: admin",
  "Customer: Ravi                      DINEIN",
  "Type: WALKIN",
  "------------------------------------------",
  "1 x Paneer Butter Masala            250.00",
  "  + Extra Cheese                     50.00",
  "  * less spicy",
  "2 x Veg Biryani                     360.00",
  "1 x Masala Chai                      30.00",
  "  + Ginger                           10.00",
  "------------------------------------------",
  "Subtotal                            700.00",
  "Service Charge                       20.00",
  "Tax GST 5%                            5.00",
  "TOTAL                               725.00",
  "------------------------------------------",
  "Thank you - visit again!",
];

test("print_formatter: receipt produces the exact expected line list", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.deepEqual(document.lines, EXPECTED_LINES);
});

test("print_formatter: receipt is pure - two calls produce the same document", () => {
  const first = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  const second = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.deepEqual(first, second);
});

test("print_formatter: receipt does not mutate the payload", () => {
  const snapshot = JSON.stringify(RECEIPT_PAYLOAD);
  formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.equal(JSON.stringify(RECEIPT_PAYLOAD), snapshot);
});

test("print_formatter: receipt totals breakdown", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.deepEqual(document.totals, {
    subtotalMinor: 70000,
    discountMinor: 0,
    serviceChargeMinor: 2000,
    taxMinor: 500,
    totalMinor: 72500,
  });
  assert.equal(document.meta.itemCount, 4);
  assert.equal(document.meta.token, 7);
  assert.equal(document.meta.table, "T-4");
});

test("print_formatter: receipt tax lines are kept separately", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.deepEqual(document.taxes, [{ name: "GST 5%", amount_minor: 500, rate: null }]);
});

test("print_formatter: receipt blocks mirror the text lines", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.equal(document.blocks.length, EXPECTED_LINES.length);
  assert.deepEqual(document.blocks[0], { type: "text", text: "RestroPro", align: "center", bold: true });
  assert.equal(document.blocks[4].type, "row");
  assert.equal(document.blocks[4].left, "Token: 7");
  assert.equal(document.blocks[4].right, "Table: T-4");
});

test("print_formatter: amounts are formatted from minor units", () => {
  assert.equal(formatter.formatAmount(0), "0.00");
  assert.equal(formatter.formatAmount(5), "0.05");
  assert.equal(formatter.formatAmount(123456), "1,234.56");
  assert.equal(formatter.formatAmount(-2500), "-25.00");
});

test("print_formatter: 58mm paper uses a narrower layout", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 32 });
  assert.equal(document.width, 32);
  assert.ok(document.lines.every((line) => line.length <= 42));
  assert.ok(document.lines.some((line) => line.length === 32));
});

test("print_formatter: hidden sections are dropped", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, {
    width: 42,
    showStoreDetails: false,
    showCustomerDetails: false,
    showNotes: false,
  });
  assert.ok(!document.lines.includes("RestroPro"));
  assert.ok(!document.lines.includes("Customer: Ravi"));
  assert.ok(!document.lines.includes("  * less spicy"));
});

test("print_formatter: KOT document lists the dishes of the ticket", () => {
  const document = formatter.formatKot(
    {
      station: { id: 3, name: "Grill", code: "GRILL" },
      order: { id: 42, token_no: 7 },
      batch: { kot_number: "GRILL-20261022-001", priority: "rush", sent_at: "2026-10-22T10:30:00.000Z" },
      items: [
        { title: "Paneer Tikka", quantity: 2, addons: ["Extra Cheese"], notes: "well done" },
      ],
      prep_seconds_estimate: 600,
    },
    { width: 42 }
  );

  assert.equal(document.documentType, "kot");
  assert.deepEqual(document.lines, [
    "KITCHEN TICKET",
    "------------------------------------------",
    "Station: Grill" + " ".repeat(5) + "KOT: GRILL-20261022-001",
    "Token: 7" + " ".repeat(25) + "Order: 42",
    "Time: 22/10/2026 10:30",
    "Priority: RUSH",
    "------------------------------------------",
    "2 x Paneer Tikka",
    "   + Extra Cheese",
    "   * well done",
    "------------------------------------------",
    "Prep estimate: 10 min" + " ".repeat(13) + "Items: 1",
  ]);
});

test("print_formatter: templates resolve {{token}} placeholders", () => {
  const body = "Order {{order.id}} for {{store.name}} - {{order.customer_name}} ({{missing.value}})";
  const rendered = formatter.resolveTemplate(body, {
    order: { id: 42, customer_name: "Ravi" },
    store: { name: "RestroPro" },
  });
  assert.equal(rendered, "Order 42 for RestroPro - Ravi ()");
});

test("print_formatter: documentToText joins the lines", () => {
  const document = formatter.formatReceipt(RECEIPT_PAYLOAD, { width: 42 });
  assert.equal(formatter.documentToText(document), EXPECTED_LINES.join("\n"));
});
