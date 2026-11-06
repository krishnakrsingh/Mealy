/**
 * Generic import engine.
 *
 * The pipeline is deliberately split into small, pure functions so it can be
 * tested without a database:
 *
 *   detect -> parse -> normalise -> validate -> resolve refs -> review -> import
 *
 * Everything before `import` is pure: it takes a source (a string, a parsed
 * table, a fake lookup) and returns a reviewable result. Only `applyImport`
 * touches the database, and even then only through a *store* abstraction, so
 * the same code runs against MySQL in production and against an in-memory
 * store in the tests.
 *
 * A file that contains a broken row does not abort the import: the good rows
 * are imported and the broken ones are reported with the field and the reason.
 */

"use strict";

const zlib = require("zlib");

const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const { query, withTransaction } = require("../db/pool");
const {
  autoMapHeaders,
  findColumn,
  getEntity,
  listEntities,
  normaliseHeader,
} = require("./import_config.service");

/** Maximum number of rows a single synchronous import may handle. */
const MAX_SYNC_ROWS = 5000;

/** Maximum number of rows stored inside an import job payload. */
const MAX_JOB_ROWS = 20000;

/* -------------------------------------------------------------------------- */
/* Step 1 — detect                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Detect the format of an uploaded file.
 *
 * @param {Buffer|string} content
 * @param {string} [fileName]
 * @returns {{format: "csv"|"tsv"|"xlsx", delimiter: string}}
 */
function detectFormat(content, fileName = "") {
  const name = String(fileName || "").toLowerCase();
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content || ""), "utf8");

  // A ZIP container — an XLSX file is a ZIP archive.
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    return { format: "xlsx", delimiter: "," };
  }

  if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    return { format: "xlsx", delimiter: "," };
  }

  if (name.endsWith(".tsv") || name.endsWith(".tab")) {
    return { format: "tsv", delimiter: "\t" };
  }

  const text = stripBom(buffer.toString("utf8"));
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const delimiter = sniffDelimiter(firstLine);

  return { format: delimiter === "\t" ? "tsv" : "csv", delimiter };
}

/**
 * Guess the delimiter of a header line.
 * @param {string} line
 * @returns {string}
 */
function sniffDelimiter(line) {
  const counts = [
    { delimiter: ",", count: countOutsideQuotes(line, ",") },
    { delimiter: "\t", count: countOutsideQuotes(line, "\t") },
    { delimiter: ";", count: countOutsideQuotes(line, ";") },
  ];
  counts.sort((a, b) => b.count - a.count);
  return counts[0].count > 0 ? counts[0].delimiter : ",";
}

/**
 * Count the occurrences of a character outside a quoted section.
 * @param {string} line
 * @param {string} char
 * @returns {number}
 */
function countOutsideQuotes(line, char) {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        i += 1;
        continue;
      }
      quoted = !quoted;
      continue;
    }
    if (!quoted && ch === char) count += 1;
  }
  return count;
}

/**
 * Remove a UTF-8 byte order mark.
 * @param {string} text
 * @returns {string}
 */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/* -------------------------------------------------------------------------- */
/* Step 2 — parse                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Parse a CSV / TSV document into a header row and data rows.
 *
 * @param {string} content
 * @param {string} [delimiter]
 * @returns {{headers: string[], rows: string[][]}}
 */
function parseDelimited(content, delimiter = ",") {
  const text = stripBom(String(content === undefined || content === null ? "" : content));
  const records = [];
  let record = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
          continue;
        }
        quoted = false;
        continue;
      }
      field += ch;
      continue;
    }

    if (ch === '"' && field === "") {
      quoted = true;
      continue;
    }

    if (ch === delimiter) {
      record.push(field);
      field = "";
      continue;
    }

    if (ch === "\r") continue;

    if (ch === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      continue;
    }

    field += ch;
  }

  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const cleaned = records.filter((row) => row.some((cell) => String(cell).trim() !== ""));

  if (!cleaned.length) return { headers: [], rows: [] };

  const headers = cleaned[0].map((header) => String(header).trim());
  const rows = cleaned.slice(1).map((row) => {
    const copy = row.slice(0, headers.length);
    while (copy.length < headers.length) copy.push("");
    return copy;
  });

  return { headers, rows };
}

/**
 * Parse an XLSX buffer into a header row and data rows.
 *
 * A minimal reader is used on purpose: the platform has no server-side
 * spreadsheet dependency, and an XLSX file is only a ZIP of XML parts.
 *
 * @param {Buffer} buffer
 * @returns {{headers: string[], rows: string[][]}}
 */
function parseXlsx(buffer) {
  const parts = readZip(buffer);
  const sharedStrings = parts["xl/sharedStrings.xml"]
    ? parseSharedStrings(parts["xl/sharedStrings.xml"].toString("utf8"))
    : [];

  const sheetName = Object.keys(parts)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort()[0];

  if (!sheetName) {
    throw AppError.badRequest("UNREADABLE_FILE", "The spreadsheet does not contain a sheet.");
  }

  return parseSheet(parts[sheetName].toString("utf8"), sharedStrings);
}

/**
 * Read the entries of a ZIP archive.
 * @param {Buffer} buffer
 * @returns {Object<string, Buffer>}
 */
function readZip(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd === -1) {
    throw AppError.badRequest("UNREADABLE_FILE", "The file is not a readable spreadsheet.");
  }

  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const parts = {};

  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) parts[name] = Buffer.from(data);
    else if (method === 8) parts[name] = zlib.inflateRawSync(data);

    offset += 46 + nameLength + extraLength + commentLength;
  }

  return parts;
}

/**
 * Locate the end-of-central-directory record of a ZIP archive.
 * @param {Buffer} buffer
 * @returns {number} the offset, or -1
 */
function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 66000);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

/**
 * Parse `xl/sharedStrings.xml`.
 * @param {string} xml
 * @returns {string[]}
 */
function parseSharedStrings(xml) {
  const out = [];
  const items = xml.match(/<si>[\s\S]*?<\/si>/g) || [];
  for (const item of items) {
    const parts = item.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
    out.push(
      parts
        .map((part) => decodeXml(part.replace(/<[^>]+>/g, "")))
        .join("")
    );
  }
  return out;
}

/**
 * Parse a worksheet into rows of cell values.
 * @param {string} xml
 * @param {string[]} sharedStrings
 * @returns {{headers: string[], rows: string[][]}}
 */
function parseSheet(xml, sharedStrings) {
  const rowMatches = xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) || [];
  const rows = [];

  for (const rowXml of rowMatches) {
    const cells = rowXml.match(/<c[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) || [];
    const values = [];

    for (const cellXml of cells) {
      const refMatch = cellXml.match(/\br="([A-Z]+)\d+"/);
      const columnIndex = refMatch ? columnIndexFromLetters(refMatch[1]) : values.length;
      const typeMatch = cellXml.match(/\bt="([^"]+)"/);
      const type = typeMatch ? typeMatch[1] : "n";

      let value = "";
      if (type === "inlineStr") {
        const textMatches = cellXml.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
        value = textMatches.map((t) => decodeXml(t.replace(/<[^>]+>/g, ""))).join("");
      } else {
        const valueMatch = cellXml.match(/<v>([\s\S]*?)<\/v>/);
        const raw = valueMatch ? decodeXml(valueMatch[1]) : "";
        if (type === "s") value = sharedStrings[Number(raw)] ?? "";
        else if (type === "b") value = raw === "1" ? "true" : "false";
        else value = raw;
      }

      while (values.length < columnIndex) values.push("");
      values[columnIndex] = value;
    }

    rows.push(values);
  }

  const cleaned = rows.filter((row) => row.some((cell) => String(cell).trim() !== ""));
  if (!cleaned.length) return { headers: [], rows: [] };

  const headers = cleaned[0].map((header) => String(header).trim());
  const data = cleaned.slice(1).map((row) => {
    const copy = row.slice(0, headers.length);
    while (copy.length < headers.length) copy.push("");
    return copy;
  });

  return { headers, rows };
}

/**
 * The zero-based column index of a spreadsheet cell reference.
 * @param {string} letters
 * @returns {number}
 */
function columnIndexFromLetters(letters) {
  let index = 0;
  for (const char of String(letters || "").toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

/**
 * Decode the XML entities of a cell value.
 * @param {string} value
 * @returns {string}
 */
function decodeXml(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/* -------------------------------------------------------------------------- */
/* Step 3 — normalise                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Normalise a single cell according to the column type.
 *
 * @param {*} raw
 * @param {object} column
 * @param {{currency?: string}} [options]
 * @returns {{value: *, error: string|null, warning: string|null}}
 */
function normaliseValue(raw, column, options = {}) {
  const currency = options.currency || "INR";
  const text = raw === undefined || raw === null ? "" : String(raw).trim();

  if (text === "") {
    return { value: column.type === "bool" ? column.default ?? null : null, error: null, warning: null };
  }

  switch (column.type) {
    case "string":
    case "text": {
      if (column.maxLength && text.length > column.maxLength) {
        return {
          value: text.slice(0, column.maxLength),
          error: null,
          warning: `was shortened to ${column.maxLength} characters`,
        };
      }
      return { value: text, error: null, warning: null };
    }

    case "email": {
      const value = text.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        return { value, error: "must be a valid e-mail address", warning: null };
      }
      return { value, error: null, warning: null };
    }

    case "phone": {
      const value = text.replace(/[\s\-().]/g, "");
      if (!/^\+?\d{4,20}$/.test(value)) {
        return { value, error: "must be a phone number", warning: null };
      }
      return { value, error: null, warning: null };
    }

    case "number": {
      const cleaned = text.replace(/,/g, "");
      const value = Number(cleaned);
      if (!Number.isFinite(value)) {
        return { value: null, error: "must be a number", warning: null };
      }
      if (column.min !== undefined && value < column.min) {
        return { value, error: `must be at least ${column.min}`, warning: null };
      }
      if (column.max !== undefined && value > column.max) {
        return { value, error: `must be at most ${column.max}`, warning: null };
      }
      return { value, error: null, warning: null };
    }

    case "money": {
      const cleaned = text.replace(/[,\s]/g, "");
      if (!/^-?\d*(\.\d*)?$/.test(cleaned) || cleaned === "" || cleaned === ".") {
        return { value: null, error: "must be an amount", warning: null };
      }
      const minor = money.toMinor(cleaned, currency);
      const value = money.toMajor(minor, currency);
      if (column.min !== undefined && value < column.min) {
        return { value, error: `must be at least ${column.min}`, warning: null };
      }
      if (column.max !== undefined && value > column.max) {
        return { value, error: `must be at most ${column.max}`, warning: null };
      }
      const decimals = cleaned.split(".")[1];
      const warning =
        decimals && decimals.length > 2 ? "was rounded to two decimals" : null;
      return { value, error: null, warning };
    }

    case "integer": {
      const cleaned = text.replace(/,/g, "");
      const value = Number(cleaned);
      if (!Number.isInteger(value)) {
        return { value: null, error: "must be a whole number", warning: null };
      }
      if (column.min !== undefined && value < column.min) {
        return { value, error: `must be at least ${column.min}`, warning: null };
      }
      if (column.max !== undefined && value > column.max) {
        return { value, error: `must be at most ${column.max}`, warning: null };
      }
      return { value, error: null, warning: null };
    }

    case "bool": {
      const lowered = text.toLowerCase();
      if (["true", "yes", "y", "1", "on"].includes(lowered)) return { value: true, error: null, warning: null };
      if (["false", "no", "n", "0", "off"].includes(lowered)) return { value: false, error: null, warning: null };
      return { value: null, error: "must be true or false", warning: null };
    }

    case "date": {
      const value = normaliseDate(text);
      if (!value) return { value: null, error: "must be a date (YYYY-MM-DD)", warning: null };
      return { value, error: null, warning: null };
    }

    case "datetime": {
      const value = normaliseDateTime(text);
      if (!value) return { value: null, error: "must be a date and time", warning: null };
      return { value, error: null, warning: null };
    }

    case "time": {
      const value = normaliseTime(text);
      if (!value) return { value: null, error: "must be a time (HH:MM)", warning: null };
      return { value, error: null, warning: null };
    }

    case "enum": {
      const options = column.options || [];
      const lowered = text.toLowerCase();
      const match = options.find((option) => String(option).toLowerCase() === lowered);
      if (!match) {
        return {
          value: null,
          error: `must be one of: ${options.join(", ")}`,
          warning: null,
        };
      }
      const warning = match !== text ? "was matched ignoring the case" : null;
      return { value: match, error: null, warning };
    }

    case "ref":
      return { value: text, error: null, warning: null };

    default:
      return { value: text, error: null, warning: null };
  }
}

/**
 * Normalise a date to `YYYY-MM-DD`.
 * @param {string} text
 * @returns {string|null}
 */
function normaliseDate(text) {
  const value = String(text || "").trim();

  const iso = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${pad(iso[2])}-${pad(iso[3])}`;
  }

  const dmy = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${pad(dmy[2])}-${pad(dmy[1])}`;
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
  }

  return null;
}

/**
 * Normalise a timestamp to `YYYY-MM-DD HH:MM:SS`.
 * @param {string} text
 * @returns {string|null}
 */
function normaliseDateTime(text) {
  const value = String(text || "").trim();

  const match = value.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (match) {
    return `${match[1]}-${pad(match[2])}-${pad(match[3])} ${pad(match[4] || "00")}:${match[5] || "00"}:${
      match[6] || "00"
    }`;
  }

  const dmy = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})[T ]?(\d{1,2})?:?(\d{2})?:?(\d{2})?/);
  if (dmy) {
    return `${dmy[3]}-${pad(dmy[2])}-${pad(dmy[1])} ${pad(dmy[4] || "00")}:${pad(dmy[5] || "00")}:${
      dmy[6] || "00"
    }`;
  }

  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(
      parsed.getHours()
    )}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`;
  }

  return null;
}

/**
 * Normalise a time to `HH:MM:SS`.
 * @param {string} text
 * @returns {string|null}
 */
function normaliseTime(text) {
  const value = String(text || "").trim();
  const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Left-pad a number with a zero.
 * @param {number|string} value
 * @returns {string}
 */
function pad(value) {
  return String(value).padStart(2, "0");
}

/* -------------------------------------------------------------------------- */
/* Step 4 — validate                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Validate a normalised row against the entity definition.
 *
 * @param {Object<string, *>} values
 * @param {object} entity
 * @returns {{errors: Array<{field: string, message: string}>, warnings: Array<{field: string, message: string}>}}
 */
function validateRow(values, entity) {
  const errors = [];
  const warnings = [];

  for (const column of entity.columns) {
    if (column.readOnly) continue;

    const value = values[column.field];

    if (value === null || value === undefined || value === "") {
      if (column.required) {
        errors.push({ field: column.field, message: `${column.label} is required` });
      }
      continue;
    }

    if (column.maxLength && String(value).length > column.maxLength) {
      errors.push({
        field: column.field,
        message: `${column.label} must be at most ${column.maxLength} characters`,
      });
    }

    if (column.type === "enum" && column.options && !column.options.includes(value)) {
      errors.push({
        field: column.field,
        message: `${column.label} must be one of: ${column.options.join(", ")}`,
      });
    }
  }

  return { errors, warnings };
}

/* -------------------------------------------------------------------------- */
/* Step 5 — resolve references                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Resolve the foreign keys of a row.
 *
 * @param {Object<string, *>} values the normalised values (mutated copy)
 * @param {object} entity
 * @param {(request: object) => Promise<{id: *}|null>} lookup
 * @returns {Promise<{values: Object<string, *>, labels: Object<string, string>, errors: Array}>}
 */
async function resolveRowRefs(values, entity, lookup) {
  const resolved = { ...values };
  const labels = {};
  const errors = [];

  for (const column of entity.columns) {
    if (column.type !== "ref" || !column.ref) continue;

    const raw = resolved[column.field];
    if (raw === null || raw === undefined || raw === "") {
      if (column.required) {
        errors.push({ field: column.field, message: `${column.label} is required` });
      }
      continue;
    }

    // A value that is already numeric is taken as an id.
    if (typeof raw === "number") {
      labels[column.field] = String(raw);
      continue;
    }

    const scope = {};
    for (const [targetColumn, rowField] of Object.entries(column.ref.scope || {})) {
      const scopeValue = resolved[rowField];
      if (scopeValue === null || scopeValue === undefined || scopeValue === "") {
        errors.push({
          field: column.field,
          message: `${column.label} needs "${rowField}" to be resolved first`,
        });
        continue;
      }
      scope[targetColumn] = scopeValue;
    }
    if (errors.length) continue;

    const found = await lookup({
      entity: column.ref.entity,
      matchColumns: column.ref.matchColumns,
      scope,
      value: String(raw),
      values: resolved,
    });

    if (!found || found.id === undefined || found.id === null) {
      errors.push({
        field: column.field,
        message: `${column.label} "${raw}" was not found`,
      });
      continue;
    }

    labels[column.field] = String(raw);
    resolved[column.field] = found.id;
  }

  return { values: resolved, labels, errors };
}

/* -------------------------------------------------------------------------- */
/* Step 6 — review                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Normalise a mapping so it always maps a file header to an entity field.
 * @param {Object<string, string>} mapping
 * @param {object} entity
 * @returns {Object<string, string>}
 */
function normaliseMapping(mapping, entity) {
  const out = {};
  const fields = new Set(entity.columns.map((column) => column.field));

  for (const [key, value] of Object.entries(mapping || {})) {
    if (fields.has(key) && !fields.has(value)) {
      // The mapping is { field: header } — invert it.
      out[value] = key;
    } else {
      out[key] = value;
    }
  }

  return out;
}

/**
 * Build the review of a file: one entry per row with its status.
 *
 * @param {{entity: object|string, mapping?: object, headers: string[], rows: string[][], lookup?: Function, currency?: string}} input
 * @returns {Promise<{entity: object, mapping: object, rows: object[], summary: object}>}
 */
async function reviewRows(input) {
  const entity = typeof input.entity === "string" ? getEntity(input.entity) : input.entity;
  const mapping = normaliseMapping(input.mapping || {}, entity);
  const headers = input.headers || [];
  const rows = input.rows || [];
  const currency = input.currency || "INR";
  const lookup = input.lookup || (async () => null);

  const reviewed = [];

  for (let index = 0; index < rows.length; index += 1) {
    const rawRow = rows[index] || [];
    const raw = {};
    headers.forEach((header, columnIndex) => {
      raw[header] = rawRow[columnIndex] === undefined ? "" : rawRow[columnIndex];
    });

    const values = {};
    const errors = [];
    const warnings = [];

    for (const column of entity.columns) {
      if (column.readOnly) continue;

      const header = Object.keys(mapping).find((key) => mapping[key] === column.field);
      if (!header) continue;

      const rawValue = raw[header];
      const result = normaliseValue(rawValue, column, { currency });

      if (result.error) {
        errors.push({ field: column.field, message: `${column.label} ${result.error}` });
      } else {
        values[column.field] = result.value;
      }

      if (result.warning) {
        warnings.push({ field: column.field, message: `${column.label} ${result.warning}` });
      }
    }

    const validation = validateRow(values, entity);
    errors.push(...validation.errors);
    warnings.push(...validation.warnings);

    let labels = {};
    let resolved = values;

    if (!errors.length) {
      const resolution = await resolveRowRefs(values, entity, lookup);
      resolved = resolution.values;
      labels = resolution.labels;
      errors.push(...resolution.errors);
    }

    reviewed.push({
      index: index + 1,
      status: errors.length ? "error" : warnings.length ? "warning" : "valid",
      values: resolved,
      labels,
      errors,
      warnings,
      raw,
    });
  }

  const summary = {
    total: reviewed.length,
    valid: reviewed.filter((row) => row.status === "valid").length,
    warnings: reviewed.filter((row) => row.status === "warning").length,
    errors: reviewed.filter((row) => row.status === "error").length,
    importable: reviewed.filter((row) => row.status !== "error").length,
  };

  return { entity, mapping, rows: reviewed, summary };
}

/* -------------------------------------------------------------------------- */
/* Step 7 — import                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The database columns a row writes, with the money converted at the boundary.
 *
 * @param {object} entity
 * @param {Object<string, *>} values
 * @param {{currency?: string}} [options]
 * @returns {Object<string, *>}
 */
function toPersistenceValues(entity, values, options = {}) {
  const currency = options.currency || "INR";
  const out = {};

  for (const column of entity.columns) {
    if (column.readOnly) continue;
    const value = values[column.field];
    if (value === undefined) continue;
    if (column.type === "money") {
      const minor = money.toMinor(Number(value) || 0, currency);
      out[column.column] = money.toMajor(minor, currency);
      continue;
    }
    out[column.column] = value;
  }

  return out;
}

/**
 * The business key of a row.
 * @param {object} entity
 * @param {Object<string, *>} values
 * @returns {Object<string, *>}
 */
function keyValues(entity, values) {
  const out = {};
  for (const field of entity.upsertKey || []) {
    const column = findColumn(entity, field);
    if (!column) continue;
    out[column.column] = values[field];
  }
  return out;
}

/**
 * Import the reviewed rows.
 *
 * The store abstracts the persistence so the same code runs against MySQL and
 * against the in-memory store of the tests.
 *
 * @param {{tenantId: number, entity: object|string, rows: object[], mode: string, store: object, currency?: string, dryRun?: boolean}} input
 * @returns {Promise<{created: number, updated: number, skipped: number, failed: number, results: object[]}>}
 */
async function applyImport(input) {
  const entity = typeof input.entity === "string" ? getEntity(input.entity) : input.entity;
  const mode = ["create", "update", "upsert"].includes(input.mode) ? input.mode : "upsert";
  const store = input.store;
  const currency = input.currency || "INR";
  const dryRun = Boolean(input.dryRun);

  if (!store) {
    throw AppError.internal("IMPORT_STORE_MISSING", "The import engine needs a store.");
  }

  const results = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of input.rows || []) {
    if (row.status === "error") {
      failed += 1;
      results.push({
        index: row.index,
        action: "failed",
        reason: row.errors.map((error) => error.message).join("; "),
        errors: row.errors,
      });
      continue;
    }

    const values = toPersistenceValues(entity, row.values, { currency });
    const key = keyValues(entity, row.values);

    const missingKey = Object.keys(key).some((column) => key[column] === null || key[column] === undefined);
    if (missingKey) {
      failed += 1;
      results.push({
        index: row.index,
        action: "failed",
        reason: "the business key of the row is incomplete",
      });
      continue;
    }

    if (dryRun) {
      const existing = await store.findByKey(entity, key);
      results.push({
        index: row.index,
        action: existing ? "would-update" : "would-create",
        key,
      });
      continue;
    }

    try {
      const existing = await store.findByKey(entity, key);

      if (mode === "create" && existing) {
        skipped += 1;
        results.push({ index: row.index, action: "skipped", reason: "the row already exists" });
        continue;
      }

      if (mode === "update" && !existing) {
        skipped += 1;
        results.push({ index: row.index, action: "skipped", reason: "no matching row to update" });
        continue;
      }

      if (existing) {
        await store.update(entity, key, values);
        updated += 1;
        results.push({ index: row.index, action: "updated", key });
        continue;
      }

      const inserted = await store.insert(entity, values);
      created += 1;
      results.push({ index: row.index, action: "created", id: inserted ? inserted.id : null, key });
    } catch (error) {
      failed += 1;
      results.push({
        index: row.index,
        action: "failed",
        reason: error.message,
      });
    }
  }

  return { created, updated, skipped, failed, results, mode };
}

/* -------------------------------------------------------------------------- */
/* Stores                                                                       */
/* -------------------------------------------------------------------------- */

/** A SQL identifier must never come from a request. */
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Validate a SQL identifier.
 * @param {string} name
 * @returns {string}
 */
function identifier(name) {
  const value = String(name || "");
  if (!IDENTIFIER_RE.test(value)) {
    throw AppError.internal("INVALID_IDENTIFIER", `"${value}" is not a valid SQL identifier.`);
  }
  return value;
}

/**
 * A store backed by MySQL.
 *
 * @param {{tenantId: number, currency?: string, connection?: object}} options
 * @returns {object} the store interface
 */
function createSqlStore(options = {}) {
  const tenantId = options.tenantId;

  /**
   * Run a statement on the shared pool or on the given connection.
   * @param {string} sql
   * @param {Array} params
   * @returns {Promise<any>}
   */
  const run = async (sql, params) => {
    if (options.connection) {
      const [rows] = await options.connection.query(sql, params);
      return rows;
    }
    return query(sql, params);
  };

  return {
    async findByKey(entity, key) {
      const where = ["tenant_id = ?"];
      const params = [tenantId];
      for (const column of Object.keys(key)) {
        where.push(`${identifier(column)} = ?`);
        params.push(key[column]);
      }
      const sql =
        "SELECT * FROM " + identifier(entity.table) + " WHERE " + where.join(" AND ") + " LIMIT 1";
      const rows = await run(sql, params);
      return rows && rows.length ? rows[0] : null;
    },

    async insert(entity, values) {
      const columns = Object.keys(values);
      const placeholders = columns.map(() => "?").join(", ");
      const params = columns.map((column) => values[column]);
      params.push(tenantId);

      const sql =
        "INSERT INTO " +
        identifier(entity.table) +
        " (" +
        columns.map(identifier).join(", ") +
        ", tenant_id) VALUES (" +
        placeholders +
        ", ?)";

      const result = await run(sql, params);
      return { id: result && result.insertId ? result.insertId : null };
    },

    async update(entity, key, values) {
      const columns = Object.keys(values);
      const sets = columns.map((column) => identifier(column) + " = ?").join(", ");
      const params = columns.map((column) => values[column]);
      const where = ["tenant_id = ?"];
      params.push(tenantId);
      for (const column of Object.keys(key)) {
        where.push(`${identifier(column)} = ?`);
        params.push(key[column]);
      }

      const sql =
        "UPDATE " +
        identifier(entity.table) +
        " SET " +
        sets +
        " WHERE " +
        where.join(" AND ");

      await run(sql, params);
    },
  };
}

/**
 * A lookup that resolves a reference against the database.
 *
 * @param {{tenantId: number, connection?: object}} options
 * @returns {(request: object) => Promise<{id: *}|null>}
 */
function createSqlLookup(options = {}) {
  const tenantId = options.tenantId;

  return async function lookup(request) {
    const target = getEntity(request.entity);
    const where = ["tenant_id = ?"];
    const params = [tenantId];

    for (const column of request.matchColumns || ["title"]) {
      where.push(`${identifier(column)} = ?`);
      params.push(request.value);
    }

    for (const [column, value] of Object.entries(request.scope || {})) {
      where.push(`${identifier(column)} = ?`);
      params.push(value);
    }

    const sql =
      "SELECT id FROM " + identifier(target.table) + " WHERE " + where.join(" AND ") + " LIMIT 1";

    const rows = options.connection
      ? (await options.connection.query(sql, params))[0]
      : await query(sql, params);

    if (!rows || !rows.length) return null;
    return { id: rows[0].id };
  };
}

/**
 * The currency of the tenant (used for the money conversions).
 * @param {number} tenantId
 * @returns {Promise<string>}
 */
async function getTenantCurrency(tenantId) {
  try {
    const rows = await query(
      "SELECT currency FROM store_details WHERE tenant_id = ? LIMIT 1",
      [tenantId]
    );
    if (rows && rows.length && rows[0].currency) {
      return String(rows[0].currency).toUpperCase();
    }
  } catch (error) {
    console.error("[import] could not read the tenant currency:", error.message);
  }
  return "INR";
}

/* -------------------------------------------------------------------------- */
/* Jobs                                                                         */
/* -------------------------------------------------------------------------- */

/** The job names of the import engine. */
const IMPORT_JOB_NAME = "import.jobs";

/**
 * Store an import job.
 *
 * @param {{tenantId: number, entityKey: string, mode: string, fileName: string, headers: string[], rows: string[][], mapping: object, createdBy?: string}} input
 * @returns {Promise<object>} the job row
 */
async function createImportJob(input) {
  const entity = getEntity(input.entityKey);
  const rows = input.rows || [];

  if (rows.length > MAX_JOB_ROWS) {
    throw AppError.badRequest(
      "IMPORT_TOO_LARGE",
      `An import job accepts at most ${MAX_JOB_ROWS} rows.`
    );
  }

  const payload = JSON.stringify({
    headers: input.headers || [],
    rows,
    mapping: input.mapping || {},
  });

  const result = await query(
    `INSERT INTO import_jobs
       (tenant_id, entity, mode, status, file_name, total_rows, processed_rows, created_rows, updated_rows, skipped_rows, error_rows, payload, created_by)
     VALUES (?, ?, ?, 'pending', ?, ?, 0, 0, 0, 0, 0, ?, ?)`,
    [
      input.tenantId,
      entity.key,
      input.mode || "upsert",
      input.fileName || null,
      rows.length,
      payload,
      input.createdBy || null,
    ]
  );

  return {
    id: result.insertId,
    tenantId: input.tenantId,
    entity: entity.key,
    mode: input.mode || "upsert",
    status: "pending",
    totalRows: rows.length,
    processedRows: 0,
    createdRows: 0,
    updatedRows: 0,
    skippedRows: 0,
    errorRows: 0,
  };
}

/**
 * Read an import job.
 * @param {number} tenantId
 * @param {number} jobId
 * @returns {Promise<object|null>}
 */
async function getImportJob(tenantId, jobId) {
  const rows = await query(
    `SELECT * FROM import_jobs WHERE id = ? AND tenant_id = ? LIMIT 1`,
    [jobId, tenantId]
  );
  return rows && rows.length ? rows[0] : null;
}

/**
 * The import jobs of a tenant.
 * @param {number} tenantId
 * @param {{limit?: number, offset?: number, status?: string}} [filters]
 * @returns {Promise<object[]>}
 */
async function listImportJobs(tenantId, filters = {}) {
  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }

  const sql =
    "SELECT id, entity, mode, status, file_name, total_rows, processed_rows, created_rows, updated_rows, skipped_rows, error_rows, error, created_by, created_at, started_at, finished_at" +
    " FROM import_jobs WHERE " +
    where.join(" AND ") +
    " ORDER BY id DESC LIMIT " +
    limit +
    " OFFSET " +
    offset;

  return query(sql, params);
}

/**
 * Run the pending import jobs.
 *
 * @param {{limit?: number}} [options]
 * @returns {Promise<{processed: number, failed: number}>}
 */
async function runPendingImportJobs(options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || 5, 1), 20);

  const jobs = await query(
    "SELECT id FROM import_jobs WHERE status = 'pending' ORDER BY id ASC LIMIT " + limit
  );

  let processed = 0;
  let failed = 0;

  for (const job of jobs) {
    try {
      await runImportJob(job.id);
      processed += 1;
    } catch (error) {
      failed += 1;
      console.error(`[import] job ${job.id} failed:`, error.message);
    }
  }

  return { processed, failed };
}

/**
 * Run a single import job.
 * @param {number} jobId
 * @returns {Promise<object>} the job row
 */
async function runImportJob(jobId) {
  const jobs = await query(`SELECT * FROM import_jobs WHERE id = ? LIMIT 1`, [jobId]);
  if (!jobs || !jobs.length) {
    throw AppError.notFound("IMPORT_JOB_NOT_FOUND", "The import job does not exist.");
  }

  const job = jobs[0];

  if (job.status !== "pending") return job;

  await query(
    `UPDATE import_jobs SET status = 'running', started_at = NOW() WHERE id = ?`,
    [jobId]
  );

  try {
    const payload = JSON.parse(job.payload || "{}");
    const tenantId = job.tenant_id;
    const entity = getEntity(job.entity);
    const currency = await getTenantCurrency(tenantId);

    const lookup = createSqlLookup({ tenantId });
    const review = await reviewRows({
      entity,
      mapping: payload.mapping || {},
      headers: payload.headers || [],
      rows: payload.rows || [],
      lookup,
      currency,
    });

    const store = createSqlStore({ tenantId, currency });
    const outcome = await applyImport({
      tenantId,
      entity,
      rows: review.rows,
      mode: job.mode,
      store,
      currency,
    });

    const summary = {
      summary: review.summary,
      results: outcome.results.slice(0, 500),
    };

    await query(
      `UPDATE import_jobs
          SET status = 'succeeded', processed_rows = ?, created_rows = ?, updated_rows = ?, skipped_rows = ?, error_rows = ?, finished_at = NOW(), payload = ?
        WHERE id = ?`,
      [
        review.summary.total,
        outcome.created,
        outcome.updated,
        outcome.skipped,
        outcome.failed,
        JSON.stringify(summary),
        jobId,
      ]
    );

    const updated = await getImportJob(tenantId, jobId);
    return updated;
  } catch (error) {
    await query(
      `UPDATE import_jobs SET status = 'failed', error = ?, finished_at = NOW() WHERE id = ?`,
      [String(error.message || error).slice(0, 1000), jobId]
    );
    throw error;
  }
}

/**
 * Register the recurring worker that drains the import queue.
 * @param {object} scheduler
 * @param {number} [everyMs]
 */
function registerImportJobWorker(scheduler, everyMs = 15000) {
  scheduler.register(IMPORT_JOB_NAME, {
    everyMs,
    handler: async () => runPendingImportJobs(),
    runOnStart: false,
  });
}

/**
 * Register the worker and make sure the queue is drained even when the
 * scheduler of the process bootstrap is not started.
 */
function startImportJobWorker(everyMs = 15000) {
  const scheduler = require("../jobs/scheduler");
  registerImportJobWorker(scheduler, everyMs);

  if (!global.__importJobTimer && process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      scheduler.runOnce(IMPORT_JOB_NAME);
    }, everyMs);
    if (typeof timer.unref === "function") timer.unref();
    global.__importJobTimer = timer;
  }
}

startImportJobWorker();

/* -------------------------------------------------------------------------- */
/* High level helpers                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Parse a source into headers and rows.
 *
 * @param {{content?: Buffer|string, headers?: string[], rows?: string[][]}} input
 * @returns {{headers: string[], rows: string[][], format: string}}
 */
function parseSource(input) {
  if (Array.isArray(input.headers) && Array.isArray(input.rows)) {
    return { headers: input.headers, rows: input.rows, format: "json" };
  }

  const content = input.content;
  const detected = detectFormat(content, input.fileName || "");

  if (detected.format === "xlsx") {
    const parsed = parseXlsx(Buffer.isBuffer(content) ? content : Buffer.from(String(content), "binary"));
    return { ...parsed, format: "xlsx" };
  }

  const parsed = parseDelimited(
    Buffer.isBuffer(content) ? content.toString("utf8") : String(content || ""),
    detected.delimiter
  );
  return { ...parsed, format: detected.format };
}

/**
 * The mapping of a file: the one of the request, or the proposal of the
 * auto-mapper when the caller did not map anything.
 *
 * @param {object} entity
 * @param {Object<string, string>} mapping
 * @param {string[]} headers
 * @returns {Object<string, string>}
 */
function resolveMapping(entity, mapping, headers) {
  if (mapping && Object.keys(mapping).length) return mapping;
  if (!headers || !headers.length) return {};
  return autoMapHeaders(entity.key, headers).mapping;
}

/**
 * Run the whole pipeline for a file without writing anything.
 *
 * @param {{tenantId: number, entityKey: string, content?: Buffer|string, headers?: string[], rows?: string[][], mapping?: object, currency?: string}} input
 * @returns {Promise<object>} the review
 */
async function previewImport(input) {
  const entity = getEntity(input.entityKey);
  const parsed = parseSource(input);
  const currency = input.currency || (await getTenantCurrency(input.tenantId));
  const lookup = createSqlLookup({ tenantId: input.tenantId });

  return reviewRows({
    entity,
    mapping: resolveMapping(entity, input.mapping, parsed.headers),
    headers: parsed.headers,
    rows: parsed.rows,
    lookup,
    currency,
  });
}

/**
 * Run the whole pipeline and write the good rows.
 *
 * @param {{tenantId: number, entityKey: string, content?: Buffer|string, headers?: string[], rows?: string[][], mapping?: object, mode?: string, currency?: string, dryRun?: boolean}} input
 * @returns {Promise<object>} the review plus the import outcome
 */
async function importFile(input) {
  const entity = getEntity(input.entityKey);
  const parsed = parseSource(input);
  const currency = input.currency || (await getTenantCurrency(input.tenantId));
  const lookup = createSqlLookup({ tenantId: input.tenantId });

  const review = await reviewRows({
    entity,
    mapping: resolveMapping(entity, input.mapping, parsed.headers),
    headers: parsed.headers,
    rows: parsed.rows,
    lookup,
    currency,
  });

  if (review.rows.length > MAX_SYNC_ROWS) {
    throw AppError.badRequest(
      "IMPORT_TOO_LARGE",
      `Only ${MAX_SYNC_ROWS} rows can be imported synchronously — use an import job.`
    );
  }

  const outcome = await withTransaction(async (connection) => {
    const store = createSqlStore({ tenantId: input.tenantId, currency, connection });
    return applyImport({
      tenantId: input.tenantId,
      entity,
      rows: review.rows,
      mode: input.mode || "upsert",
      store,
      currency,
      dryRun: input.dryRun,
    });
  });

  return { ...review, outcome };
}

module.exports = {
  IMPORT_JOB_NAME,
  MAX_JOB_ROWS,
  MAX_SYNC_ROWS,
  applyImport,
  autoMapHeaders,
  createImportJob,
  createSqlLookup,
  createSqlStore,
  detectFormat,
  getImportJob,
  getTenantCurrency,
  importFile,
  keyValues,
  listEntities,
  listImportJobs,
  normaliseDate,
  normaliseDateTime,
  normaliseMapping,
  normaliseTime,
  normaliseValue,
  parseDelimited,
  parseSource,
  parseXlsx,
  previewImport,
  registerImportJobWorker,
  resolveMapping,
  resolveRowRefs,
  reviewRows,
  runImportJob,
  runPendingImportJobs,
  startImportJobWorker,
  toPersistenceValues,
  validateRow,
};
