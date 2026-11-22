// REFACTOR NOTE: 53KB god file. Extraction plan: extract the pure
// GST math/formatting helpers (computeGst et al.) into a sibling module
// and keep `exports.*` re-exports here so existing callers/tests are
// unaffected (pure-function extraction candidate — coverage first).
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

const { AppError } = require("../utils/errors");
const {
  isValidGstin, isB2bInvoice, generateIrn, formatBillNumber,
  buildGstr1Rows, validateGstr1Rows, computeGstr3bSummary, gstr1RowsToCsv,
  splitTaxHalfUp, extractInclusiveTax, computeGst, resolveRates,
  GST_SCHEMES, GSTR1_SECTIONS, isValidHsn, isValidSac, isValidIrn, validateHsnLines,
} = require("./gst/pure");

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
/* DB: IRN (e-invoicing)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Persist an IRN (requires migration spec: `invoices.irn VARCHAR(64) NULL
 * UNIQUE` + `KEY idx_invoices_irn (tenant_id, irn)`). When the column is not
 * yet migrated, the computed IRN is still returned with `persisted:false`.
 */
function isMissingColumnError(error) {
  return error && (error.code === "ER_BAD_FIELD_ERROR" || error.code === "ER_NO_SUCH_FIELD" || /unknown column/i.test(error.message || ""));
}

/**
 * (Re)generate + persist the IRN of one invoice. Only B2B invoices
 * (customer_gstin present & valid) get an IRN. Deterministic: regenerating
 * with unchanged fields yields the identical IRN.
 */
exports.regenerateInvoiceIrnDB = async (tenantId, invoiceId) => {
  const { queryOne, query } = pool();
  const invoice = await queryOne(
    `SELECT id, bill_number, business_date, created_at, total, customer_gstin, gstin
       FROM invoices WHERE id = ? AND tenant_id = ?`,
    [invoiceId, tenantId]
  );
  if (!invoice) throw AppError.notFound("INVOICE_NOT_FOUND", "Invoice not found");
  if (!isValidGstin(invoice.customer_gstin)) {
    throw AppError.badRequest("NOT_B2B", "IRN is only issued for B2B invoices (customer_gstin present)");
  }
  const store = await queryOne(`SELECT gstin FROM store_details WHERE tenant_id = ?`, [tenantId]).catch(() => null);
  const supplierGstin = invoice.gstin || store?.gstin || "";
  if (!isValidGstin(supplierGstin)) {
    throw AppError.badRequest("SUPPLIER_GSTIN_MISSING", "Supplier GSTIN is required to generate an IRN");
  }
  const irn = generateIrn({
    invoice_number: invoice.bill_number,
    invoice_date: invoice.business_date || invoice.created_at,
    supplier_gstin: supplierGstin,
    recipient_gstin: invoice.customer_gstin,
    invoice_value: Number(invoice.total) || 0,
  });
  let persisted = false;
  try {
    await query(`UPDATE invoices SET irn = ? WHERE id = ? AND tenant_id = ?`, [irn, invoiceId, tenantId]);
    persisted = true;
  } catch (error) {
    if (!isMissingColumnError(error)) throw error;
  }
  return { invoice_id: invoiceId, irn, persisted, invoice_number: invoice.bill_number };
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
    filters.push("(i.business_date >= ? OR (i.business_date IS NULL AND DATE(i.created_at) >= ?))");
    params.push(from, from);
  }
  if (to) {
    filters.push("(i.business_date <= ? OR (i.business_date IS NULL AND DATE(i.created_at) <= ?))");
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
       LEFT JOIN order_items oi ON oi.invoice_id = i.id AND oi.tenant_id = i.tenant_id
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
    const taxTotal = Math.round((Number(inv.tax_total) || 0) * 100);
    const taxable = Math.round((Number(inv.sub_total) || 0) * 100) - Math.round((Number(inv.discount_total) || 0) * 100);
    const interState = Boolean(inv.place_of_supply_state && store?.state_code &&
      String(inv.place_of_supply_state) !== String(store.state_code));
    const b2b = isB2bInvoice(inv);

    return {
      id: inv.id,
      number: inv.bill_number,
      invoice_number: inv.bill_number,
      date: inv.business_date || inv.created_at,
      invoice_date: inv.business_date || inv.created_at,
      invoice_type: b2b ? "B2B" : "B2C",
      customer_gstin: inv.customer_gstin || null,
      irn: inv.irn || null,
      type: b2b ? "B2B" : "B2CS",
      place_of_supply: inv.place_of_supply_state || store?.state_code || null,
      is_nil: lines.length > 0 && lines.every((l) => Number(l.tax_rate) === 0),
      is_non_gst: false,
      taxable_value: taxable,
      total: Math.round((Number(inv.total) || 0) * 100),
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
    validation: validateGstr1Rows(rows),
    generated_at: new Date().toISOString(),
  };

  return exportRow;
};

/* -------------------------------------------------------------------------- */
/* DB: GSTR-3B                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * GSTR-3B summary from outward invoices (tax_total, split by place of supply)
 * and inward supplier invoices (tax_total, split 50/50 CGST/SGST — a documented
 * simplification until supplier interstate flags land). Money in minor units.
 */
exports.buildGstr3bExportDB = async (tenantId, options = {}) => {
  const { query } = pool();
  const { from = null, to = null } = options;
  const dateFilter = [];
  const dateParams = [];
  if (from) { dateFilter.push("COALESCE(i.business_date, DATE(i.created_at)) >= ?"); dateParams.push(from); }
  if (to) { dateFilter.push("COALESCE(i.business_date, DATE(i.created_at)) <= ?"); dateParams.push(to); }
  const where = dateFilter.length ? `AND ${dateFilter.join(" AND ")}` : "";

  const outwardRows = await query(
    `SELECT i.sub_total, i.tax_total, i.discount_total, i.place_of_supply_state
       FROM invoices i WHERE i.tenant_id = ? AND i.is_credit_note = 0 ${where}`,
    [tenantId, ...dateParams]
  );
  const store = await query(`SELECT state_code FROM store_details WHERE tenant_id = ?`, [tenantId]).then((r) => r[0] || null).catch(() => null);
  const outward = (outwardRows || []).map((r) => {
    const taxable = Math.round((Number(r.sub_total) || 0) * 100) - Math.round((Number(r.discount_total) || 0) * 100);
    const tax = Math.round((Number(r.tax_total) || 0) * 100);
    const inter = Boolean(r.place_of_supply_state && store?.state_code && String(r.place_of_supply_state) !== String(store.state_code));
    return { taxable_minor: taxable, cgst_minor: inter ? 0 : Math.floor(tax / 2), sgst_minor: inter ? 0 : tax - Math.floor(tax / 2), igst_minor: inter ? tax : 0, cess_minor: 0 };
  });

  let inward = [];
  try {
    const inwardRows = await query(
      `SELECT sub_total, tax_total FROM supplier_invoices WHERE tenant_id = ? AND status <> 'cancelled'`,
      [tenantId]
    );
    inward = (inwardRows || []).map((r) => {
      const tax = Math.round((Number(r.tax_total) || 0) * 100);
      return { taxable_minor: Math.round((Number(r.sub_total) || 0) * 100), cgst_minor: Math.floor(tax / 2), sgst_minor: tax - Math.floor(tax / 2), igst_minor: 0, cess_minor: 0 };
    });
  } catch (error) {
    inward = []; // pre-015 DB or table missing: ITC treated as zero, never fatal
  }

  return { tenant_id: tenantId, from: from || null, to: to || null, summary: computeGstr3bSummary({ outward, inward }), generated_at: new Date().toISOString() };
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
/* Exports (facade: DB exports above + pure re-exports)                        */
/* -------------------------------------------------------------------------- */

Object.assign(exports, {
  splitTaxHalfUp, extractInclusiveTax, computeGst, resolveRates,
  formatBillNumber, buildGstr1Rows, gstr1RowsToCsv,
  GST_SCHEMES, GSTR1_SECTIONS, isValidGstin, isValidHsn, isValidSac,
  isB2bInvoice, generateIrn, isValidIrn, validateHsnLines,
  validateGstr1Rows, computeGstr3bSummary,
});

void audit;
void events;
