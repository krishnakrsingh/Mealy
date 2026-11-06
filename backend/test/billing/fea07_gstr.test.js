/**
 * FEA-07 — GSTR-1 B2B section, schema validation, GSTR-3B arithmetic.
 * Pure helpers, no database.
 */
const test = require("node:test");
const assert = require("node:assert/strict");

const gst = require("../../src/services/gst.service");

const B2B_INV = {
  id: 10,
  invoice_type: "B2B",
  customer_gstin: "29FGHIJ5678K1Z6",
  number: "INV/25-26/000010",
  invoice_number: "INV/25-26/000010",
  date: "2026-04-10",
  invoice_date: "2026-04-10",
  place_of_supply: "29",
  taxable_value: 10000,
  cgst: 0,
  sgst: 0,
  igst: 1800,
  cess: 0,
  total: 11800,
  hsn_code: "100101",
  rate: 18,
  quantity: 1,
};

const B2C_INV = {
  id: 11,
  invoice_type: "B2C",
  customer_gstin: null,
  place_of_supply: "27",
  taxable_value: 1000,
  cgst: 25,
  sgst: 25,
  igst: 0,
  cess: 0,
  total: 1050,
  hsn_code: "996331",
  rate: 5,
  quantity: 2,
};

test("GSTR-1 emits a B2B row and keeps it out of B2CS", () => {
  const rows = gst.buildGstr1Rows({
    place_of_supply: { state_code: "27" },
    invoices: [B2B_INV, B2C_INV],
  });
  const b2b = rows.filter((r) => r.section === "B2B");
  const b2cs = rows.filter((r) => r.section === "B2CS");
  assert.equal(b2b.length, 1);
  assert.equal(b2b[0].gstin, "29FGHIJ5678K1Z6");
  assert.equal(b2b[0].invoice_number, "INV/25-26/000010");
  assert.equal(b2b[0].igst, 1800);
  // the B2C invoice is the only B2CS row
  assert.equal(b2cs.length, 1);
  assert.equal(b2cs[0].number_of_invoices, 1);
  assert.equal(b2cs[0].taxable_value, 1000);
  assert.ok(gst.GSTR1_SECTIONS.includes("B2B"));
});

test("GSTR-1 CSV includes the B2B section", () => {
  const rows = gst.buildGstr1Rows({ invoices: [B2B_INV, B2C_INV] });
  const csv = gst.gstr1RowsToCsv(rows);
  assert.match(csv, /gstin,invoice_number/);
  assert.match(csv, /29FGHIJ5678K1Z6/);
});

test("validator accepts a well-formed export", () => {
  const rows = gst.buildGstr1Rows({ invoices: [B2B_INV, B2C_INV], bill_series: [] });
  const result = gst.validateGstr1Rows(rows);
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.deepEqual(result.errors, []);
});

test("validator rejects bad shapes", () => {
  const bad = [
    { section: "NOPE", taxable_value: 0 },
    { section: "B2B", gstin: "bad", invoice_number: "", invoice_date: null, taxable_value: 100, cgst: 0, sgst: 0, igst: 18, cess: 0, total: 118 },
    { section: "B2B", gstin: "29FGHIJ5678K1Z6", invoice_number: "INV", invoice_date: "2026-04-10", taxable_value: 100, cgst: 0, sgst: 0, igst: 18, cess: 0, total: 999 },
    { section: "TABLE12", hsn_code: "123", taxable_value: -5, cgst: 0, sgst: 0, igst: 0, cess: 0, total: -5 },
  ];
  const result = gst.validateGstr1Rows(bad);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 5, JSON.stringify(result.errors));
});

test("GSTR-3B nets ITC against outward liability", () => {
  // outward 10000 taxable, 9+9 CGST/SGST; inward ITC 500+500 => payable 0+0
  const summary = gst.computeGstr3bSummary({
    outward: [{ taxable_minor: 10000, cgst_minor: 500, sgst_minor: 500, igst_minor: 0, cess_minor: 0 }],
    inward: [{ taxable_minor: 5000, cgst_minor: 500, sgst_minor: 500, igst_minor: 0, cess_minor: 0 }],
  });
  assert.equal(summary.totals.outward_taxable_minor, 10000);
  assert.equal(summary.totals.itc_minor, 1000);
  assert.equal(summary.totals.net_payable_minor, 0);
});

test("GSTR-3B IGST excess offsets CGST/SGST", () => {
  const summary = gst.computeGstr3bSummary({
    outward: [{ taxable_minor: 10000, cgst_minor: 900, sgst_minor: 900, igst_minor: 0, cess_minor: 0 }],
    inward: [{ taxable_minor: 5000, cgst_minor: 0, sgst_minor: 0, igst_minor: 1000, cess_minor: 0 }],
  });
  // 1000 IGST ITC -> ceil half to cgst (500), rest to sgst (500): net 400+400
  assert.equal(summary["5.1"].net_payable.cgst_minor, 400);
  assert.equal(summary["5.1"].net_payable.sgst_minor, 400);
  assert.equal(summary.totals.net_payable_minor, 800);
});

test("GSTR-3B floors at zero (no negative payable)", () => {
  const summary = gst.computeGstr3bSummary({
    outward: [{ taxable_minor: 1000, cgst_minor: 50, sgst_minor: 50, igst_minor: 0, cess_minor: 0 }],
    inward: [{ taxable_minor: 5000, cgst_minor: 500, sgst_minor: 500, igst_minor: 0, cess_minor: 0 }],
  });
  assert.equal(summary.totals.net_payable_minor, 0);
  assert.deepEqual(summary["5.1"].net_payable.cgst_minor, 0);
});
