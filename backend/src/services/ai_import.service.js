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
 *
 * Facade: pure parsing / mapping / matching helpers live in
 * `ai_import/pure.js` (no DB). This file keeps the LLM seam, the pipeline
 * and the staging / commit DB work and re-exports the pure surface.
 */

const { AppError } = require("../utils/errors");
const { withTransaction, query, queryOne } = require("../db/pool");
const money = require("../utils/money");
const {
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
} = require("./ai_import/pure");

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
