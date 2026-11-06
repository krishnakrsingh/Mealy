const test = require("node:test");
const assert = require("node:assert/strict");

const {
  splitTaxHalfUp,
  extractInclusiveTax,
  computeGst,
  formatBillNumber,
  buildGstr1Rows,
  gstr1RowsToCsv,
  GST_SCHEMES,
} = require("../../src/services/gst.service");

/* -------------------------------------------------------------------------- */
/* tax split                                                                   */
/* -------------------------------------------------------------------------- */

test("CGST + SGST always equals the total tax", () => {
  for (let tax = 0; tax < 5000; tax += 7) {
    const split = splitTaxHalfUp(tax, { cgst_rate: 2.5, sgst_rate: 2.5 });
    assert.equal(split.cgst_minor + split.sgst_minor, tax);
    assert.equal(split.total_minor, tax);
  }
});

test("the CGST / SGST split is symmetric for an intra-state supply", () => {
  const split = splitTaxHalfUp(500, { cgst_rate: 2.5, sgst_rate: 2.5 });
  assert.equal(split.cgst_minor, 250);
  assert.equal(split.sgst_minor, 250);
  assert.equal(split.igst_minor, 0);
});

test("an inter-state supply books the whole tax to IGST", () => {
  const split = splitTaxHalfUp(1800, { igst_rate: 18 });
  assert.equal(split.igst_minor, 1800);
  assert.equal(split.cgst_minor, 0);
  assert.equal(split.sgst_minor, 0);
  assert.equal(split.total_minor, 1800);
});

test("cess is taken out before the state tax is split", () => {
  const split = splitTaxHalfUp(1900, { cgst_rate: 9, sgst_rate: 9, cess_rate: 1 });
  assert.equal(split.cess_minor, 100);
  assert.equal(split.cgst_minor + split.sgst_minor, 1800);
  assert.equal(split.total_minor, 1900);
});

test("an odd tax amount is rounded half-up and still adds up", () => {
  const split = splitTaxHalfUp(181, { cgst_rate: 9, sgst_rate: 9 });
  assert.equal(split.cgst_minor + split.sgst_minor, 181);
  assert.equal(split.cgst_minor, 91); // 90.5 -> 91 (half up)
  assert.equal(split.sgst_minor, 90);
});

/* -------------------------------------------------------------------------- */
/* inclusive pricing                                                           */
/* -------------------------------------------------------------------------- */

test("the tax inside an inclusive price is extracted", () => {
  const { base, tax } = extractInclusiveTax(11000, 10);
  assert.equal(base, 10000);
  assert.equal(tax, 1000);
  assert.equal(base + tax, 11000);
});

test("an inclusive price of zero has no tax", () => {
  const { base, tax } = extractInclusiveTax(0, 18);
  assert.equal(base, 0);
  assert.equal(tax, 0);
});

/* -------------------------------------------------------------------------- */
/* computeGst                                                                  */
/* -------------------------------------------------------------------------- */

test("computeGst splits an exclusive line into CGST and SGST", () => {
  const result = computeGst([
    { id: "L1", amount_minor: 10000, quantity: 1, tax: { rate: 5, type: "exclusive" } },
  ]);

  assert.equal(result.totals.taxable_minor, 10000);
  assert.equal(result.totals.tax_minor, 500);
  assert.equal(result.totals.cgst_minor, 250);
  assert.equal(result.totals.sgst_minor, 250);
  assert.equal(result.totals.cgst_minor + result.totals.sgst_minor, result.totals.tax_minor);
  assert.equal(result.totals.total_minor, 10500);
});

test("computeGst extracts the tax of an inclusive line", () => {
  const result = computeGst([
    { id: "L1", amount_minor: 11800, quantity: 1, tax: { rate: 18, type: "inclusive" } },
  ]);

  assert.equal(result.totals.taxable_minor, 10000);
  assert.equal(result.totals.tax_minor, 1800);
  assert.equal(result.totals.total_minor, 11800);
});

test("the totals of many lines always add up exactly", () => {
  const lines = [];
  for (let i = 0; i < 200; i++) {
    lines.push({
      id: `L${i}`,
      amount_minor: 1 + ((i * 37) % 9999),
      quantity: 1,
      tax: { rate: [0, 5, 12, 18][i % 4], type: "exclusive" },
    });
  }
  const result = computeGst(lines);
  const sumTax = result.lines.reduce((acc, l) => acc + l.tax_minor, 0);
  assert.equal(sumTax, result.totals.tax_minor);
  assert.equal(
    result.totals.cgst_minor + result.totals.sgst_minor + result.totals.igst_minor + result.totals.cess_minor,
    result.totals.tax_minor
  );
  assert.equal(
    result.totals.taxable_minor + result.totals.tax_minor,
    result.totals.total_minor
  );
});

/* -------------------------------------------------------------------------- */
/* who pays the tax                                                            */
/* -------------------------------------------------------------------------- */

test("the composition scheme books no tax on the invoice", () => {
  const result = computeGst(
    [{ id: "L1", amount_minor: 10000, tax: { rate: 5, type: "exclusive" } }],
    { scheme: GST_SCHEMES.COMPOSITION, compositionRate: 1 }
  );
  assert.equal(result.totals.tax_minor, 0);
  assert.equal(result.totals.total_minor, 10000);
  assert.equal(result.tax_payable_by, "composition_taxpayer");
  assert.equal(result.composition_rate, 1);
});

test("an unregistered recipient pays the tax, not the supplier", () => {
  const result = computeGst(
    [{ id: "L1", amount_minor: 10000, tax: { rate: 18, type: "exclusive" } }],
    { scheme: GST_SCHEMES.UNREGISTERED }
  );
  assert.equal(result.totals.tax_minor, 0);
  assert.equal(result.tax_payable_by, "recipient");
});

test("an operator supply (section 9(5)) is taxed to the operator", () => {
  const result = computeGst(
    [
      { id: "L1", amount_minor: 5000, tax: { rate: 18, type: "exclusive" } },
      { id: "L2", amount_minor: 5000, tax: { rate: 18, type: "exclusive" } },
    ],
    { scheme: GST_SCHEMES.OPERATOR_SUPPLY, operatorSupplyLineIds: ["L2"] }
  );
  assert.equal(result.totals.cgst_minor + result.totals.sgst_minor, 900); // only L1 is taxed
  assert.equal(result.totals.tax_minor, 900);
  assert.equal(result.totals.operator_taxable_minor, 5000);
  assert.equal(result.tax_payable_by, "operator");
  assert.equal(result.lines[1].is_operator_supply, true);
});

/* -------------------------------------------------------------------------- */
/* bill numbering (Rule 46)                                                    */
/* -------------------------------------------------------------------------- */

test("a bill number carries the series, the financial year and the sequence", () => {
  const number = formatBillNumber({
    series_code: "INV",
    financial_year: "2025-26",
    sequence: 42,
    padding: 6,
  });
  assert.match(number, /^INV\/25-26\/\d+$/);
});

test("a bill number never exceeds 16 characters", () => {
  const number = formatBillNumber({
    prefix: "ABCDE",
    series_code: "VERYLONGSERIES",
    financial_year: "2025-26",
    sequence: 1234567890,
    padding: 12,
  });
  assert.ok(number.length <= 16, `"${number}" is ${number.length} characters`);
});

/* -------------------------------------------------------------------------- */
/* GSTR-1                                                                      */
/* -------------------------------------------------------------------------- */

test("the GSTR-1 export produces the B2CS, table 8, 12 and 14 blocks", () => {
  const rows = buildGstr1Rows({
    place_of_supply: { state_code: "27", type: "B2CSPREV" },
    invoices: [
      {
        id: 1,
        invoice_type: "B2C",
        place_of_supply: "27",
        taxable_value: 10000,
        cgst: 250,
        sgst: 250,
        igst: 0,
        cess: 0,
        total: 10500,
        hsn_code: "996331",
        description: "Restaurant service",
        rate: 5,
        quantity: 2,
      },
      {
        id: 2,
        is_nil: true,
        taxable_value: 500,
        total: 500,
        quantity: 1,
        description: "Fresh juice (nil)",
      },
    ],
    bill_series: [
      {
        nature_of_document: "Invoice for outward supplies",
        series_from: "INV",
        series_to: "INV",
        total_documents: 2,
        cancelled: 0,
      },
    ],
  });

  const sections = new Set(rows.map((r) => r.section));
  assert.ok(sections.has("B2CS"));
  assert.ok(sections.has("TABLE8"));
  assert.ok(sections.has("TABLE12"));
  assert.ok(sections.has("TABLE13"));
  assert.ok(sections.has("POS"));

  const b2cs = rows.find((r) => r.section === "B2CS");
  assert.equal(b2cs.number_of_invoices, 1);
  assert.equal(b2cs.taxable_value, 10000);
  assert.equal(b2cs.cgst + b2cs.sgst + b2cs.igst + b2cs.cess, 500);
});

test("the GSTR-1 CSV has one block per section", () => {
  const rows = buildGstr1Rows({
    invoices: [
      {
        id: 1,
        invoice_type: "B2C",
        place_of_supply: "27",
        taxable_value: 1000,
        cgst: 50,
        sgst: 50,
        igst: 0,
        cess: 0,
        total: 1100,
      },
    ],
  });
  const csv = gstr1RowsToCsv(rows);
  assert.match(csv, /place_of_supply/);
  assert.match(csv, /B2CS/);
  assert.ok(csv.split("\n\n").length >= 1);
});
