/**
 * Export engine.
 *
 * Exports any registered entity (or a report) as CSV or XLSX, with an optional
 * date filter. Large sets are produced in batches so the whole table never
 * has to sit in memory at once, and the CSV body can be streamed straight to
 * the response.
 *
 * The XLSX writer is dependency free: an XLSX file is a ZIP of XML parts, and
 * both the ZIP container and the spreadsheet parts are produced here.
 */

"use strict";

const { AppError } = require("../utils/errors");
const { query } = require("../db/pool");
const { getEntity, listEntities } = require("./import_config.service");
const { getReportByIdDB } = require("./reports.service");

/** How many rows are read per batch. */
const BATCH_SIZE = 500;

/** The formats the engine can produce. */
const EXPORT_FORMATS = ["csv", "xlsx"];

/* -------------------------------------------------------------------------- */
/* Plan                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * A safe integer for a LIMIT / OFFSET clause.
 * @param {*} value
 * @param {number} fallback
 * @param {number} max
 * @returns {number}
 */
function safeInt(value, fallback, max) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  if (rounded < 0) return 0;
  return Math.min(rounded, max);
}

/**
 * Build the export plan of an entity: the columns, the SQL and the params.
 *
 * @param {string} entityKey
 * @param {{from?: string, to?: string, columns?: string[]}} [filters]
 * @returns {{entity: object, columns: object[], sql: string, params: Array}}
 */
function buildExportPlan(entityKey, filters = {}) {
  const entity = getEntity(entityKey);

  let columns = entity.columns;
  if (Array.isArray(filters.columns) && filters.columns.length) {
    const wanted = new Set(filters.columns);
    columns = entity.columns.filter((column) => wanted.has(column.field));
    if (!columns.length) {
      throw AppError.badRequest("INVALID_EXPORT_COLUMNS", "None of the requested columns exist.");
    }
  }

  const where = [];
  const params = [];

  const dateColumn =
    entity.dateColumn || (entity.columns.find((column) => column.column === "created_at") || {}).column;
  if (dateColumn && filters.from) {
    where.push(`${dateColumn} >= ?`);
    params.push(filters.from);
  }
  if (dateColumn && filters.to) {
    where.push(`${dateColumn} <= ?`);
    params.push(filters.to);
  }

  const orderBy = entity.orderBy ? " ORDER BY " + entity.orderBy + " ASC" : "";
  const selected = columns.map((column) => column.column).join(", ");

  const sql =
    "SELECT " +
    selected +
    " FROM " +
    entity.table +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    orderBy;

  return { entity, columns, sql, params, where, dateColumn };
}

/**
 * Build the export plan with the tenant bound.
 * @param {number} tenantId
 * @param {string} entityKey
 * @param {object} [filters]
 * @returns {object}
 */
function buildTenantExportPlan(tenantId, entityKey, filters = {}) {
  const plan = buildExportPlan(entityKey, filters);
  plan.where = ["tenant_id = ?"].concat(plan.where);
  plan.params = [tenantId].concat(plan.params);
  plan.sql =
    "SELECT " +
    plan.columns.map((column) => column.column).join(", ") +
    " FROM " +
    plan.entity.table +
    " WHERE " +
    plan.where.join(" AND ") +
    (plan.entity.orderBy ? " ORDER BY " + plan.entity.orderBy + " ASC" : "");
  return plan;
}

/* -------------------------------------------------------------------------- */
/* Rows                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Iterate over the rows of an export in batches.
 *
 * @param {number} tenantId
 * @param {string} entityKey
 * @param {object} [filters]
 * @returns {AsyncGenerator<object[]>}
 */
async function* iterateExportRows(tenantId, entityKey, filters = {}) {
  const plan = buildTenantExportPlan(tenantId, entityKey, filters);
  const limit = BATCH_SIZE;
  let offset = 0;

  for (;;) {
    const sql = plan.sql + " LIMIT " + limit + " OFFSET " + offset;
    const rows = await query(sql, plan.params);
    if (!rows || !rows.length) break;

    yield rows;

    if (rows.length < limit) break;
    offset += limit;
  }
}

/**
 * Replace the foreign keys of the rows by their human readable label.
 *
 * @param {number} tenantId
 * @param {object} entity
 * @param {object[]} rows
 * @returns {Promise<object[]>}
 */
async function resolveRefLabels(tenantId, entity, rows) {
  if (!rows.length) return rows;

  for (const column of entity.columns) {
    if (column.type !== "ref" || !column.ref) continue;

    const values = new Set();
    for (const row of rows) {
      const value = row[column.column];
      if (value !== null && value !== undefined && value !== "") values.add(value);
    }
    if (!values.size) continue;

    const target = getEntity(column.ref.entity);
    const ids = [...values];
    const placeholders = ids.map(() => "?").join(", ");
    const labelRows = await query(
      "SELECT id, " + target.labelColumn + " AS label FROM " + target.table +
        " WHERE tenant_id = ? AND id IN (" + placeholders + ")",
      [tenantId, ...ids]
    );

    const map = new Map();
    for (const labelRow of labelRows) map.set(String(labelRow.id), labelRow.label);

    for (const row of rows) {
      const value = row[column.column];
      if (value === null || value === undefined || value === "") continue;
      const label = map.get(String(value));
      row[column.column] = label === undefined || label === null ? value : label;
    }
  }

  return rows;
}

/**
 * Read every row of an export, with the references resolved to labels.
 *
 * @param {number} tenantId
 * @param {string} entityKey
 * @param {object} [filters]
 * @returns {Promise<object[]>}
 */
async function readExportRows(tenantId, entityKey, filters = {}) {
  const entity = getEntity(entityKey);
  const out = [];
  for await (const batch of iterateExportRows(tenantId, entityKey, filters)) {
    out.push(...batch);
  }
  await resolveRefLabels(tenantId, entity, out);
  return out;
}

/* -------------------------------------------------------------------------- */
/* CSV                                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Escape a value for a CSV cell.
 * @param {*} value
 * @returns {string}
 */
function csvCell(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);
  // Neutralize spreadsheet formula injection: values beginning with these
  // characters are evaluated as formulas by Excel/Sheets when a CSV is opened.
  // A leading apostrophe forces the cell to be treated as literal text. Done
  // before CSV quoting so the guard stays inside the quoted cell.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = "'" + text;
  }
  if (/[",\n\r]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}

/**
 * Build a CSV document.
 * @param {{label: string, column: string}[]} columns
 * @param {object[]} rows
 * @returns {string}
 */
function buildCsv(columns, rows) {
  const lines = [columns.map((column) => csvCell(column.label)).join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => csvCell(row[column.column])).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

/* -------------------------------------------------------------------------- */
/* XLSX                                                                         */
/* -------------------------------------------------------------------------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c;
  }
  return table;
})();

/**
 * The CRC-32 of a buffer.
 * @param {Buffer} buffer
 * @returns {number}
 */
function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

/**
 * Build a ZIP archive (stored, no compression).
 * @param {Array<{name: string, data: Buffer}>} entries
 * @returns {Buffer}
 */
function buildZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), "utf8");
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, name, data);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0, 14);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);

    central.push(header, name);
    offset += local.length + name.length + data.length;
  }

  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuffer, end]);
}

/**
 * The spreadsheet column letters of a zero based index.
 * @param {number} index
 * @returns {string}
 */
function columnLetters(index) {
  let value = index + 1;
  let letters = "";
  while (value > 0) {
    const rest = (value - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

/**
 * Escape a value for XML.
 * @param {string} value
 * @returns {string}
 */
function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Build a spreadsheet cell.
 * @param {*} value
 * @param {number} columnIndex
 * @param {number} rowIndex
 * @param {boolean} [header]
 * @returns {string}
 */
function sheetCell(value, columnIndex, rowIndex, header) {
  const reference = columnLetters(columnIndex) + rowIndex;
  const style = header ? ' s="1"' : "";

  if (typeof value === "number" && Number.isFinite(value)) {
    return `<c r="${reference}"${style}><v>${value}</v></c>`;
  }

  const text = value === null || value === undefined ? "" : String(value);
  return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
}

/**
 * Build a minimal but valid XLSX workbook.
 *
 * @param {string} sheetName
 * @param {{label: string, column: string}[]} columns
 * @param {object[]} rows
 * @returns {Buffer}
 */
function buildXlsx(sheetName, columns, rows) {
  const safeName = String(sheetName || "Sheet1").replace(/[\\/?*[\]:]/g, "").slice(0, 31) || "Sheet1";

  const sheetRows = [];
  sheetRows.push(
    `<row r="1">${columns
      .map((column, index) => sheetCell(column.label, index, 1, true))
      .join("")}</row>`
  );

  rows.forEach((row, rowIndex) => {
    const rowNumber = rowIndex + 2;
    sheetRows.push(
      `<row r="${rowNumber}">${columns
        .map((column, index) => sheetCell(row[column.column], index, rowNumber, false))
        .join("")}</row>`
    );
  });

  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${sheetRows.join("")}</sheetData></worksheet>`;

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${xmlEscape(safeName)}" sheetId="1" r:id="rId1"/></sheets>` +
    "</workbook>";

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>";

  return buildZip([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbook, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels, "utf8") },
    { name: "xl/styles.xml", data: Buffer.from(styles, "utf8") },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheet, "utf8") },
  ]);
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The entities that can be exported.
 * @returns {object[]}
 */
function listExportableEntities() {
  return listEntities().map((entity) => ({
    key: entity.key,
    label: entity.label,
    description: entity.description,
    columns: entity.columns.map((column) => ({
      field: column.field,
      label: column.label,
      type: column.type,
      required: Boolean(column.required),
    })),
    dateColumn: entity.dateColumn || null,
  }));
}

/**
 * Export an entity.
 *
 * @param {{tenantId: number, entityKey: string, format?: string, from?: string, to?: string, columns?: string[]}} input
 * @returns {Promise<{filename: string, contentType: string, body: string|Buffer, rowCount: number}>}
 */
async function exportEntity(input) {
  const format = String(input.format || "csv").toLowerCase();
  if (!EXPORT_FORMATS.includes(format)) {
    throw AppError.badRequest("INVALID_EXPORT_FORMAT", "The export format must be csv or xlsx.");
  }

  const entity = getEntity(input.entityKey);
  const filters = { from: input.from, to: input.to, columns: input.columns };
  const rows = await readExportRows(input.tenantId, entity.key, filters);

  const stamp = new Date().toISOString().slice(0, 10);
  const base = entity.key.replace(/_/g, "-") + "-" + stamp;

  if (format === "xlsx") {
    return {
      filename: `${base}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: buildXlsx(entity.label, entity.columns, rows),
      rowCount: rows.length,
    };
  }

  return {
    filename: `${base}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: buildCsv(entity.columns, rows),
    rowCount: rows.length,
  };
}

/**
 * Stream an entity as CSV, chunk by chunk.
 *
 * @param {{tenantId: number, entityKey: string, from?: string, to?: string, onChunk: (chunk: string) => void}} input
 * @returns {Promise<number>} the number of rows written
 */
async function streamEntityCsv(input) {
  const entity = getEntity(input.entityKey);
  const filters = { from: input.from, to: input.to };

  input.onChunk(entity.columns.map((column) => csvCell(column.label)).join(",") + "\r\n");

  let written = 0;
  for await (const batch of iterateExportRows(input.tenantId, entity.key, filters)) {
    await resolveRefLabels(input.tenantId, entity, batch);
    const lines = batch.map((row) =>
      entity.columns.map((column) => csvCell(row[column.column])).join(",")
    );
    input.onChunk(lines.join("\r\n") + "\r\n");
    written += batch.length;
  }

  return written;
}

/**
 * Export a report.
 *
 * @param {{tenantId: number, reportId: string, type?: string, from?: string, to?: string, format?: string}} input
 * @returns {Promise<{filename: string, contentType: string, body: string|Buffer, rowCount: number}>}
 */
async function exportReport(input) {
  const format = String(input.format || "csv").toLowerCase();
  if (!EXPORT_FORMATS.includes(format)) {
    throw AppError.badRequest("INVALID_EXPORT_FORMAT", "The export format must be csv or xlsx.");
  }

  const report = await getReportByIdDB(
    input.reportId,
    input.type || "custom",
    input.from || null,
    input.to || null,
    input.tenantId
  );

  const tables = report && Array.isArray(report.tables) ? report.tables : [];
  const stamp = new Date().toISOString().slice(0, 10);
  const base = String(input.reportId).replace(/[^a-z0-9-]/gi, "-") + "-" + stamp;

  if (format === "xlsx") {
    const columns = tables.length ? tables[0].columns.map((column) => ({ label: column.label, column: column.key })) : [];
    const rows = tables.length
      ? tables[0].rows.map((row) => {
          const out = {};
          for (const column of tables[0].columns) out[column.key] = row[column.key];
          return out;
        })
      : [];
    return {
      filename: `${base}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: buildXlsx(report && report.title ? report.title : "Report", columns, rows),
      rowCount: rows.length,
    };
  }

  const lines = [];
  if (report && report.title) lines.push(csvCell(report.title));
  lines.push("");

  for (const table of tables) {
    lines.push(csvCell(table.title));
    lines.push(table.columns.map((column) => csvCell(column.label)).join(","));
    for (const row of table.rows || []) {
      lines.push(table.columns.map((column) => csvCell(row[column.key])).join(","));
    }
    lines.push("");
  }

  return {
    filename: `${base}.csv`,
    contentType: "text/csv; charset=utf-8",
    body: lines.join("\r\n") + "\r\n",
    rowCount: lines.length,
  };
}

module.exports = {
  BATCH_SIZE,
  EXPORT_FORMATS,
  buildCsv,
  buildExportPlan,
  buildTenantExportPlan,
  buildXlsx,
  buildZip,
  columnLetters,
  crc32,
  csvCell,
  exportEntity,
  exportReport,
  iterateExportRows,
  listExportableEntities,
  readExportRows,
  resolveRefLabels,
  safeInt,
  streamEntityCsv,
};
