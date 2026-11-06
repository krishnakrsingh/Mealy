/**
 * Accountant hand-off pack (feature 10.14).
 *
 * An accountant does not want one CSV per menu; they want the month's books in
 * one archive: sales, invoices, tax, payments, expenses and the finance
 * statements. This module composes the existing report engine into a single
 * ZIP (or a single CSV index when the archive is not wanted) and records the
 * export in the audit log.
 */

const { AppError } = require("../utils/errors");
const exportEngine = require("./export_engine.service");

/**
 * The reports every accountant pack contains. `key` becomes the file name, so
 * the order here is the order of the files inside the archive.
 */
const PACK_REPORTS = [
  { key: "01-sales-summary", reportId: "sales-summary" },
  { key: "02-invoice-register", reportId: "invoice-register" },
  { key: "03-gst-summary", reportId: "gst-summary" },
  { key: "04-tax-summary", reportId: "tax-summary" },
  { key: "05-payment-method-summary", reportId: "payment-method-summary" },
  { key: "06-expense-report", reportId: "expense-report" },
  { key: "07-profit-loss", reportId: "profit-loss" },
  { key: "08-trial-balance", reportId: "trial-balance" },
];

const PACK_FORMATS = ["zip", "csv"];

/** ISO date (YYYY-MM-DD) or null. */
function normaliseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** The default range: the current calendar month. */
function defaultRange(now = new Date()) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

/** Resolve and validate the pack range. */
function resolveRange(from, to, now = new Date()) {
  const fallback = defaultRange(now);
  const start = normaliseDate(from) || fallback.from;
  const end = normaliseDate(to) || fallback.to;
  if (start > end) {
    throw AppError.badRequest("INVALID_DATE_RANGE", "The start date must be on or before the end date");
  }
  return { from: start, to: end };
}

/** A safe file name for the pack. */
function packFilename(range) {
  return `accountant-pack-${range.from}-to-${range.to}`;
}

/** A one-line index of what the pack contains (also the CSV fallback body). */
function buildIndexCsv(range, entries) {
  const lines = [`Accountant pack ${range.from} to ${range.to}`, ""];
  lines.push("file,report,rows");
  for (const entry of entries) {
    lines.push(`${exportEngine.csvCell(entry.name)},${exportEngine.csvCell(entry.reportId)},${entry.rowCount}`);
  }
  return lines.join("\r\n") + "\r\n";
}

/**
 * Build the pack.
 *
 * @param {object} input { tenantId, from, to, format }
 * @returns {Promise<{filename:string, contentType:string, body:Buffer|string, files:Array}>}
 */
async function buildAccountantPack(input = {}) {
  const format = String(input.format || "zip").toLowerCase();
  if (!PACK_FORMATS.includes(format)) {
    throw AppError.badRequest("INVALID_EXPORT_FORMAT", "The accountant pack must be zip or csv");
  }
  const range = resolveRange(input.from, input.to);

  const entries = [];
  for (const report of PACK_REPORTS) {
    const result = await exportEngine.exportReport({
      tenantId: input.tenantId,
      reportId: report.reportId,
      type: input.type || "custom",
      from: range.from,
      to: range.to,
      format: "csv",
    });
    entries.push({
      name: `${report.key}.csv`,
      reportId: report.reportId,
      rowCount: result.rowCount,
      data: result.body,
    });
  }

  const base = packFilename(range);
  if (format === "csv") {
    return {
      filename: `${base}-index.csv`,
      contentType: "text/csv; charset=utf-8",
      body: buildIndexCsv(range, entries),
      files: entries.map(({ name, reportId, rowCount }) => ({ name, reportId, rowCount })),
    };
  }

  return {
    filename: `${base}.zip`,
    contentType: "application/zip",
    body: exportEngine.buildZip(entries),
    files: entries.map(({ name, reportId, rowCount }) => ({ name, reportId, rowCount })),
  };
}

module.exports = {
  PACK_REPORTS,
  PACK_FORMATS,
  normaliseDate,
  defaultRange,
  resolveRange,
  packFilename,
  buildIndexCsv,
  buildAccountantPack,
};
