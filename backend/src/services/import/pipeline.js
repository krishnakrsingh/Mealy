"use strict";
/**
 * Pure import pipeline: detect -> parse -> normalise.
 * Moved verbatim from ../import_engine.service.js (Facade split).
 * No logic change.
 */
const zlib = require("zlib");
const { AppError } = require("../../utils/errors");
const money = require("../../utils/money");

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

module.exports = {
  detectFormat,
  sniffDelimiter,
  countOutsideQuotes,
  stripBom,
  parseDelimited,
  parseXlsx,
  readZip,
  findEndOfCentralDirectory,
  parseSharedStrings,
  parseSheet,
  columnIndexFromLetters,
  decodeXml,
  normaliseValue,
  normaliseDate,
  normaliseDateTime,
  normaliseTime,
  pad,
};
