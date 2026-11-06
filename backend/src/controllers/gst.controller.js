const {
  getTaxTemplatesDB,
  getTaxTemplateDB,
  saveTaxTemplateDB,
  deleteTaxTemplateDB,
  getHsnCodesDB,
  saveHsnCodeDB,
  deleteHsnCodeDB,
  getFiscalYearsDB,
  saveFiscalYearDB,
  getCurrentFiscalYearDB,
  getBillSeriesDB,
  saveBillSeriesDB,
  nextBillNumberDB,
  buildGstr1ExportDB,
  saveGstExportDB,
  listGstExportsDB,
  computeGst,
  buildGstr1Rows,
  gstr1RowsToCsv,
  formatBillNumber,
} = require("../services/gst.service");
const { AppError } = require("../utils/errors");

/* --- tax templates ---------------------------------------------------- */

exports.getTaxTemplates = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getTaxTemplatesDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getTaxTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getTaxTemplateDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveTaxTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveTaxTemplateDB(tenantId, req.body);
    const data = await getTaxTemplateDB(tenantId, id);
    return res.status(200).json({ success: true, id, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteTaxTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteTaxTemplateDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- HSN codes -------------------------------------------------------- */

exports.getHsnCodes = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getHsnCodesDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveHsnCode = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveHsnCodeDB(tenantId, req.body);
    return res.status(200).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.deleteHsnCode = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await deleteHsnCodeDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- fiscal years ----------------------------------------------------- */

exports.getFiscalYears = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getFiscalYearsDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveFiscalYear = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveFiscalYearDB(tenantId, req.body);
    return res.status(200).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.getCurrentFiscalYear = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getCurrentFiscalYearDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- bill series ------------------------------------------------------ */

exports.getBillSeries = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await getBillSeriesDB(
      tenantId,
      req.query.outlet_id ? Number(req.query.outlet_id) : null
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveBillSeries = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveBillSeriesDB(tenantId, req.body);
    return res.status(200).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Allocate the next invoice number of a bill series.
 */
exports.nextBillNumber = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { series_code = "INV", outlet_id = null, financial_year = null, padding = 6 } =
      req.body || {};

    const data = await nextBillNumberDB(tenantId, series_code, {
      outletId: outlet_id ? Number(outlet_id) : null,
      financialYear: financial_year,
      padding: Number(padding) || 6,
    });

    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Format a bill number without consuming a sequence (helper / preview).
 */
exports.formatBillNumber = async (req, res) => {
  try {
    const data = formatBillNumber({
      prefix: req.query.prefix || "",
      series_code: req.query.series_code || "INV",
      financial_year: req.query.financial_year || "",
      sequence: Number(req.query.sequence) || 1,
      padding: Number(req.query.padding) || 6,
    });
    return res.status(200).json({ success: true, data: { number: data } });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* --- GSTR-1 ----------------------------------------------------------- */

exports.buildGstr1 = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { from, to, financial_year = null, outlet_id = null, format = "json" } =
      req.query || {};

    const result = await buildGstr1ExportDB(tenantId, {
      from: from || null,
      to: to || null,
      financial_year,
      outlet_id: outlet_id ? Number(outlet_id) : null,
    });

    if (String(format).toLowerCase() === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="gstr1-${result.financial_year}.csv"`
      );
      return res.status(200).send(result.csv);
    }

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.listGstExports = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await listGstExportsDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.saveGstExport = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await saveGstExportDB(tenantId, {
      ...req.body,
      generated_by: req.user.username,
    });
    return res.status(201).json({ success: true, id });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Pure GST calculator (no database) — used by the preview screens and tests.
 */
exports.computeGst = async (req, res) => {
  try {
    const { lines = [], taxTemplate = null, inclusive = false, inter_state = false, scheme = "regular" } =
      req.body || {};
    const data = computeGst(lines, {
      taxTemplate,
      inclusive,
      interState: inter_state,
      scheme,
      compositionRate: req.body?.composition_rate ?? null,
      operatorSupplyLineIds: req.body?.operator_supply_line_ids || [],
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.buildGstr1Rows = async (req, res) => {
  try {
    const rows = buildGstr1Rows(req.body || {});
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

exports.gstr1Csv = async (req, res) => {
  try {
    const rows = req.body?.rows || [];
    const csv = gstr1RowsToCsv(rows);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="gstr1.csv"');
    return res.status(200).send(csv);
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
