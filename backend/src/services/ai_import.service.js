/**
 * AI imports.
 *
 * One pipeline, four entry points:
 *
 *   - menu photo   → dish names and prices        (13.3)
 *   - recipe photo → ingredient proposals         (13.4 / 5.19)
 *   - CSV / Excel  → column mapping               (13.5)
 *   - PDF / image / clipboard → OCR + the same    (13.9)
 *
 * The pipeline is PURE and the language model is INJECTED (`llm`), so the whole
 * thing can be tested without an API key:
 *
 *   detect → parse → normalise → validate → resolve references → review → import
 *
 * The image itself is never stored. Only the extracted rows are.
 */

const { AppError } = require("../utils/errors");
const { withTransaction, query, queryOne } = require("../db/pool");
const money = require("../utils/money");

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

/* -------------------------------------------------------------------------- */
/* The language model seam                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The contract of the injected LLM.
 *
 * It receives `{ task, system, user, image, mimeType }` and returns
 * `{ content: string }` or `{ json: object }`.
 *
 * @param {object} request
 * @returns {Promise<{content?:string, json?:object}>}
 */
function defaultLlm() {
  throw AppError.internal(
    "AI_NOT_CONFIGURED",
    "AI is not configured for this restaurant. Ask an administrator to add a provider key."
  );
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
 * Call the injected LLM and return the parsed JSON.
 * @param {Function} llm
 * @param {object} request
 * @returns {Promise<object|null>}
 */
async function callLlmJson(llm, request) {
  const fn = typeof llm === "function" ? llm : defaultLlm;
  const answer = await fn(request);
  return parseLlmJson(answer);
}

/* -------------------------------------------------------------------------- */
/* Extractors                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Extract the dishes of a menu photo.
 *
 * @param {object} options { image, mimeType, llm, currency }
 * @returns {Promise<Array<object>>} the proposals
 */
async function extractMenuFromImage(options = {}) {
  const { image, mimeType = "image/jpeg", llm = defaultLlm, currency = "INR" } = options;

  const json = await callLlmJson(llm, {
    task: "vision",
    system:
      "You read restaurant menus from a photo. Extract every dish with its price. " +
      "Return JSON: {\"items\":[{\"name\":\"...\",\"price\":0,\"category\":\"...\",\"description\":\"...\"}]}. " +
      "Never invent a dish that is not on the menu.",
    user: "Extract every dish and price from this menu photo.",
    image,
    mimeType,
  });

  const items = (json && (json.items || json.dishes || json.products)) || [];
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const price = parseNumber(item.price ?? item.rate ?? item.amount);
      return {
        name: String(item.name ?? item.title ?? "").trim(),
        price,
        price_minor: price === null ? null : money.toMinor(price),
        category: item.category ? String(item.category).trim() : "",
        description: item.description ? String(item.description).trim() : "",
        confidence: item.confidence === undefined ? 0.9 : Number(item.confidence),
        currency,
        issues: [],
        valid: Boolean(String(item.name ?? "").trim()) && price !== null && price >= 0,
      };
    })
    .filter((item) => item.name);
}

/**
 * Extract the ingredients of a recipe photo.
 *
 * @param {object} options { image, mimeType, llm, inventoryItems }
 * @returns {Promise<Array<object>>} the proposals, matched against the inventory
 */
async function extractRecipeFromImage(options = {}) {
  const { image, mimeType = "image/jpeg", llm = defaultLlm, inventoryItems = [] } = options;

  const json = await callLlmJson(llm, {
    task: "vision",
    system:
      "You read recipes from a photo. Extract every ingredient with its quantity. " +
      "Return JSON: {\"ingredients\":[{\"dish\":\"...\",\"ingredient\":\"...\",\"quantity\":0,\"unit\":\"...\",\"confidence\":0.9}]}. " +
      "Never invent an ingredient that is not written on the recipe.",
    user: "Extract every ingredient and quantity from this recipe photo.",
    image,
    mimeType,
  });

  const list = (json && (json.ingredients || json.items || json.recipe)) || [];

  return (Array.isArray(list) ? list : [])
    .map((item) => {
      const quantity = parseNumber(item.quantity ?? item.qty ?? item.amount);
      const label = String(item.ingredient ?? item.name ?? item.title ?? "").trim();
      const match = matchInventoryItem(label, inventoryItems);
      return {
        dish: String(item.dish ?? item.recipe ?? "").trim(),
        ingredient: label,
        quantity,
        unit: item.unit ? String(item.unit).trim() : "",
        confidence:
          item.confidence === undefined ? Math.round(match.confidence * 100) / 100 : Number(item.confidence),
        inventory_item_id: match.id,
        inventory_item_title: match.title,
        match_method: match.method,
        issues: [],
        valid: Boolean(label) && quantity !== null && quantity > 0,
      };
    })
    .filter((item) => item.ingredient);
}

/**
 * Ask the model to map unknown headers onto the fields of an import.
 *
 * @param {object} options { headers, fields, llm, current }
 * @returns {Promise<{mapping:object, unmapped:string[], source:string}>}
 */
async function suggestColumnMapping(options = {}) {
  const { headers = [], fields = [], llm = defaultLlm, current = {} } = options;

  const auto = autoMapColumns(headers, fields);
  const json = await callLlmJson(llm, {
    task: "analysis",
    system:
      "You map the column headers of a spreadsheet onto the fields of an import. " +
      "Return JSON: {\"mapping\":{\"field\":\"header\"}}. Only use headers that exist.",
    user: JSON.stringify({ headers, fields: fields.map((field) => field.name), current: auto.mapping }),
    fields: fields.map((field) => ({ name: field.name, label: field.label, aliases: field.aliases })),
  });

  const proposed = json && json.mapping && typeof json.mapping === "object" ? json.mapping : {};
  const mapping = { ...auto.mapping };

  for (const field of fields) {
    const header = proposed[field.name];
    if (typeof header === "string" && headers.includes(header)) {
      mapping[field.name] = header;
    }
  }

  return {
    mapping,
    unmapped: fields.filter((field) => !mapping[field.name]).map((field) => field.name),
    source: json ? "llm" : "auto",
  };
}

/* -------------------------------------------------------------------------- */
/* The pipeline                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Run the import pipeline.
 *
 * @param {object} options
 * @param {object} options.source { kind?, text?, base64?, imageBase64?, mimeType? }
 * @param {Function} options.llm the injected language model
 * @param {Array<object>} options.fields the field catalogue
 * @param {object} [options.mapping] a confirmed column mapping
 * @param {Array<object>} [options.inventoryItems] for the reference resolution
 * @param {string} [options.mode] "menu" | "recipe"
 * @returns {Promise<object>} { phase, records, mapping, headers, issues }
 */
async function runImportPipeline(options = {}) {
  const {
    source = {},
    llm = defaultLlm,
    fields = MENU_FIELDS,
    mapping: confirmedMapping = null,
    inventoryItems = [],
    mode = "menu",
  } = options;

  const kind = detectSourceKind(source);

  if (kind === "unknown") {
    throw AppError.badRequest(
      "AI_IMPORT_UNSUPPORTED",
      "Unsupported source. Upload a CSV, an Excel file, a PDF, an image or paste the text."
    );
  }

  // --- image / pdf sources -------------------------------------------------
  if (kind === "image" || kind === "pdf") {
    const image = source.base64 || source.imageBase64 || null;
    const mimeType = source.mimeType || (kind === "pdf" ? "application/pdf" : "image/jpeg");

    if (mode === "recipe") {
      const proposals = await extractRecipeFromImage({ image, mimeType, llm, inventoryItems });
      return {
        phase: "review",
        kind: "recipe",
        sourceKind: kind,
        records: proposals.map((proposal) => ({ values: proposal, issues: [], valid: proposal.valid })),
        mapping: null,
        headers: [],
      };
    }

    const proposals = await extractMenuFromImage({ image, mimeType, llm });
    return {
      phase: "review",
      kind: "menu",
      sourceKind: kind,
      records: proposals.map((proposal) => ({ values: proposal, issues: [], valid: proposal.valid })),
      mapping: null,
      headers: [],
    };
  }

  // --- structured sources ---------------------------------------------------
  const parsed = parseDelimited(source.text || "");
  if (!parsed.headers.length) {
    throw AppError.badRequest("AI_IMPORT_EMPTY", "The uploaded file does not contain any row.");
  }

  let mapping = confirmedMapping || autoMapColumns(parsed.headers, fields).mapping;
  let mappingSource = confirmedMapping ? "confirmed" : "auto";

  if (!confirmedMapping && mappingNeedsReview(fields, mapping)) {
    const suggestion = await suggestColumnMapping({ headers: parsed.headers, fields, llm });
    mapping = suggestion.mapping;
    mappingSource = suggestion.source;
  }

  if (mappingNeedsReview(fields, mapping)) {
    return {
      phase: "mapping_required",
      kind: mode,
      sourceKind: kind,
      headers: parsed.headers,
      mapping,
      mappingSource,
      records: [],
    };
  }

  const rows = applyColumnMapping(parsed.headers, parsed.rows, fields, mapping);
  const normalized = normalizeRecords(rows, fields);
  const records = validateRecords(normalized, fields);

  return {
    phase: "review",
    kind: mode,
    sourceKind: kind,
    headers: parsed.headers,
    mapping,
    mappingSource,
    records,
  };
}

/* -------------------------------------------------------------------------- */
/* Staging and committing                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Persist a staged import so the user can review it and come back to it.
 *
 * The source image is never written — only the extracted rows.
 *
 * @param {object} entry
 * @returns {Promise<object>}
 */
async function stageImport(entry = {}) {
  const { tenantId, username, kind, sourceKind, records, mapping, issues } = entry;
  const row = await queryOne(
    `INSERT INTO ai_import_staged (tenant_id, kind, source_kind, records, issues, mapping, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      kind,
      sourceKind || null,
      JSON.stringify(records || []),
      JSON.stringify(issues || []),
      mapping ? JSON.stringify(mapping) : null,
      username || null,
    ]
  );
  return { id: row?.id || null, kind, records: records || [], mapping: mapping || null };
}

/**
 * The staged imports of a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { status, limit }
 * @returns {Promise<Array<object>>}
 */
async function listStagedImports(tenantId, filters = {}) {
  const limit = Math.min(Math.max(Number(filters.limit) || 20, 1), 100);
  const rows = await query(
    `SELECT id, tenant_id, kind, source_kind, records, issues, mapping, status, created_by, created_at, applied_at
       FROM ai_import_staged
      WHERE tenant_id = ?
      ORDER BY created_at DESC
      LIMIT ?`,
    [tenantId, limit]
  );
  return rows.map((row) => ({
    ...row,
    records: safeParse(row.records),
    issues: safeParse(row.issues),
    mapping: safeParse(row.mapping),
  }));
}

/**
 * Read a staged import.
 * @param {number} tenantId
 * @param {number} id
 * @returns {Promise<object|null>}
 */
async function getStagedImport(tenantId, id) {
  const row = await queryOne(
    `SELECT id, tenant_id, kind, source_kind, records, issues, mapping, status, created_by, created_at, applied_at
       FROM ai_import_staged
      WHERE tenant_id = ? AND id = ?
      LIMIT 1`,
    [tenantId, id]
  );
  if (!row) return null;
  return {
    ...row,
    records: safeParse(row.records),
    issues: safeParse(row.issues),
    mapping: safeParse(row.mapping),
  };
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

/**
 * Apply a confirmed import.
 *
 * Everything happens in one transaction: either every row is created or none
 * of them is.
 *
 * @param {object} options
 * @param {number} options.tenantId
 * @param {number} options.stagedId
 * @param {Array<object>} options.records the confirmed records
 * @param {string} options.kind "menu" | "recipe"
 * @param {string} [options.username]
 * @returns {Promise<{created:number, ids:Array<number>}>}
 */
async function commitImport(options = {}) {
  const { tenantId, stagedId = null, records = [], kind = "menu", username = null } = options;

  const created = await withTransaction(async (conn) => {
    const ids = [];
    let count = 0;

    for (const record of records) {
      if (record && record.valid === false) continue;
      const values = (record && record.values) || {};

      if (kind === "recipe") {
        const menuItemId = Number(values.menu_item_id || 0);
        const inventoryItemId = Number(values.inventory_item_id || 0);
        if (!menuItemId || !inventoryItemId) continue;

        const [result] = await conn.query(
          `INSERT INTO menu_item_recipes
             (menu_item_id, variant_id, addon_id, inventory_item_id, quantity, tenant_id)
           VALUES (?, 0, 0, ?, ?, ?)
           ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)`,
          [menuItemId, inventoryItemId, Number(values.quantity || 0), tenantId]
        );
        count += 1;
        ids.push(result?.insertId || null);
        continue;
      }

      const title = String(values.name || "").trim();
      if (!title) continue;
      const priceMinor = Number(values.price_minor ?? money.toMinor(values.price ?? 0));
      const categoryId = Number(values.category_id || 0) || null;

      const [result] = await conn.query(
        `INSERT INTO menu_items
           (title, price, net_price, category, description, tenant_id, is_enabled)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [
          title,
          money.toMajor(priceMinor),
          money.toMajor(priceMinor),
          categoryId,
          values.description ? String(values.description).slice(0, 500) : null,
          tenantId,
        ]
      );
      count += 1;
      ids.push(result?.insertId || null);
    }

    if (stagedId) {
      await conn.query(
        `UPDATE ai_import_staged SET status = 'applied', applied_at = CURRENT_TIMESTAMP
          WHERE tenant_id = ? AND id = ?`,
        [tenantId, stagedId]
      );
    }

    return { ids: ids.filter(Boolean), count };
  });

  if (username) {
    // The audit trail is best effort — it must never break the import.
    try {
      const audit = require("./audit.service");
      await audit.record(
        {
          action: audit.ACTIONS.IMPORT,
          entity: "ai_import",
          entity_id: stagedId,
          summary: `AI import applied (${kind})`,
          after: { created: created.count },
        },
        { tenant_id: tenantId, username }
      );
    } catch (error) {
      console.error("[ai-import] audit failed:", error.message);
    }
  }

  return created;
}

/**
 * The inventory items of a tenant — the candidates of a recipe import.
 * @param {number} tenantId
 * @returns {Promise<Array<{id:number, title:string}>>}
 */
async function listInventoryItems(tenantId) {
  const rows = await query(
    "SELECT id, title FROM inventory_items WHERE tenant_id = ? ORDER BY title ASC LIMIT 500",
    [tenantId]
  );
  return rows.map((row) => ({ id: Number(row.id), title: row.title }));
}

/**
 * The menu categories of a tenant.
 * @param {number} tenantId
 * @returns {Promise<Array<{id:number, title:string}>>}
 */
async function listCategories(tenantId) {
  const rows = await query(
    "SELECT id, title FROM categories WHERE tenant_id = ? ORDER BY title ASC LIMIT 200",
    [tenantId]
  );
  return rows.map((row) => ({ id: Number(row.id), title: row.title }));
}

module.exports = {
  MENU_FIELDS,
  RECIPE_FIELDS,
  // pure helpers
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
  // extractors
  extractMenuFromImage,
  extractRecipeFromImage,
  suggestColumnMapping,
  // pipeline
  runImportPipeline,
  // staging
  stageImport,
  listStagedImports,
  getStagedImport,
  commitImport,
  listInventoryItems,
  listCategories,
};
