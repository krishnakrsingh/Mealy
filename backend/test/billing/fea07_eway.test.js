/**
 * FEA-07 — e-way bill document generation, validity, validation, mock adapter.
 * No database, no live portal calls.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const eway = require("../../src/services/eway.service");

const DOC_PAYLOAD = {
  invoice: {
    bill_number: "INV/25-26/000001",
    business_date: "2026-04-15",
    gstin: "27ABCDE1234F1Z5",
    customer_gstin: "29FGHIJ5678K1Z6",
    customer_name: "Buyer",
  },
  supplier: { gstin: "27ABCDE1234F1Z5", name: "Supplier" },
  recipient: { gstin: "29FGHIJ5678K1Z6", name: "Buyer" },
  items: [
    { hsn_code: "100101", quantity: 2, taxable_minor: 10000, cgst_minor: 900, sgst_minor: 900, igst_minor: 0, cess_minor: 0, total_minor: 11800 },
  ],
  transporter: { name: "RoadCo", gstin: "27ABCDE1234F1Z5" },
  vehicle: { vehicle_number: "MH12AB1234" },
  distance_km: 150,
  transport_mode: "road",
  startDate: "2026-04-15T10:00:00.000Z",
};

test("validity is 1 day per 100 km, minimum 1 day", () => {
  assert.equal(eway.computeEwayValidity({ distanceKm: 0, startDate: "2026-04-15" }).validityDays, 1);
  assert.equal(eway.computeEwayValidity({ distanceKm: 100, startDate: "2026-04-15" }).validityDays, 1);
  assert.equal(eway.computeEwayValidity({ distanceKm: 101, startDate: "2026-04-15" }).validityDays, 2);
  assert.equal(eway.computeEwayValidity({ distanceKm: 150, startDate: "2026-04-15" }).validityDays, 2);
  const v = eway.computeEwayValidity({ distanceKm: 150, startDate: "2026-04-15T10:00:00.000Z" });
  assert.ok(new Date(v.validUpto) > new Date("2026-04-15T10:00:00.000Z"));
});

test("document generation carries supplier/recipient/items and validity", () => {
  const doc = eway.generateEwayBillDocument(DOC_PAYLOAD);
  assert.equal(doc.supplier_gstin, "27ABCDE1234F1Z5");
  assert.equal(doc.recipient_gstin, "29FGHIJ5678K1Z6");
  assert.equal(doc.document_number, "INV/25-26/000001");
  assert.equal(doc.items.length, 1);
  assert.equal(doc.taxable_minor, 10000);
  assert.equal(doc.validity_days, 2);
  const validation = eway.validateEwayBillDoc(doc);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
});

test("validator rejects a document with bad GSTIN / missing items", () => {
  const doc = eway.generateEwayBillDocument({ ...DOC_PAYLOAD, distance_km: 10 });
  const bad = { ...doc, supplier_gstin: "nope", items: [] };
  const result = eway.validateEwayBillDoc(bad);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.field === "supplier_gstin"));
  assert.ok(result.errors.some((e) => e.field === "items"));
});

test("mock adapter issues a deterministic portal number and refuses invalid docs", async () => {
  const adapter = eway.createMockEwayAdapter();
  const doc = eway.generateEwayBillDocument(DOC_PAYLOAD);
  const result = await adapter.createEwayBill(doc);
  assert.match(result.eway_bill_number, /^EWB\d{12}$/);
  const doc2 = eway.generateEwayBillDocument(DOC_PAYLOAD);
  const again = await adapter.createEwayBill(doc2);
  assert.equal(result.eway_bill_number, again.eway_bill_number);

  await assert.rejects(() => adapter.createEwayBill({ ...doc, items: [] }), (err) => err.code === "EWB_INVALID_DOCUMENT");
});

test("live adapter is BLOCKED without credentials", () => {
  for (const key of ["EWB_PORTAL_BASE_URL", "EWB_PORTAL_USERNAME", "EWB_PORTAL_PASSWORD"]) {
    delete process.env[key];
  }
  assert.throws(() => eway.createLiveEwayAdapter(), (err) => err.code === "EWB_PORTAL_NOT_CONFIGURED");
  assert.throws(() => eway.createEwayAdapter({ provider: "live" }), (err) => err.code === "EWB_PORTAL_NOT_CONFIGURED");
});
