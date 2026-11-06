/**
 * Label / shelf-tag / price-label templates.
 *
 * A template holds a paper size (mm) and a JSON layout: a list of positioned
 * elements (text, barcode, price, item name, logo box, qr) the frontend canvas
 * designer edits. The backend renders the layout to ESC/POS bytes for thermal
 * label printers:
 *
 *   - text-like elements become text lines in vertical order
 *   - barcode / qr / logo-box elements become GS v 0 raster bit images built
 *     from the pure barcode service
 *
 * Pure helpers (mm -> dots, pattern -> raster) are unit tested.
 */

const { AppError } = require("../utils/errors");
const barcodeService = require("./barcode.service");
const escpos = require("./escpos.service");
const money = require("../utils/money");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

const ELEMENT_TYPES = ["text", "barcode", "price", "item_name", "logo_box", "qr"];
const BARCODE_DPI = 203; // standard thermal label head

/* -------------------------------------------------------------------------- *
 * Pure geometry helpers
 * -------------------------------------------------------------------------- */

/** mm -> printer dots at the given dpi. */
function mmToDots(mm, dpi = BARCODE_DPI) {
  return Math.max(1, Math.round((Number(mm) || 0) / 25.4 * (Number(dpi) || BARCODE_DPI)));
}

/**
 * Pure: pack a 1-bit module pattern ("1"/"0") into ESC/POS raster data.
 * Each module becomes `moduleDots` x `moduleDots`; rows are padded to bytes.
 *
 * @param {string} modules
 * @param {object} [options] { moduleDots=2, heightDots }
 * @returns {{widthBytes: number, heightDots: number, widthDots: number, data: Buffer}}
 */
function patternToRaster(modules, options = {}) {
  const pattern = String(modules || "").replace(/[^01]/g, "");
  if (!pattern.length) throw AppError.badRequest("BARCODE_EMPTY", "Barcode pattern is empty");
  const moduleDots = Math.max(1, Number(options.moduleDots) || 2);
  const heightDots = Math.max(1, Number(options.heightDots) || moduleDots * 8);

  const widthDots = pattern.length * moduleDots;
  const widthBytes = Math.ceil(widthDots / 8);
  const data = Buffer.alloc(widthBytes * heightDots);

  for (let row = 0; row < heightDots; row += 1) {
    const rowOffset = row * widthBytes;
    for (let m = 0; m < pattern.length; m += 1) {
      if (pattern[m] !== "1") continue;
      for (let d = 0; d < moduleDots; d += 1) {
        const dot = m * moduleDots + d;
        data[rowOffset + (dot >> 3)] |= 0x80 >> (dot & 7);
      }
    }
  }

  return { widthBytes, heightDots, widthDots, data };
}

/**
 * Pure: normalise a layout element (defensive, used by render + designer save).
 * @param {object} element
 * @param {number} index
 */
function normaliseElement(element, index = 0) {
  const el = element && typeof element === "object" ? element : {};
  const type = ELEMENT_TYPES.includes(el.type) ? el.type : "text";
  return {
    id: el.id || `el_${index + 1}`,
    type,
    x: Number(el.x) || 0,
    y: Number(el.y) || 0,
    w: Number(el.w) || (type === "barcode" ? 40 : 40),
    h: Number(el.h) || (type === "barcode" ? 12 : 6),
    align: ["left", "center", "right"].includes(el.align) ? el.align : "left",
    bold: !!el.bold,
    barcode_type: barcodeService.BARCODE_TYPES.includes(String(el.barcode_type || "").toUpperCase())
      ? String(el.barcode_type).toUpperCase()
      : "CODE128",
    module_dots: Math.max(1, Number(el.module_dots) || 2),
    field: el.field || null,
    text: el.text === undefined || el.text === null ? "" : String(el.text),
  };
}

/** Sort elements in print order (top to bottom). */
function orderElements(layout) {
  const list = Array.isArray(layout) ? layout : [];
  return list
    .map((element, index) => normaliseElement(element, index))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Pure: resolve the display text of an element against the label data.
 * @param {object} element normalised element
 * @param {object} data { item_name, price_minor, barcode_value, ... }
 */
function elementText(element, data = {}) {
  const value = (key) => {
    if (element.field && element.field !== key) return data[element.field];
    return data[key];
  };
  switch (element.type) {
    case "item_name":
      return String(value("item_name") ?? element.text ?? "").trim() || "Item";
    case "price": {
      const minor = Math.round(Number(value("price_minor") ?? 0) || 0);
      const currency = data.currency || "INR";
      return money.format ? money.format(minor, currency) : String(minor);
    }
    case "barcode":
    case "qr":
      return String(value("barcode_value") ?? data.barcode_value ?? "").trim();
    case "text":
    default:
      return String(element.text ?? "").trim();
  }
}

/* -------------------------------------------------------------------------- *
 * ESC/POS rendering
 * -------------------------------------------------------------------------- */

/**
 * Render a label layout to a structured document (text lines + raster blocks)
 * that the ESC/POS renderer consumes.
 *
 * @param {object} template { paper_width_mm, paper_height_mm, dpi, layout }
 * @param {object} data { item_name, price_minor, barcode_value, currency, text }
 * @param {object} [options] { heightDots }
 * @returns {object} { blocks, lines, widthDots }
 */
function renderLabelDocument(template, data = {}, options = {}) {
  const dpi = Number(template && template.dpi) || BARCODE_DPI;
  const paperWidthMm = Number(template && template.paper_width_mm) || 50;
  const widthDots = mmToDots(paperWidthMm, dpi);
  const elements = orderElements((template && template.layout) || []);

  const blocks = [];
  const lines = [];

  for (const element of elements) {
    if (element.type === "barcode" || element.type === "qr") {
      const value = elementText(element, data);
      if (!value) continue;
      const encoded = barcodeService.encodeBarcode(element.barcode_type, value);
      const moduleDots = Math.max(
        1,
        Math.min(
          element.module_dots,
          Math.floor(widthDots / encoded.moduleCount) || element.module_dots
        )
      );
      const heightDots =
        options.heightDots || mmToDots(element.h || 12, dpi) || moduleDots * 8;
      const raster = patternToRaster(encoded.modules, { moduleDots, heightDots });
      blocks.push({
        type: "raster",
        widthBytes: raster.widthBytes,
        heightDots: raster.heightDots,
        data: raster.data,
        source: encoded.type,
        align: element.align,
      });
      lines.push(`[BARCODE ${encoded.type} ${encoded.moduleCount} modules]`);
      continue;
    }

    if (element.type === "logo_box") {
      const widthBytes = Math.max(1, Math.ceil(mmToDots(element.w || 20, dpi) / 8));
      const heightDots = Math.max(1, mmToDots(element.h || 10, dpi));
      const data_ = Buffer.alloc(widthBytes * heightDots, 0xff);
      blocks.push({
        type: "raster",
        widthBytes,
        heightDots,
        data: data_,
        source: "logo_box",
        align: element.align,
      });
      lines.push("[LOGO]");
      continue;
    }

    const text = elementText(element, data);
    if (!text) continue;
    for (const part of String(text).split(/\r?\n/)) {
      blocks.push({ type: "text", text: part, align: element.align, bold: element.bold });
      lines.push(part);
    }
  }

  return { blocks, lines, widthDots, dpi, paper_width_mm: paperWidthMm };
}

/**
 * Render a label to raw ESC/POS bytes.
 * @param {object} template
 * @param {object} data
 * @param {object} [options] { cut = "none" | "full" | "partial", feed = 2 }
 * @returns {Buffer}
 */
function renderLabelEscpos(template, data = {}, options = {}) {
  const cut = ["none", "full", "partial"].includes(options.cut) ? options.cut : "none";
  const builder = new escpos.EscposBuilder({
    paperSize: 80,
    encoding: options.encoding || "cp437",
    cut,
  });
  builder.init();
  builder.codePage(options.encoding || "cp437");

  const document = renderLabelDocument(template, data, options);
  for (const block of document.blocks) {
    if (block.type === "text") {
      if (block.bold) builder.bold(true);
      if (block.align) builder.align(block.align);
      builder.text(block.text);
      if (block.bold) builder.bold(false);
    } else if (block.type === "raster") {
      if (block.align) builder.align(block.align);
      builder.raster(block.data, block.widthBytes, block.heightDots);
    }
  }

  builder.feed(options.feed === undefined ? 2 : options.feed);
  if (cut !== "none") builder.cut(cut);
  return builder.build();
}

/* -------------------------------------------------------------------------- *
 * CRUD
 * -------------------------------------------------------------------------- */

const LABEL_COLUMNS = `id, tenant_id, name, paper_width_mm, paper_height_mm, dpi, layout, is_default, is_active, printer_id, created_at, updated_at`;

function parseLayout(row) {
  let layout = row.layout;
  if (typeof layout === "string") {
    try {
      layout = JSON.parse(layout);
    } catch (error) {
      layout = [];
    }
  }
  if (!Array.isArray(layout)) layout = [];
  return { ...row, layout: layout.map((element, index) => normaliseElement(element, index)) };
}

async function listTemplates(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  let sql = `SELECT id, tenant_id, name, paper_width_mm, paper_height_mm, dpi, layout, is_default, is_active, printer_id, created_at, updated_at FROM label_templates WHERE tenant_id = ?`;
  if (filters.activeOnly) sql += " AND is_active = 1";
  sql += " ORDER BY is_default DESC, name ASC";
  const rows = await query(sql, params);
  return rows.map(parseLayout);
}

async function getTemplate(tenantId, templateId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, tenant_id, name, paper_width_mm, paper_height_mm, dpi, layout, is_default, is_active, printer_id, created_at, updated_at FROM label_templates WHERE id = ? AND tenant_id = ?`,
    [templateId, tenantId]
  );
  if (!row) throw AppError.notFound("LABEL_TEMPLATE_NOT_FOUND", "Label template not found");
  return parseLayout(row);
}

async function createTemplate(tenantId, data, createdBy) {
  const { withTransaction } = db();
  const name = String(data.name || "").trim();
  if (!name) throw AppError.badRequest("LABEL_NAME_REQUIRED", "Label template name is required");
  void createdBy;

  return withTransaction(async (conn) => {
    const isDefault = data.is_default ? 1 : 0;
    if (isDefault) {
      await conn.query(`UPDATE label_templates SET is_default = 0 WHERE tenant_id = ?`, [tenantId]);
    }

    const layout = Array.isArray(data.layout) ? data.layout : [];
    for (const element of layout) {
      const normalised = normaliseElement(element);
      if (!ELEMENT_TYPES.includes(normalised.type)) {
        throw AppError.badRequest("LABEL_ELEMENT_INVALID", `Unknown label element type: ${element.type}`);
      }
    }

    const [result] = await conn.query(
      `INSERT INTO label_templates
         (tenant_id, name, paper_width_mm, paper_height_mm, dpi, layout, is_default, is_active, printer_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        name,
        Number(data.paper_width_mm) || 50,
        Number(data.paper_height_mm) || 30,
        Number(data.dpi) || BARCODE_DPI,
        JSON.stringify(layout.map((element, index) => normaliseElement(element, index))),
        isDefault,
        data.is_active === false ? 0 : 1,
        data.printer_id || null,
      ]
    );
    return getTemplate(tenantId, result.insertId);
  });
}

async function updateTemplate(tenantId, templateId, data) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM label_templates WHERE id = ? AND tenant_id = ?`,
      [templateId, tenantId]
    );
    if (!existing.length) throw AppError.notFound("LABEL_TEMPLATE_NOT_FOUND", "Label template not found");

    if (data.is_default) {
      await conn.query(`UPDATE label_templates SET is_default = 0 WHERE tenant_id = ?`, [tenantId]);
    }

    const fields = [];
    const values = [];
    const push = (column, value) => (fields.push(`${column} = ?`), values.push(value));
    if (data.name !== undefined) push("name", String(data.name).trim());
    if (data.paper_width_mm !== undefined) push("paper_width_mm", Number(data.paper_width_mm) || 50);
    if (data.paper_height_mm !== undefined) push("paper_height_mm", Number(data.paper_height_mm) || 30);
    if (data.dpi !== undefined) push("dpi", Number(data.dpi) || BARCODE_DPI);
    if (data.layout !== undefined) {
      const layout = Array.isArray(data.layout) ? data.layout : [];
      push("layout", JSON.stringify(layout.map((element, index) => normaliseElement(element, index))));
    }
    if (data.is_default !== undefined) push("is_default", data.is_default ? 1 : 0);
    if (data.is_active !== undefined) push("is_active", data.is_active ? 1 : 0);
    if (data.printer_id !== undefined) push("printer_id", data.printer_id || null);

    if (fields.length) {
      values.push(templateId, tenantId);
      await conn.query(
        `UPDATE label_templates SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`,
        values
      );
    }
    return getTemplate(tenantId, templateId);
  });
}

async function deleteTemplate(tenantId, templateId) {
  const { query } = db();
  const result = await query(`DELETE FROM label_templates WHERE id = ? AND tenant_id = ?`, [
    templateId,
    tenantId,
  ]);
  if (!result.affectedRows) throw AppError.notFound("LABEL_TEMPLATE_NOT_FOUND", "Label template not found");
  return { id: Number(templateId) };
}

module.exports = {
  ELEMENT_TYPES,
  BARCODE_DPI,
  mmToDots,
  patternToRaster,
  normaliseElement,
  orderElements,
  elementText,
  renderLabelDocument,
  renderLabelEscpos,
  listTemplates,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
};
