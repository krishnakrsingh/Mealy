/**
 * Pure AI-import helpers (no DB access, no LLM call).
 * Extracted from ../ai_import.service.js (facade). The facade keeps the
 * LLM seam, the pipeline and the staging / commit DB work and re-exports
 * the pure surface.
 */

const money = require("../../utils/money");

/* -------------------------------------------------------------------------- */
/* Field catalogues                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The fields of a menu import.
 */
const MENU_FIELDS = [
  {
    name: "name",
    label: "Item name",
    type: "string",
    required: true,
    aliases: ["dish", "item", "item name", "dish name", "product", "product name", "particulars", "menu item", "description of dish"],
  },
  {
    name: "price",
    label: "Price",
    type: "money",
    required: true,
    aliases: ["price", "rate", "amount", "cost", "mrp", "unit price", "selling price", "price (rs)", "price(rs)"],
  },
  {
    name: "category",
    label: "Category",
    type: "string",
    required: false,
    aliases: ["category", "cat", "menu section", "section", "group", "cuisine"],
  },
  {
    name: "description",
    label: "Description",
    type: "string",
    required: false,
    aliases: ["description", "desc", "details", "remarks"],
  },
  {
    name: "tax",
    label: "Tax %",
    type: "number",
    required: false,
    aliases: ["tax", "tax %", "tax%", "gst", "gst %", "vat"],
  },
];

/**
 * The fields of a recipe import.
 */
const RECIPE_FIELDS = [
  {
    name: "dish",
    label: "Dish",
    type: "string",
    required: true,
    aliases: ["dish", "item", "recipe", "dish name", "item name", "menu item"],
  },
  {
    name: "ingredient",
    label: "Ingredient",
    type: "string",
    required: true,
    aliases: ["ingredient", "ingredients", "raw material", "material", "component", "consumable"],
  },
  {
    name: "quantity",
    label: "Quantity",
    type: "number",
    required: true,
    aliases: ["qty", "quantity", "amount", "amount used", "usage", "consumption", "per dish"],
  },
  {
    name: "unit",
    label: "Unit",
    type: "string",
    required: false,
    aliases: ["unit", "uom", "measure", "unit of measure"],
  },
];

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise a header for the comparison: lower case, no punctuation.
 * @param {string} value
 */
function normaliseHeader(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Detect the kind of a source.
 *
 * @param {object} source { kind?, text?, base64?, mimeType? }
 * @returns {string} csv | excel | pdf | image | text | clipboard | unknown
 */
function detectSourceKind(source = {}) {
  if (source.kind) return source.kind;
  if (source.base64 || source.imageBase64) {
    const mime = String(source.mimeType || "").toLowerCase();
    if (mime.includes("pdf")) return "pdf";
    if (mime.includes("image")) return "image";
    return "image";
  }
  if (typeof source.text === "string" && source.text.trim()) {
    if (source.text.includes("\t") || source.text.includes(",")) return "csv";
    return "text";
  }
  return "unknown";
}

/**
 * Split a delimited text into rows. Handles quoted fields and both `,` and `;`.
 *
 * @param {string} text
 * @param {object} [options] { delimiter }
 * @returns {{headers:string[], rows:Array<Array<string>>, delimiter:string}}
 */
function parseDelimited(text, options = {}) {
  const source = String(text ?? "");
  const delimiter = options.delimiter || detectDelimiter(source);

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];

    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    if (char === "\r") continue;
    field += char;
  }

  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }

  const cleaned = rows.filter((entry) => entry.some((cell) => String(cell).trim() !== ""));
  if (!cleaned.length) return { headers: [], rows: [], delimiter };

  const headers = cleaned[0].map((cell, index) => {
    const value = String(cell).trim();
    return value || `column_${index + 1}`;
  });

  return {
    headers,
    rows: cleaned.slice(1).map((entry) => {
      const padded = [...entry];
      while (padded.length < headers.length) padded.push("");
      return padded.slice(0, headers.length);
    }),
    delimiter,
  };
}

/**
 * Guess the delimiter of a delimited text.
 * @param {string} text
 * @returns {string}
 */
function detectDelimiter(text) {
  const line = String(text ?? "").split(/\r?\n/).find((entry) => entry.trim()) || "";
  const counts = [
    [",", (line.match(/,/g) || []).length],
    [";", (line.match(/;/g) || []).length],
    ["\t", (line.match(/\t/g) || []).length],
    ["|", (line.match(/\|/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

/**
 * Map the headers of a file onto the fields of an import.
 *
 * Pure: the same headers always produce the same mapping.
 *
 * @param {string[]} headers
 * @param {Array<object>} fields
 * @returns {{mapping:object, unmapped:string[], unmatchedHeaders:string[]}}
 */
function autoMapColumns(headers, fields) {
  const mapping = {};
  const usedHeaders = new Set();
  const normalisedHeaders = headers.map((header) => normaliseHeader(header));

  for (const field of fields) {
    const aliases = [field.name, field.label, ...(field.aliases || [])].map(normaliseHeader);
    let matched = null;

    for (const alias of aliases) {
      if (!alias) continue;
      const index = normalisedHeaders.findIndex(
        (header, position) => !usedHeaders.has(position) && (header === alias || header.includes(alias))
      );
      if (index !== -1) {
        matched = headers[index];
        usedHeaders.add(index);
        break;
      }
    }

    if (matched) mapping[field.name] = matched;
  }

  return {
    mapping,
    unmapped: fields.filter((field) => !mapping[field.name]).map((field) => field.name),
    unmatchedHeaders: headers.filter((header, index) => !usedHeaders.has(index)),
  };
}

/**
 * Does the mapping still need a human?
 * @param {Array<object>} fields
 * @param {object} mapping
 * @returns {boolean}
 */
function mappingNeedsReview(fields, mapping) {
  return fields.some((field) => field.required && !mapping[field.name]);
}

/**
 * Apply a column mapping to the parsed rows.
 *
 * @param {string[]} headers
 * @param {Array<Array<string>>} rows
 * @param {Array<object>} fields
 * @param {object} mapping
 * @returns {Array<object>} raw records
 */
function applyColumnMapping(headers, rows, fields, mapping) {
  const indexByHeader = new Map(headers.map((header, index) => [header, index]));

  return rows.map((row) => {
    const record = {};
    for (const field of fields) {
      const header = mapping[field.name];
      const index = header === undefined ? -1 : indexByHeader.get(header);
      record[field.name] = index === undefined || index === -1 ? "" : row[index];
    }
    return record;
  });
}

/**
 * Parse a number out of a cell.
 * @param {*} value
 * @returns {number|null}
 */
function parseNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/[^0-9.\-]/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Normalise the raw records into typed values.
 *
 * Money becomes integer minor units, exactly like everywhere else in the
 * platform.
 *
 * @param {Array<object>} records
 * @param {Array<object>} fields
 * @returns {Array<object>}
 */
function normalizeRecords(records, fields) {
  return (records || []).map((record) => {
    const values = {};

    for (const field of fields) {
      const raw = record[field.name];
      if (field.type === "money") {
        const parsed = parseNumber(raw);
        values[`${field.name}_minor`] = parsed === null ? null : money.toMinor(parsed);
        values[field.name] = parsed;
      } else if (field.type === "number") {
        const parsed = parseNumber(raw);
        values[field.name] = parsed;
      } else {
        values[field.name] = raw === null || raw === undefined ? "" : String(raw).trim();
      }
    }

    return { values, issues: [], valid: true };
  });
}

/**
 * Validate the normalised records.
 *
 * @param {Array<object>} records
 * @param {Array<object>} fields
 * @returns {Array<object>}
 */
function validateRecords(records, fields) {
  for (const record of records) {
    const issues = [];

    for (const field of fields) {
      const value = record.values[field.name];
      const empty =
        value === null || value === undefined || value === "" || (typeof value === "number" && Number.isNaN(value));

      if (field.required && empty) {
        issues.push({
          field: field.name,
          code: "required",
          severity: "error",
          message: `"${field.label}" is required.`,
        });
        continue;
      }
      if (empty) continue;

      if (field.type === "money" && (record.values[`${field.name}_minor`] || 0) < 0) {
        issues.push({
          field: field.name,
          code: "negative_amount",
          severity: "error",
          message: `"${field.label}" cannot be negative.`,
        });
      }
      if (field.type === "number" && field.name === "quantity" && value <= 0) {
        issues.push({
          field: field.name,
          code: "invalid_quantity",
          severity: "error",
          message: `"${field.label}" must be greater than zero.`,
        });
      }
    }

    record.issues = issues;
    record.valid = !issues.some((issue) => issue.severity === "error");
  }

  return records;
}

/**
 * The Levenshtein distance between two strings.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function levenshtein(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;

  let previous = new Array(right.length + 1);
  for (let j = 0; j <= right.length; j += 1) previous[j] = j;

  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }

  return previous[right.length];
}

/**
 * The similarity of two strings, between 0 and 1.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function similarity(a, b) {
  const left = normaliseHeader(a);
  const right = normaliseHeader(b);
  if (!left || !right) return 0;
  if (left === right) return 1;

  const distance = levenshtein(left, right);
  const ratio = 1 - distance / Math.max(left.length, right.length);

  const leftTokens = new Set(left.split(" ").filter(Boolean));
  const rightTokens = new Set(right.split(" ").filter(Boolean));
  let shared = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) shared += 1;
  const tokenRatio = shared / Math.max(leftTokens.size, rightTokens.size, 1);

  return Math.round(Math.max(ratio, tokenRatio) * 10000) / 10000;
}

/**
 * Match an ingredient against the inventory items of the tenant.
 *
 * @param {string} label
 * @param {Array<{id:number, title:string}>} candidates
 * @returns {{id:?number, title:?string, confidence:number, method:string}}
 */
function matchInventoryItem(label, candidates = []) {
  const text = String(label ?? "").trim();
  if (!text) return { id: null, title: null, confidence: 0, method: "none" };

  const exact = candidates.find((candidate) => normaliseHeader(candidate.title) === normaliseHeader(text));
  if (exact) {
    return { id: exact.id, title: exact.title, confidence: 1, method: "exact" };
  }

  let best = null;
  for (const candidate of candidates) {
    const confidence = similarity(text, candidate.title);
    if (!best || confidence > best.confidence) {
      best = { id: candidate.id, title: candidate.title, confidence, method: "fuzzy" };
    }
  }

  if (best && best.confidence >= 0.6) return best;
  return { id: null, title: null, confidence: best ? best.confidence : 0, method: "none" };
}

/**
 * Parse the answer of the LLM.
 * @param {*} answer
 * @returns {object|null}
 */
function parseLlmJson(answer) {
  if (!answer) return null;
  if (typeof answer === "string") {
    const fence = answer.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    const text = fence ? fence[1] : answer;
    const start = text.search(/[[{]/);
    const end = Math.max(text.lastIndexOf("]"), text.lastIndexOf("}"));
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch (error) {
      return null;
    }
  }
  if (Array.isArray(answer)) return answer;
  if (typeof answer === "object") {
    if (answer.json && typeof answer.json === "object") return answer.json;
    if (typeof answer.content === "string") return parseLlmJson(answer.content);
    return answer;
  }
  return null;
}

/**
 * Parse a JSON column.
 * @param {*} value
 */
function safeParse(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
}

module.exports = {
  MENU_FIELDS,
  RECIPE_FIELDS,
  normaliseHeader,
  detectSourceKind,
  detectDelimiter,
  parseDelimited,
  autoMapColumns,
  mappingNeedsReview,
  applyColumnMapping,
  parseNumber,
  normalizeRecords,
  validateRecords,
  levenshtein,
  similarity,
  matchInventoryItem,
  parseLlmJson,
  safeParse,
};
