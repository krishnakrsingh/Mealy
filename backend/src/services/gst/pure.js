/**
 * Pure GST math / formatting helpers (no DB access).
 * Extracted from ../gst.service.js (facade) — see note there.
 * MONEY RULE: integer minor units everywhere.
 */
const { percentOf } = require("../../utils/money");
const crypto = require("node:crypto");

/* -------------------------------------------------------------------------- */
/* Pure: GSTIN / HSN / IRN (e-invoicing)                                      */
/* -------------------------------------------------------------------------- */

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/i;
const HSN_RE = /^(?:[0-9]{6}|[0-9]{8})$/;
const SAC_RE = /^[0-9]{6}$/;

/**
 * 15-char GSTIN (GSTIN format): 2-digit state code + PAN (5 letters, 4 digits,
 * 1 letter) + entity code + 'Z' + checksum. Case-insensitive on input.
 */
function isValidGstin(value) {
  return Boolean(value) && GSTIN_RE.test(String(value).trim().toUpperCase());
}

function isValidHsn(value) {
  return Boolean(value) && HSN_RE.test(String(value).trim());
}

function isValidSac(value) {
  return Boolean(value) && SAC_RE.test(String(value).trim());
}

/** A B2B invoice is one with a valid recipient (customer) GSTIN. */
function isB2bInvoice({ customer_gstin = null, invoice_type = null } = {}) {
  return isValidGstin(customer_gstin) || String(invoice_type || "").toUpperCase() === "B2B";
}

/** Normalise a date-ish value to DD-MM-YYYY (the IRN payload format). */
function toIrnDate(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value || "").trim();
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}-${mm}-${d.getFullYear()}`;
}

/** Normalise an invoice value to a 2-decimal major string (e.g. "1180.00"). */
function toIrnValue(valueMinor, valueMajor) {
  if (valueMajor !== undefined && valueMajor !== null) return Number(valueMajor).toFixed(2);
  return (Math.round(Number(valueMinor) || 0) / 100).toFixed(2);
}

/**
 * Totally deterministic local IRN (documented algorithm, see FEA-07):
 *   SHA-256 hex (64 chars) over
 *     `${invoice_number}|${DD-MM-YYYY}|${supplier_gstin}|${recipient_gstin}|${value2dp}`
 * with every field trimmed/upper-cased where textual. This is locally
 * deterministic and testable; filing a real IRN with the e-invoice portal
 * (and obtaining a portal-issued IRN) requires portal credentials and is NOT
 * done here (see BLOCKED / eway.service for the portal-adapter pattern).
 *
 * @param {object} p { invoice_number, invoice_date, supplier_gstin,
 *                     recipient_gstin, invoice_value_minor, invoice_value }
 */
function generateIrn(p = {}) {
  const payload = [
    String(p.invoice_number ?? "").trim(),
    toIrnDate(p.invoice_date ?? p.invoiceDate ?? ""),
    String(p.supplier_gstin ?? p.supplierGstin ?? "").trim().toUpperCase(),
    String(p.recipient_gstin ?? p.recipientGstin ?? p.customer_gstin ?? "").trim().toUpperCase(),
    toIrnValue(p.invoice_value_minor ?? p.invoiceValueMinor, p.invoice_value ?? p.invoiceValue),
  ].join("|");
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

function isValidIrn(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value.trim());
}

/**
 * HSN/SAC checks over invoice lines (pure). `hsnRates` maps hsn_code ->
 * expected gst_rate (number, percent). Violations are collected, never thrown.
 *
 * @returns {Array<{line_id, hsn_code, field, code, message}>}
 */
function validateHsnLines(lines = [], hsnRates = {}) {
  const violations = [];
  const rates = hsnRates || {};
  for (const line of lines || []) {
    const id = line?.id ?? null;
    const hsn = line?.hsn_code ?? null;
    const sac = line?.sac_code ?? null;
    const hasHsn = hsn !== null && hsn !== undefined && String(hsn).trim() !== "";
    const hasSac = sac !== null && sac !== undefined && String(sac).trim() !== "";
    if (!hasHsn && !hasSac) {
      violations.push({ line_id: id, hsn_code: null, field: "hsn_code", code: "HSN_MISSING", message: "Line has no HSN or SAC code" });
    }
    if (hasHsn && !isValidHsn(hsn)) {
      violations.push({ line_id: id, hsn_code: String(hsn), field: "hsn_code", code: "HSN_INVALID_FORMAT", message: "HSN must be 6 or 8 digits" });
    }
    if (hasSac && !isValidSac(sac)) {
      violations.push({ line_id: id, hsn_code: null, field: "sac_code", code: "SAC_INVALID_FORMAT", message: "SAC must be 6 digits" });
    }
    if (hasHsn && isValidHsn(hsn)) {
      const expected = rates[String(hsn).trim()] ?? rates[hsn];
      const actual = line?.rate ?? line?.tax_rate ?? null;
      if (expected !== undefined && expected !== null && actual !== undefined && actual !== null) {
        if (Math.abs(Number(expected) - Number(actual)) > 0.001) {
          violations.push({
            line_id: id,
            hsn_code: String(hsn).trim(),
            field: "rate",
            code: "HSN_RATE_MISMATCH",
            message: `Rate ${actual} does not match hsn master rate ${expected} for HSN ${hsn}`,
          });
        }
      }
    }
  }
  return violations;
}

/* -------------------------------------------------------------------------- */
/* Pure: tax maths                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Split a tax total into CGST / SGST / IGST / cess with half-up rounding such
 * that the four components always sum back to the tax total exactly.
 *
 * The components are proportional to the GST rates: the IGST and the cess are
 * taken out first, the remaining state tax is split between CGST and SGST.
 *
 * @param {number} taxTotalMinor total tax in minor units
 * @param {object} rates { cgst_rate, sgst_rate, igst_rate, cess_rate } in percent
 * @returns {{cgst_minor:number, sgst_minor:number, igst_minor:number, cess_minor:number, total_minor:number}}
 */
function splitTaxHalfUp(taxTotalMinor, rates = {}) {
  const total = Math.max(0, Math.round(Number(taxTotalMinor) || 0));
  const igstRate = Number(rates.igst_rate) || 0;
  const cgstRate = Number(rates.cgst_rate) || 0;
  const sgstRate = Number(rates.sgst_rate) || 0;
  const cessRate = Number(rates.cess_rate) || 0;

  const rateSum = igstRate + cgstRate + sgstRate + cessRate;
  if (rateSum <= 0) {
    return { cgst_minor: 0, sgst_minor: 0, igst_minor: 0, cess_minor: 0, total_minor: total };
  }

  const igst = Math.round((total * igstRate) / rateSum);
  const cess = Math.round((total * cessRate) / rateSum);
  const stateTax = total - igst - cess;

  let cgst = 0;
  let sgst = stateTax;
  const stateRateSum = cgstRate + sgstRate;
  if (stateRateSum > 0) {
    cgst = Math.round((stateTax * cgstRate) / stateRateSum);
    sgst = stateTax - cgst;
  }

  return {
    cgst_minor: cgst,
    sgst_minor: sgst,
    igst_minor: igst,
    cess_minor: cess,
    total_minor: cgst + sgst + igst + cess,
  };
}

/**
 * Extract the tax already contained in a tax-inclusive amount.
 * @param {number} amountMinor gross (tax inclusive) amount
 * @param {number} ratePercent
 * @returns {{base:number, tax:number}}
 */
function extractInclusiveTax(amountMinor, ratePercent) {
  const amount = Math.round(Number(amountMinor) || 0);
  const rate = Number(ratePercent) || 0;
  if (amount <= 0 || rate <= 0) return { base: Math.max(0, amount), tax: 0 };
  const base = Math.round((amount * 100) / (100 + rate));
  return { base, tax: amount - base };
}

/**
 * Normalise the rate descriptor used everywhere in this module.
 * @param {object} source { rate, type, cgst_rate, sgst_rate, igst_rate, cess_rate }
 * @param {boolean} interState
 */
function resolveRates(source = {}, interState = false) {
  const rate = Number(source.rate) || 0;
  const hasStateSplit =
    source.cgst_rate !== null &&
    source.cgst_rate !== undefined &&
    source.sgst_rate !== null &&
    source.sgst_rate !== undefined;

  if (hasStateSplit) {
    const cgstRate = Number(source.cgst_rate) || 0;
    const sgstRate = Number(source.sgst_rate) || 0;
    const igstRate = Number(source.igst_rate) || 0;
    const cessRate = Number(source.cess_rate) || 0;
    return {
      cgst_rate: cgstRate,
      sgst_rate: sgstRate,
      igst_rate: igstRate,
      cess_rate: cessRate,
      total_rate: cgstRate + sgstRate + igstRate + cessRate,
    };
  }
  if (interState) {
    const cessRate = Number(source.cess_rate) || 0;
    return {
      cgst_rate: 0,
      sgst_rate: 0,
      igst_rate: rate,
      cess_rate: cessRate,
      total_rate: rate + cessRate,
    };
  }
  const half = Math.round((rate * 100) / 2) / 100;
  const cessRate = Number(source.cess_rate) || 0;
  return {
    cgst_rate: half,
    sgst_rate: rate - half,
    igst_rate: 0,
    cess_rate: cessRate,
    total_rate: rate + cessRate,
  };
}

/* -------------------------------------------------------------------------- */
/* Pure: computeGst                                                            */
/* -------------------------------------------------------------------------- */

const GST_SCHEMES = Object.freeze({
  REGULAR: "regular",
  COMPOSITION: "composition",
  UNREGISTERED: "unregistered",
  OPERATOR_SUPPLY: "operator_supply",
});

/**
 * Compute the GST of a set of lines.
 *
 * @param {Array} lines  [{ id, amount_minor, quantity, tax: { rate, type, ... } }]
 * @param {object} [options]
 * @param {object} [options.taxTemplate] { lines: [{ tax_id, rate, type, applies_to, is_inclusive, ... }] }
 * @param {boolean} [options.inclusive] treat the amounts as tax inclusive by default
 * @param {boolean} [options.interState] true when the place of supply is another state
 * @param {string}  [options.scheme] regular | composition | unregistered | operator_supply
 * @param {number}  [options.compositionRate] composition rate (percent of turnover)
 * @param {Array}   [options.operatorSupplyLineIds] lines supplied by the operator (s.9(5))
 * @param {object}  [options.hsnRates] hsn_code -> expected gst_rate (HSN checks)
 * @returns {object}
 */
function computeGst(lines = [], options = {}) {
  const {
    taxTemplate = null,
    inclusive = false,
    interState = false,
    scheme = GST_SCHEMES.REGULAR,
    compositionRate = null,
    operatorSupplyLineIds = [],
  } = options;

  const operatorSet = new Set((operatorSupplyLineIds || []).map((v) => String(v)));
  const templateLines = Array.isArray(taxTemplate?.lines) ? taxTemplate.lines : [];

  const pickTemplateLine = (line) => {
    const applicable = templateLines.filter(
      (t) => t.applies_to === "item" || !t.applies_to
    );
    if (!applicable.length) return null;
    const sorted = applicable
      .slice()
      .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
    if (line?.tax?.rate !== undefined && line?.tax?.rate !== null) return null;
    return sorted[0] || null;
  };

  const outLines = [];
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let cessTotal = 0;
  let taxTotal = 0;
  let operatorTaxable = 0;

  for (const line of lines || []) {
    const amount = Math.round(Number(line?.amount_minor) || 0);
    const templateLine = pickTemplateLine(line);

    const source = {
      rate: line?.tax?.rate ?? templateLine?.rate ?? 0,
      type: line?.tax?.type ?? templateLine?.type ?? (inclusive ? "inclusive" : "exclusive"),
      cgst_rate: line?.tax?.cgst_rate ?? templateLine?.cgst_rate ?? null,
      sgst_rate: line?.tax?.sgst_rate ?? templateLine?.sgst_rate ?? null,
      igst_rate: line?.tax?.igst_rate ?? templateLine?.igst_rate ?? null,
      cess_rate: line?.tax?.cess_rate ?? templateLine?.cess_rate ?? 0,
    };
    const rates = resolveRates(source, interState);
    const isInclusive =
      source.type === "inclusive" || templateLine?.is_inclusive === 1 || templateLine?.is_inclusive === true;

    let base = amount;
    let tax = 0;
    if (isInclusive) {
      const extracted = extractInclusiveTax(amount, rates.total_rate);
      base = extracted.base;
      tax = extracted.tax;
    } else {
      tax = percentOf(base, rates.total_rate);
    }
    const isOperatorSupply = operatorSet.has(String(line?.id));

    // Who ultimately pays the tax?
    //  - composition      : the composition taxpayer, not collected on the bill
    //  - unregistered     : the unregistered recipient pays it (Section 2(2)(d))
    //  - operator supply  : the operator pays it (Section 9(5))
    let effectiveTax = tax;
    if (scheme === GST_SCHEMES.COMPOSITION) effectiveTax = 0;
    if (scheme === GST_SCHEMES.UNREGISTERED) effectiveTax = 0;
    if (scheme === GST_SCHEMES.OPERATOR_SUPPLY && isOperatorSupply) effectiveTax = 0;

    let split = { cgst_minor: 0, sgst_minor: 0, igst_minor: 0, cess_minor: 0, total_minor: 0 };
    if (effectiveTax > 0) {
      split = splitTaxHalfUp(effectiveTax, {
        cgst_rate: rates.cgst_rate,
        sgst_rate: rates.sgst_rate,
        igst_rate: rates.igst_rate,
        cess_rate: rates.cess_rate,
      });
    }

    taxableTotal += base;
    if (isOperatorSupply) operatorTaxable += base;
    cgstTotal += split.cgst_minor;
    sgstTotal += split.sgst_minor;
    igstTotal += split.igst_minor;
    cessTotal += split.cess_minor;
    taxTotal += split.total_minor;

    outLines.push({
      id: line?.id ?? null,
      description: line?.description ?? line?.name ?? null,
      hsn_code: line?.hsn_code ?? null,
      sac_code: line?.sac_code ?? null,
      quantity: Number(line?.quantity) || 0,
      uqc: line?.uqc ?? "NOS",
      rate: rates.total_rate,
      is_inclusive: isInclusive,
      is_operator_supply: isOperatorSupply,
      gross_minor: amount,
      taxable_minor: base,
      cgst_minor: split.cgst_minor,
      sgst_minor: split.sgst_minor,
      igst_minor: split.igst_minor,
      cess_minor: split.cess_minor,
      tax_minor: split.total_minor,
      total_minor: base + split.total_minor,
    });
  }

  const taxPayableBy = {
    regular: "supplier",
    composition: "composition_taxpayer",
    unregistered: "recipient",
    operator_supply: "operator",
  }[scheme] || "supplier";

  return {
    scheme,
    inter_state: Boolean(interState),
    tax_payable_by: taxPayableBy,
    composition_rate: scheme === GST_SCHEMES.COMPOSITION ? compositionRate : null,
    lines: outLines,
    totals: {
      taxable_minor: taxableTotal,
      cgst_minor: cgstTotal,
      sgst_minor: sgstTotal,
      igst_minor: igstTotal,
      cess_minor: cessTotal,
      tax_minor: taxTotal,
      total_minor: taxableTotal + taxTotal,
      operator_taxable_minor: operatorTaxable,
    },
    hsn_violations: options.hsnRates
      ? validateHsnLines(
          outLines.map((l) => ({ id: l.id, hsn_code: l.hsn_code, sac_code: l.sac_code, rate: l.rate })),
          options.hsnRates
        )
      : [],
  };
}

/* -------------------------------------------------------------------------- */
/* Pure: bill numbering (GST Rule 46 style)                                   */
/* -------------------------------------------------------------------------- */

/**
 * Format a GST invoice number. Rule 46 requires a series + financial year +
 * running sequence, and the whole thing must fit in 16 characters.
 *
 * @param {object} p { prefix, series_code, financial_year, sequence, padding }
 * @returns {string}
 */
function formatBillNumber({
  prefix = "",
  series_code = "INV",
  financial_year = "",
  sequence = 1,
  padding = 6,
} = {}) {
  const fy = String(financial_year || "").trim();
  const fyShort = /^\d{4}[-/]\d{2}$/.test(fy)
    ? `${fy.slice(2, 4)}-${fy.slice(5, 7)}`
    : fy.replace(/[^0-9A-Za-z]/g, "").slice(0, 5);

  const sequenceNumber = Math.max(1, Math.round(Number(sequence) || 1));
  const series = String(series_code || "INV").replace(/[^0-9A-Za-z]/g, "");
  const padLen = Math.max(1, Math.min(12, Number(padding) || 6));

  let seq = String(sequenceNumber).padStart(padLen, "0");
  let number = `${series}/${fyShort}/${seq}`;

  /* GST Rule 46: the number must fit in 16 characters. */
  if (number.length > 16) {
    number = `${series}/${seq}`;
  }
  if (number.length > 16) {
    seq = String(sequenceNumber);
    number = `${series}/${seq}`;
  }
  if (number.length > 16) {
    const room = Math.max(1, 16 - seq.length - 1);
    number = `${series.slice(0, room)}/${seq}`;
  }

  /* the prefix is optional: it is only kept when it still fits */
  const cleanPrefix = String(prefix || "").replace(/[^0-9A-Za-z]/g, "").slice(0, 4);
  if (cleanPrefix && `${cleanPrefix}/${number}`.length <= 16) {
    number = `${cleanPrefix}/${number}`;
  }

  return number;
}

/* -------------------------------------------------------------------------- */
/* Pure: GSTR-1 export                                                         */
/* -------------------------------------------------------------------------- */

const GSTR1_SECTIONS = Object.freeze([
  "B2B",
  "B2CS",
  "TABLE8",
  "TABLE12",
  "TABLE13",
  "TABLE14",
  "POS",
]);

/**
 * Build the GSTR-1 sheet structure as flat JSON rows.
 *
 * @param {object} payload
 * @param {Array} payload.invoices normalised invoice rows
 * @param {Array} [payload.bill_series] bill series ranges for Table 13
 * @param {object} [payload.place_of_supply] { state_code, type }
 * @returns {Array<object>} rows
 */
function buildGstr1Rows(payload = {}) {
  const invoices = Array.isArray(payload.invoices) ? payload.invoices : [];
  const billSeries = Array.isArray(payload.bill_series) ? payload.bill_series : [];
  const rows = [];

  /* --- place of supply ------------------------------------------------- */
  const pos = payload.place_of_supply || {};
  rows.push({
    section: "POS",
    place_of_supply: pos.state_code || null,
    type: pos.type || "B2CSPREV",
  });

  /* --- B2B (invoice-wise, recipient GSTIN present) -------------------- */
  for (const inv of invoices) {
    if (inv.is_nil || inv.is_non_gst) continue;
    if (!isB2bInvoice(inv)) continue;
    const cgst = Math.round(Number(inv.cgst) || 0);
    const sgst = Math.round(Number(inv.sgst) || 0);
    const igst = Math.round(Number(inv.igst) || 0);
    const cess = Math.round(Number(inv.cess) || 0);
    const taxable = Math.round(Number(inv.taxable_value) || 0);
    rows.push({
      section: "B2B",
      gstin: inv.customer_gstin || inv.gstin || null,
      invoice_number: inv.number || inv.invoice_number || null,
      invoice_date: inv.date || inv.invoice_date || null,
      place_of_supply: inv.place_of_supply || pos.state_code || null,
      taxable_value: taxable,
      cgst,
      sgst,
      igst,
      cess,
      total: Math.round(Number(inv.total) || 0) || taxable + cgst + sgst + igst + cess,
      irn: inv.irn || null,
    });
  }

  /* --- B2CS (consolidated; B2B invoices are NEVER folded in) ----------- */
  const b2csMap = new Map();
  for (const inv of invoices) {
    if (inv.is_nil || inv.is_non_gst) continue;
    if (isB2bInvoice(inv)) continue;
    if (inv.invoice_type && inv.invoice_type !== "B2C") continue;
    const key = `${inv.place_of_supply || pos.state_code || ""}|${inv.type || "B2CS"}`;
    if (!b2csMap.has(key)) {
      b2csMap.set(key, {
        section: "B2CS",
        type: inv.type || "B2CS",
        place_of_supply: inv.place_of_supply || pos.state_code || null,
        number_of_invoices: 0,
        taxable_value: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
        total: 0,
      });
    }
    const row = b2csMap.get(key);
    row.number_of_invoices += 1;
    row.taxable_value += Math.round(Number(inv.taxable_value) || 0);
    row.cgst += Math.round(Number(inv.cgst) || 0);
    row.sgst += Math.round(Number(inv.sgst) || 0);
    row.igst += Math.round(Number(inv.igst) || 0);
    row.cess += Math.round(Number(inv.cess) || 0);
    row.total += Math.round(Number(inv.total) || 0);
  }
  for (const row of b2csMap.values()) rows.push(row);

  /* --- Table 8: nil rated / non-GST supplies --------------------------- */
  const table8Map = new Map();
  for (const inv of invoices) {
    if (!inv.is_nil && !inv.is_non_gst) continue;
    const nature = inv.is_nil ? "Nil" : "Non GST";
    const key = `${nature}|${inv.description || ""}`;
    if (!table8Map.has(key)) {
      table8Map.set(key, {
        section: "TABLE8",
        nature,
        description: inv.description || null,
        uqc: inv.uqc || "NOS",
        quantity: 0,
        taxable_value: 0,
        total: 0,
      });
    }
    const row = table8Map.get(key);
    row.quantity += Number(inv.quantity) || 0;
    row.taxable_value += Math.round(Number(inv.taxable_value) || 0);
    row.total += Math.round(Number(inv.total) || 0);
  }
  for (const row of table8Map.values()) rows.push(row);

  /* --- Table 12: HSN / SAC wise summary -------------------------------- */
  const hsnMap = new Map();
  for (const inv of invoices) {
    if (inv.is_nil || inv.is_non_gst) continue;
    const code = inv.hsn_code || inv.sac_code || "NONE";
    const key = `${code}|${inv.rate || 0}`;
    if (!hsnMap.has(key)) {
      hsnMap.set(key, {
        section: "TABLE12",
        hsn_code: inv.hsn_code || null,
        sac_code: inv.sac_code || null,
        description: inv.description || null,
        uqc: inv.uqc || "NOS",
        quantity: 0,
        rate: Number(inv.rate) || 0,
        taxable_value: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
        total: 0,
      });
    }
    const row = hsnMap.get(key);
    row.quantity += Number(inv.quantity) || 0;
    row.taxable_value += Math.round(Number(inv.taxable_value) || 0);
    row.cgst += Math.round(Number(inv.cgst) || 0);
    row.sgst += Math.round(Number(inv.sgst) || 0);
    row.igst += Math.round(Number(inv.igst) || 0);
    row.cess += Math.round(Number(inv.cess) || 0);
    row.total += Math.round(Number(inv.total) || 0);
  }
  for (const row of hsnMap.values()) rows.push(row);

  /* --- Table 13: documents issued -------------------------------------- */
  for (const series of billSeries) {
    rows.push({
      section: "TABLE13",
      nature_of_document: series.nature_of_document || "Invoice for outward supplies",
      series_from: series.series_from || series.series_code || null,
      series_to: series.series_to || series.series_code || null,
      total_documents: Number(series.total_documents) || 0,
      cancelled: Number(series.cancelled) || 0,
      net_documents: (Number(series.total_documents) || 0) - (Number(series.cancelled) || 0),
      total_value: Math.round(Number(series.total_value) || 0),
      place_of_supply: series.place_of_supply || pos.state_code || null,
    });
  }

  /* --- Table 14: operator supplies (Section 9(5)) ----------------------- */
  const operatorMap = new Map();
  for (const inv of invoices) {
    if (!inv.is_operator_supply) continue;
    const key = inv.hsn_code || inv.sac_code || "OPERATOR";
    if (!operatorMap.has(key)) {
      operatorMap.set(key, {
        section: "TABLE14",
        nature_of_supply: "Supplies made by the operator (Section 9(5))",
        hsn_code: inv.hsn_code || null,
        sac_code: inv.sac_code || null,
        quantity: 0,
        taxable_value: 0,
        total: 0,
        place_of_supply: inv.place_of_supply || pos.state_code || null,
      });
    }
    const row = operatorMap.get(key);
    row.quantity += Number(inv.quantity) || 0;
    row.taxable_value += Math.round(Number(inv.taxable_value) || 0);
    row.total += Math.round(Number(inv.total) || 0);
  }
  for (const row of operatorMap.values()) rows.push(row);

  return rows;
}

/**
 * Self-contained GSTR-1 export validator (no new deps). Hand-written shape
 * checks mirroring the portal: known sections only, required fields per
 * section, GSTIN/HSN formats, non-negative numerics, and the arithmetic
 * total === taxable + cgst + sgst + igst + cess (1-unit rounding tolerance).
 *
 * @returns {{ valid: boolean, errors: Array<{section, row_index, field, message}> }}
 */
function validateGstr1Rows(rows = []) {
  const errors = [];
  if (!Array.isArray(rows)) return { valid: false, errors: [{ section: null, row_index: -1, field: "rows", message: "Rows must be an array" }] };
  const known = new Set(GSTR1_SECTIONS);
  const moneyFields = ["taxable_value", "cgst", "sgst", "igst", "cess", "total"];
  rows.forEach((row, index) => {
    const fail = (field, message) => errors.push({ section: row?.section ?? null, row_index: index, field, message });
    if (!row || typeof row !== "object") return fail("section", "Row must be an object");
    if (!known.has(row.section)) return fail("section", `Unknown GSTR-1 section "${row.section}"`);
    if (row.section === "B2B") {
      if (!isValidGstin(row.gstin)) fail("gstin", "B2B row must carry a valid recipient GSTIN");
      if (!row.invoice_number) fail("invoice_number", "B2B row must carry an invoice number");
      if (!row.invoice_date) fail("invoice_date", "B2B row must carry an invoice date");
      if (row.irn && !isValidIrn(row.irn)) fail("irn", "IRN must be 64 hex characters when present");
    }
    if (row.section === "B2CS") {
      if (!row.place_of_supply) fail("place_of_supply", "B2CS row must carry a place of supply");
      if (!Number.isInteger(row.number_of_invoices) || row.number_of_invoices < 0) fail("number_of_invoices", "number_of_invoices must be a non-negative integer");
    }
    if (row.section === "TABLE12" && row.hsn_code && !isValidHsn(row.hsn_code)) {
      fail("hsn_code", "HSN must be 6 or 8 digits");
    }
    for (const field of moneyFields) {
      if (row[field] !== undefined && row[field] !== null) {
        const n = Number(row[field]);
        if (!Number.isFinite(n) || n < 0) fail(field, `${field} must be a non-negative number`);
      }
    }
    if (["B2B", "B2CS", "TABLE12"].includes(row.section) && moneyFields.every((f) => Number.isFinite(Number(row[f])))) {
      const expected = Number(row.taxable_value) + Number(row.cgst) + Number(row.sgst) + Number(row.igst) + Number(row.cess);
      if (Math.abs(expected - Number(row.total)) > 1) {
        fail("total", `total (${row.total}) != taxable + taxes (${expected})`);
      }
    }
  });
  return { valid: errors.length === 0, errors };
}

/**
 * GSTR-3B summary (pure, paise). `outward` rows carry
 * {taxable_minor, cgst_minor, sgst_minor, igst_minor, cess_minor};
 * `inward` rows (supplier invoices / purchases) the same and form the ITC.
 * Utilisation order (documented simplification): IGST ITC offsets IGST
 * liability first, excess IGST ITC then offsets CGST/SGST 50/50; CGST ITC
 * offsets CGST, SGST ITC offsets SGST; cess ITC does not offset cess.
 * Negative intermediate components are floored at 0 (no carry-forward here).
 */
function computeGstr3bSummary({ outward = [], inward = [], expenses = [] } = {}) {
  const sum = (list, key) => (list || []).reduce((acc, r) => acc + (Math.round(Number(r?.[`${key}_minor`] ?? r?.[key]) || 0)), 0);
  const block = (list) => ({
    taxable_minor: sum(list, "taxable"),
    cgst_minor: sum(list, "cgst"),
    sgst_minor: sum(list, "sgst"),
    igst_minor: sum(list, "igst"),
    cess_minor: sum(list, "cess"),
  });
  const out = block(outward);
  const inp = block(inward);
  out.total_minor = out.taxable_minor + out.cgst_minor + out.sgst_minor + out.igst_minor + out.cess_minor;
  inp.total_minor = inp.taxable_minor + inp.cgst_minor + inp.sgst_minor + inp.igst_minor + inp.cess_minor;

  let igstItc = inp.igst_minor;
  const igstUsed = Math.min(igstItc, out.igst_minor);
  igstItc -= igstUsed;
  const igstExcessHalf = Math.floor(igstItc / 2);
  const cgstItcUsed = Math.min(inp.cgst_minor + igstExcessHalf, out.cgst_minor);
  const sgstItcUsed = Math.min(inp.sgst_minor + (igstItc - igstExcessHalf), out.sgst_minor);

  const netPayable = {
    cgst_minor: Math.max(0, out.cgst_minor - cgstItcUsed),
    sgst_minor: Math.max(0, out.sgst_minor - sgstItcUsed),
    igst_minor: Math.max(0, out.igst_minor - igstUsed),
    cess_minor: Math.max(0, out.cess_minor - Math.min(inp.cess_minor, out.cess_minor)),
  };
  netPayable.total_minor = netPayable.cgst_minor + netPayable.sgst_minor + netPayable.igst_minor + netPayable.cess_minor;

  return {
    "3.1": { outward_supplies: out, expenses },
    "3.2": { intra_state: { taxable_minor: out.taxable_minor, cgst_minor: out.cgst_minor, sgst_minor: out.sgst_minor }, inter_state: { taxable_minor: out.taxable_minor, igst_minor: out.igst_minor } },
    "4.2": { eligible_itc: inp, itc_used: { igst_minor: igstUsed, cgst_minor: cgstItcUsed, sgst_minor: sgstItcUsed } },
    "5.1": { net_payable: netPayable },
    totals: {
      outward_taxable_minor: out.taxable_minor,
      outward_tax_minor: out.cgst_minor + out.sgst_minor + out.igst_minor + out.cess_minor,
      itc_minor: inp.cgst_minor + inp.sgst_minor + inp.igst_minor + inp.cess_minor,
      net_payable_minor: netPayable.total_minor,
    },
  };
}

const CSV_SECTION_HEADERS = {
  B2B: ["gstin", "invoice_number", "invoice_date", "place_of_supply", "taxable_value", "cgst", "sgst", "igst", "cess", "total", "irn"],
  B2CS: ["type", "place_of_supply", "number_of_invoices", "taxable_value", "cgst", "sgst", "igst", "cess", "total"],
  TABLE8: ["nature", "description", "uqc", "quantity", "taxable_value", "total"],
  TABLE12: ["hsn_code", "sac_code", "description", "uqc", "quantity", "rate", "taxable_value", "cgst", "sgst", "igst", "cess", "total"],
  TABLE13: ["nature_of_document", "series_from", "series_to", "total_documents", "cancelled", "net_documents", "total_value", "place_of_supply"],
  TABLE14: ["nature_of_supply", "hsn_code", "sac_code", "quantity", "taxable_value", "total", "place_of_supply"],
  POS: ["place_of_supply", "type"],
};

function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * Turn GSTR-1 rows into a CSV document (one block per section).
 * @param {Array<object>} rows
 * @returns {string}
 */
function gstr1RowsToCsv(rows = []) {
  const blocks = [];
  for (const section of GSTR1_SECTIONS) {
    const sectionRows = rows.filter((r) => r.section === section);
    if (!sectionRows.length) continue;
    const headers = CSV_SECTION_HEADERS[section] || Object.keys(sectionRows[0]);
    const lines = [headers.join(",")];
    for (const row of sectionRows) {
      lines.push(headers.map((h) => csvEscape(row[h])).join(","));
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}
module.exports = {
  GSTIN_RE, HSN_RE, SAC_RE,
  isValidGstin, isValidHsn, isValidSac, isB2bInvoice,
  toIrnDate, toIrnValue, generateIrn, isValidIrn, validateHsnLines,
  GST_SCHEMES, splitTaxHalfUp, extractInclusiveTax, resolveRates, computeGst,
  formatBillNumber, GSTR1_SECTIONS, buildGstr1Rows, validateGstr1Rows,
  computeGstr3bSummary, CSV_SECTION_HEADERS, csvEscape, gstr1RowsToCsv,
};
