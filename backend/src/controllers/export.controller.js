/**
 * Export controller.
 *
 * The routes behind it:
 *   GET /exports/entities            the entities that can be exported
 *   GET /exports/report/:reportId    export a report
 *   GET /exports/:entity             export an entity (CSV or XLSX)
 *   GET /exports/:entity/stream      export an entity as a streamed CSV
 */

"use strict";

const { AppError } = require("../utils/errors");
const exportEngine = require("../services/export_engine.service");
const accountantExport = require("../services/accountant_export.service");
const audit = require("../services/audit.service");

/**
 * The entities that can be exported.
 */
exports.listEntities = async (req, res) => {
  try {
    return res.status(200).json({ success: true, data: exportEngine.listExportableEntities() });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The export entities could not be loaded.");
  }
};

/**
 * The filters of the query string.
 * @param {import('express').Request} req
 * @returns {object}
 */
function readFilters(req) {
  const filters = {};

  if (req.query.from) filters.from = req.query.from;
  if (req.query.to) filters.to = req.query.to;
  if (req.query.columns) {
    filters.columns = String(req.query.columns)
      .split(",")
      .map((column) => column.trim())
      .filter(Boolean);
  }

  return filters;
}

/**
 * A safe value for the Content-Disposition header.
 * @param {string} name
 * @returns {string}
 */
function dispositionName(name) {
  return String(name || "file").replace(/["\\\r\n]/g, "_");
}

/**
 * Export an entity.
 */
exports.exportEntity = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const format = String(req.query.format || "csv").toLowerCase();
    const filters = readFilters(req);

    const result = await exportEngine.exportEntity({
      tenantId,
      entityKey: req.params.entity,
      format,
      from: filters.from,
      to: filters.to,
      columns: filters.columns,
    });

    await audit.record(
      {
        action: audit.ACTIONS.EXPORT,
        entity: req.params.entity,
        entity_id: req.params.entity,
        summary: `Exported ${result.rowCount} row(s) of ${req.params.entity} as ${format}`,
        meta: { format, rows: result.rowCount, filters },
      },
      audit.contextFromRequest(req)
    );

    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    res.setHeader("X-Row-Count", String(result.rowCount));
    return res.status(200).send(result.body);
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The export could not be produced.");
  }
};

/**
 * Export an entity as a streamed CSV.
 */
exports.streamEntity = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const filters = readFilters(req);

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${dispositionName(req.params.entity)}-${new Date().toISOString().slice(0, 10)}.csv"`
    );

    const written = await exportEngine.streamEntityCsv({
      tenantId,
      entityKey: req.params.entity,
      from: filters.from,
      to: filters.to,
      onChunk: (chunk) => res.write(chunk),
    });

    res.end();

    await audit.record(
      {
        action: audit.ACTIONS.EXPORT,
        entity: req.params.entity,
        entity_id: req.params.entity,
        summary: `Streamed ${written} row(s) of ${req.params.entity} as csv`,
        meta: { format: "csv", rows: written, filters },
      },
      audit.contextFromRequest(req)
    );

    return undefined;
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The export could not be streamed.");
  }
};

/**
 * Export a report.
 */
exports.exportReport = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const format = String(req.query.format || "csv").toLowerCase();

    const result = await exportEngine.exportReport({
      tenantId,
      reportId: req.params.reportId,
      type: req.query.type || "custom",
      from: req.query.from,
      to: req.query.to,
      format,
    });

    await audit.record(
      {
        action: audit.ACTIONS.EXPORT,
        entity: "report",
        entity_id: req.params.reportId,
        summary: `Exported the report ${req.params.reportId} as ${format}`,
        meta: { format, filters: readFilters(req) },
      },
      audit.contextFromRequest(req)
    );

    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    return res.status(200).send(result.body);
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The report could not be exported.");
  }
};

/**
 * Export the accountant hand-off pack (feature 10.14).
 */
exports.exportAccountantPack = async (req, res) => {
  try {
    const result = await accountantExport.buildAccountantPack({
      tenantId: req.user.tenant_id,
      from: req.query.from,
      to: req.query.to,
      format: String(req.query.format || "zip").toLowerCase(),
    });

    await audit.record(
      {
        action: audit.ACTIONS.EXPORT,
        entity: "accountant_pack",
        entity_id: result.filename,
        summary: `Exported the accountant pack ${result.filename}`,
        meta: { files: result.files, from: req.query.from, to: req.query.to },
      },
      audit.contextFromRequest(req)
    );

    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    return res.status(200).send(result.body);
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "The accountant pack could not be produced.");
  }
};

/**
 * The reports an accountant pack contains.
 */
exports.accountantPackContents = (req, res) =>
  res.status(200).json({
    success: true,
    data: {
      reports: accountantExport.PACK_REPORTS,
      formats: accountantExport.PACK_FORMATS,
    },
  });

module.exports = {
  exportEntity: exports.exportEntity,
  exportReport: exports.exportReport,
  exportAccountantPack: exports.exportAccountantPack,
  accountantPackContents: exports.accountantPackContents,
  listEntities: exports.listEntities,
  readFilters,
  streamEntity: exports.streamEntity,
};
