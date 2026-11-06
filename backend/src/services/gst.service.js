/**
 * India GST module.
 *
 * Isolated on purpose: every jurisdiction-specific rule (CGST/SGST/IGST split,
 * inclusive pricing, composition scheme, unregistered supply, s.9(5) operator
 * supply, HSN/SAC, bill series numbering, GSTR-1 export) lives here so the
 * order/invoice core stays jurisdiction agnostic.
 *
 * MONEY RULE: integer minor units everywhere. Percentages are plain numbers.
 *
 * The DB access is loaded lazily so the pure helpers of this module can be
 * unit-tested without a database.
 */

const { percentOf } = require("../utils/money");
const { AppError } = require("../utils/errors");

/* -------------------------------------------------------------------------- */
/* Lazy DB access (keeps the pure helpers import-safe)                         */
/* -------------------------------------------------------------------------- */

let _pool = null;
function pool() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

/**
 * Row lock helper. The DB pool is loaded lazily so the pure helpers of this
 * module stay importable without a database.
 */
function lockRows(conn, sql, params = []) {
  return pool().lockRows(conn, sql, params);
}



let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

let _events = null;
function events() {
  if (!_events) _events = require("./events.service");
  return _events;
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

  /* --- B2CS (consolidated) --------------------------------------------- */
  const b2csMap = new Map();
  for (const inv of invoices) {
    if (inv.is_nil || inv.is_non_gst) continue;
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

const CSV_SECTION_HEADERS = {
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

/* -------------------------------------------------------------------------- */
/* DB: tax templates                                                            */
/* -------------------------------------------------------------------------- */

exports.getTaxTemplatesDB = async (tenantId) => {
  const { query } = pool();
  const rows = await query(
    `SELECT tt.*,
            (SELECT COUNT(*) FROM tax_template_lines l WHERE l.tax_template_id = tt.id) AS line_count
       FROM tax_templates tt
      WHERE tt.tenant_id = ?
      ORDER BY tt.is_default DESC, tt.name ASC`,
    [tenantId]
  );
  return rows;
};

exports.getTaxTemplateDB = async (tenantId, templateId) => {
  const { query, queryOne } = pool();
  const template = await queryOne(
    `SELECT * FROM tax_templates WHERE id = ? AND tenant_id = ?`,
    [templateId, tenantId]
  );
  if (!template) throw AppError.notFound("TAX_TEMPLATE_NOT_FOUND", "Tax template not found");
  const lines = await query(
    `SELECT l.*, tx.rate AS tax_rate, tx.title AS tax_title, tx.type AS tax_type,
            tx.cgst_rate, tx.sgst_rate, tx.igst_rate, tx.cess_rate, tx.is_gst
       FROM tax_template_lines l
       JOIN taxes tx ON tx.id = l.tax_id AND tx.tenant_id = l.tenant_id
      WHERE l.tax_template_id = ? AND l.tenant_id = ?
      ORDER BY l.priority ASC, l.id ASC`,
    [templateId, tenantId]
  );
  return { ...template, lines };
};

exports.saveTaxTemplateDB = async (tenantId, payload, username = null) => {
  const { withTransaction, query } = pool();
  const {
    id = null,
    name,
    description = null,
    is_default = false,
    is_active = true,
    lines = [],
  } = payload || {};

  if (!name) throw AppError.badRequest("VALIDATION_ERROR", "Tax template name is required");

  const result = await withTransaction(async (conn) => {
    let templateId = id;
    if (templateId) {
      const existing = await lockRows(
        conn,
        `SELECT id FROM tax_templates WHERE id = ? AND tenant_id = ?`,
        [templateId, tenantId]
      );
      if (!existing.length) {
        throw AppError.notFound("TAX_TEMPLATE_NOT_FOUND", "Tax template not found");
      }
      await conn.query(
        `UPDATE tax_templates SET name = ?, description = ?, is_default = ?, is_active = ? WHERE id = ? AND tenant_id = ?`,
        [name, description, is_default ? 1 : 0, is_active ? 1 : 0, templateId, tenantId]
      );
      await conn.query(`DELETE FROM tax_template_lines WHERE tax_template_id = ? AND tenant_id = ?`, [
        templateId,
        tenantId,
      ]);
    } else {
      const [ins] = await conn.query(
        `INSERT INTO tax_templates (tenant_id, name, description, is_default, is_active) VALUES (?, ?, ?, ?, ?)`,
        [tenantId, name, description, is_default ? 1 : 0, is_active ? 1 : 0]
      );
      templateId = ins.insertId;
    }

    if (is_default) {
      await conn.query(
        `UPDATE tax_templates SET is_default = 0 WHERE tenant_id = ? AND id <> ?`,
        [tenantId, templateId]
      );
    }

    for (const line of lines || []) {
      if (!line.tax_id) continue;
      await conn.query(
        `INSERT INTO tax_template_lines (tax_template_id, tax_id, tenant_id, applies_to, is_inclusive, priority)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          templateId,
          line.tax_id,
          tenantId,
          line.applies_to || "item",
          line.is_inclusive ? 1 : 0,
          line.priority ?? 100,
        ]
      );
    }
    return templateId;
  });

  void query;
  return result;
};

exports.deleteTaxTemplateDB = async (tenantId, templateId) => {
  const { queryOne } = pool();
  const row = await queryOne(
    `SELECT id FROM tax_templates WHERE id = ? AND tenant_id = ?`,
    [templateId, tenantId]
  );
  if (!row) throw AppError.notFound("TAX_TEMPLATE_NOT_FOUND", "Tax template not found");
  const { query } = pool();
  await query(`DELETE FROM tax_templates WHERE id = ? AND tenant_id = ?`, [templateId, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* DB: HSN codes                                                                */
/* -------------------------------------------------------------------------- */

exports.getHsnCodesDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT * FROM hsn_codes WHERE tenant_id = ? ORDER BY hsn_code ASC`,
    [tenantId]
  );
};

exports.saveHsnCodeDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    hsn_code,
    description = null,
    gst_rate = 0,
    sac_code = null,
    is_active = true,
  } = payload || {};
  if (!hsn_code) throw AppError.badRequest("VALIDATION_ERROR", "HSN code is required");

  if (id) {
    await query(
      `UPDATE hsn_codes SET hsn_code = ?, description = ?, gst_rate = ?, sac_code = ?, is_active = ? WHERE id = ? AND tenant_id = ?`,
      [hsn_code, description, gst_rate, sac_code, is_active ? 1 : 0, id, tenantId]
    );
    return id;
  }
  const rows = await query(
    `INSERT INTO hsn_codes (tenant_id, hsn_code, description, gst_rate, sac_code, is_active) VALUES (?, ?, ?, ?, ?, ?)`,
    [tenantId, hsn_code, description, gst_rate, sac_code, is_active ? 1 : 0]
  );
  return rows.insertId;
};

exports.deleteHsnCodeDB = async (tenantId, id) => {
  const { query } = pool();
  await query(`DELETE FROM hsn_codes WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return true;
};

/* -------------------------------------------------------------------------- */
/* DB: fiscal years                                                             */
/* -------------------------------------------------------------------------- */

exports.getFiscalYearsDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT * FROM fiscal_years WHERE tenant_id = ? ORDER BY start_date DESC`,
    [tenantId]
  );
};

exports.saveFiscalYearDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    name,
    start_date,
    end_date,
    is_closed = false,
  } = payload || {};
  if (!name || !start_date || !end_date) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "Fiscal year name, start_date and end_date are required"
    );
  }
  if (id) {
    await query(
      `UPDATE fiscal_years SET name = ?, start_date = ?, end_date = ?, is_closed = ? WHERE id = ? AND tenant_id = ?`,
      [name, start_date, end_date, is_closed ? 1 : 0, id, tenantId]
    );
    return id;
  }
  const rows = await query(
    `INSERT INTO fiscal_years (tenant_id, name, start_date, end_date, is_closed) VALUES (?, ?, ?, ?, ?)`,
    [tenantId, name, start_date, end_date, is_closed ? 1 : 0]
  );
  return rows.insertId;
};

exports.getCurrentFiscalYearDB = async (tenantId, at = new Date()) => {
  const { queryOne } = pool();
  const date = at instanceof Date ? at : new Date(at);
  const iso = date.toISOString().slice(0, 10);
  const row = await queryOne(
    `SELECT * FROM fiscal_years
      WHERE tenant_id = ? AND start_date <= ? AND end_date >= ?
      ORDER BY start_date DESC LIMIT 1`,
    [tenantId, iso, iso]
  );
  if (row) return row;
  const fallback = await queryOne(
    `SELECT * FROM fiscal_years WHERE tenant_id = ? ORDER BY start_date DESC LIMIT 1`,
    [tenantId]
  );
  if (fallback) return fallback;
  // Indian FY runs 1 April -> 31 March.
  const year = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return {
    id: null,
    tenant_id: tenantId,
    name: `${year}-${String((year + 1) % 100).padStart(2, "0")}`,
    start_date: `${year}-04-01`,
    end_date: `${year + 1}-03-31`,
    is_closed: 0,
  };
};

/* -------------------------------------------------------------------------- */
/* DB: bill series                                                              */
/* -------------------------------------------------------------------------- */

exports.getBillSeriesDB = async (tenantId, outletId = null) => {
  const { query } = pool();
  if (outletId !== null && outletId !== undefined) {
    return query(
      `SELECT * FROM bill_series WHERE tenant_id = ? AND (outlet_id = ? OR outlet_id IS NULL) ORDER BY series_code ASC`,
      [tenantId, outletId]
    );
  }
  return query(
    `SELECT * FROM bill_series WHERE tenant_id = ? ORDER BY series_code ASC`,
    [tenantId]
  );
};

exports.saveBillSeriesDB = async (tenantId, payload) => {
  const { query } = pool();
  const {
    id = null,
    outlet_id = null,
    series_code,
    financial_year,
    prefix = null,
    next_number = 1,
    is_active = true,
  } = payload || {};
  if (!series_code || !financial_year) {
    throw AppError.badRequest(
      "VALIDATION_ERROR",
      "series_code and financial_year are required"
    );
  }
  if (id) {
    await query(
      `UPDATE bill_series SET series_code = ?, financial_year = ?, prefix = ?, next_number = ?, is_active = ? WHERE id = ? AND tenant_id = ?`,
      [series_code, financial_year, prefix, next_number, is_active ? 1 : 0, id, tenantId]
    );
    return id;
  }
  const rows = await query(
    `INSERT INTO bill_series (tenant_id, outlet_id, series_code, financial_year, prefix, next_number, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tenantId, outlet_id, series_code, financial_year, prefix, next_number, is_active ? 1 : 0]
  );
  return rows.insertId;
};

/**
 * Allocate the next invoice number of a bill series. Runs in a transaction and
 * locks the series row so two concurrent bills can never share a number.
 */
exports.nextBillNumberDB = async (tenantId, seriesCode, options = {}) => {
  const { withTransaction } = pool();
  const { outletId = null, financialYear, padding = 6, prefix = null } = options;

  const fy =
    financialYear ||
    (await exports.getCurrentFiscalYearDB(tenantId)).name;

  return withTransaction(async (conn) => {
    const rows = await lockRows(
        conn,
        `SELECT * FROM bill_series
        WHERE tenant_id = ? AND series_code = ? AND financial_year = ?
          AND (outlet_id = ? OR outlet_id IS NULL)
        ORDER BY outlet_id IS NULL ASC LIMIT 1`,
        [tenantId, seriesCode, fy, outletId]
      );

    let series = rows[0];
    if (!series) {
      const [ins] = await conn.query(
        `INSERT INTO bill_series (tenant_id, outlet_id, series_code, financial_year, next_number, is_active)
         VALUES (?, ?, ?, ?, 1, 1)`,
        [tenantId, outletId, seriesCode, fy]
      );
      series = { id: ins.insertId, next_number: 1, prefix: null };
    }

    const sequence = Number(series.next_number) || 1;
    await conn.query(
      `UPDATE bill_series SET next_number = next_number + 1, last_number = ? WHERE id = ? AND tenant_id = ?`,
      [sequence, series.id, tenantId]
    );

    const number = formatBillNumber({
      prefix: prefix ?? series.prefix ?? "",
      series_code: seriesCode,
      financial_year: fy,
      sequence,
      padding,
    });

    return { number, sequence, financial_year: fy, series_id: series.id };
  });
};

/* -------------------------------------------------------------------------- */
/* DB: GSTR-1 export                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Load the invoices of a period and build the GSTR-1 rows.
 */
exports.buildGstr1ExportDB = async (tenantId, options = {}) => {
  const { query, queryOne } = pool();
  const {
    from,
    to,
    financial_year = null,
    outlet_id = null,
    place_of_supply = null,
  } = options;

  const filters = ["i.tenant_id = ?", "i.is_credit_note = 0"];
  const params = [tenantId];
  if (from) {
    filters.push("i.business_date >= ? OR (i.business_date IS NULL AND DATE(i.created_at) >= ?)");
    params.push(from, from);
  }
  if (to) {
    filters.push("i.business_date <= ? OR (i.business_date IS NULL AND DATE(i.created_at) <= ?)");
    params.push(to, to);
  }
  if (outlet_id !== null && outlet_id !== undefined) {
    filters.push("(i.outlet_id = ? OR i.outlet_id IS NULL)");
    params.push(outlet_id);
  }

  const invoices = await query(
    `SELECT i.id, i.bill_number, i.created_at, i.business_date, i.sub_total, i.tax_total,
            i.total, i.discount_total, i.tip_total, i.is_credit_note, i.customer_gstin,
            i.place_of_supply_state, i.gstin, i.status,
            COALESCE(SUM(oi.tax_amount), 0) AS cgst_total
       FROM invoices i
       LEFT JOIN order_items oi ON oi.tenant_id = i.tenant_id
      WHERE ${filters.join(" AND ")}
      GROUP BY i.id
      ORDER BY i.id ASC`,
    params
  );

  const items = await query(
    `SELECT oi.id, oi.order_id, oi.tax_rate, oi.tax_amount, oi.tax_type, oi.is_complimentary,
            oi.quantity, oi.price, oi.line_discount_amount,
            mi.title AS description, mi.hsn_code, mi.sac_code,
            i.id AS invoice_id, i.business_date, i.created_at, i.customer_gstin,
            i.place_of_supply_state
       FROM order_items oi
       JOIN invoices i ON i.id = oi.invoice_id AND i.tenant_id = oi.tenant_id
       LEFT JOIN menu_items mi ON mi.id = oi.item_id AND mi.tenant_id = oi.tenant_id
      WHERE ${filters.join(" AND ")}
      ORDER BY oi.id ASC`,
    params
  );

  const store = await queryOne(
    `SELECT gstin, state_code, invoice_prefix, sac_code FROM store_details WHERE tenant_id = ?`,
    [tenantId]
  );

  const byInvoice = new Map();
  for (const item of items) {
    if (!byInvoice.has(item.invoice_id)) byInvoice.set(item.invoice_id, []);
    byInvoice.get(item.invoice_id).push(item);
  }

  const normalisedInvoices = invoices.map((inv) => {
    const lines = byInvoice.get(inv.id) || [];
    const taxTotal = Math.round(Number(inv.tax_total) || 0);
    const taxable = Math.round(Number(inv.sub_total) || 0) - Math.round(Number(inv.discount_total) || 0);
    const interState = Boolean(inv.place_of_supply_state && store?.state_code &&
      String(inv.place_of_supply_state) !== String(store.state_code));

    return {
      id: inv.id,
      number: inv.bill_number,
      date: inv.business_date || inv.created_at,
      invoice_type: inv.customer_gstin ? "B2B" : "B2C",
      type: "B2CS",
      place_of_supply: inv.place_of_supply_state || store?.state_code || null,
      is_nil: lines.length > 0 && lines.every((l) => Number(l.tax_rate) === 0),
      is_non_gst: false,
      taxable_value: taxable,
      total: Math.round(Number(inv.total) || 0),
      cgst: interState ? 0 : taxTotal / 2,
      sgst: interState ? 0 : taxTotal - taxTotal / 2,
      igst: interState ? taxTotal : 0,
      cess: 0,
      hsn_code: lines[0]?.hsn_code || null,
      sac_code: lines[0]?.sac_code || store?.sac_code || null,
      description: lines[0]?.description || null,
      uqc: "NOS",
      quantity: lines.reduce((a, l) => a + (Number(l.quantity) || 0), 0),
      rate: lines[0] ? Number(lines[0].tax_rate) || 0 : 0,
      is_operator_supply: false,
    };
  });

  const series = await query(
    `SELECT series_code, MIN(id) AS first_id, MAX(id) AS last_id, COUNT(*) AS total_documents
       FROM invoices
      WHERE tenant_id = ? AND is_credit_note = 0
      GROUP BY series_code`,
    [tenantId]
  );

  const rows = buildGstr1Rows({
    invoices: normalisedInvoices,
    bill_series: series.map((s) => ({
      nature_of_document: "Invoice for outward supplies",
      series_from: s.series_code,
      series_to: s.series_code,
      total_documents: s.total_documents,
      cancelled: 0,
      total_value: 0,
      place_of_supply: store?.state_code || null,
    })),
    place_of_supply: {
      state_code: store?.state_code || null,
      type: "B2CSPREV",
    },
  });

  const exportRow = {
    tenant_id: tenantId,
    financial_year: financial_year || (await exports.getCurrentFiscalYearDB(tenantId)).name,
    rows,
    csv: gstr1RowsToCsv(rows),
    generated_at: new Date().toISOString(),
  };

  return exportRow;
};

exports.saveGstExportDB = async (tenantId, payload) => {
  const { query } = pool();
  const { financial_year, month, return_type = "gstr1", summary = null, generated_by = null } =
    payload || {};
  const rows = await query(
    `INSERT INTO gst_return_exports (tenant_id, financial_year, month, return_type, status, summary, generated_by, generated_at)
     VALUES (?, ?, ?, ?, 'generated', ?, ?, NOW())`,
    [tenantId, financial_year, month, return_type, JSON.stringify(summary || {}), generated_by]
  );
  return rows.insertId;
};

exports.listGstExportsDB = async (tenantId) => {
  const { query } = pool();
  return query(
    `SELECT * FROM gst_return_exports WHERE tenant_id = ? ORDER BY id DESC LIMIT 200`,
    [tenantId]
  );
};

/* -------------------------------------------------------------------------- */
/* Exports                                                                      */
/* -------------------------------------------------------------------------- */

exports.splitTaxHalfUp = splitTaxHalfUp;
exports.extractInclusiveTax = extractInclusiveTax;
exports.computeGst = computeGst;
exports.resolveRates = resolveRates;
exports.formatBillNumber = formatBillNumber;
exports.buildGstr1Rows = buildGstr1Rows;
exports.gstr1RowsToCsv = gstr1RowsToCsv;
exports.GST_SCHEMES = GST_SCHEMES;
exports.GSTR1_SECTIONS = GSTR1_SECTIONS;

void audit;
void events;
