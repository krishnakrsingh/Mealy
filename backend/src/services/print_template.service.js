/**
 * Print templates per document type.
 *
 * A template is a body of text with `{{token}}` placeholders that are resolved
 * from the print payload. One template per document type can be the default.
 *
 * Document types: receipt, kot, bill, invoice, refund, void, delivery,
 * shift_z, label.
 */

const { AppError } = require("../utils/errors");
const formatter = require("./print_formatter.service");

let _pool = null;
function db() {
  if (!_pool) _pool = require("../db/pool");
  return _pool;
}

const DOCUMENT_TYPES = [
  "receipt",
  "kot",
  "bill",
  "invoice",
  "refund",
  "void",
  "delivery",
  "shift_z",
  "label",
];

const TEMPLATE_COLUMNS = `
  id, tenant_id, document_type, name, template_data, template_format, is_default, is_active,
  paper_size, copies, printer_id, print_mode, created_at, updated_at
`;

const PRINT_MODES = ["strip", "split", "single"];

/**
 * Pure: normalise a print mode value.
 * @param {string|undefined|null} value
 * @returns {string|null} strip | split | single | null (unset)
 */
function normalisePrintMode(value) {
  if (value === undefined || value === null || value === "") return null;
  const mode = String(value).toLowerCase();
  return PRINT_MODES.includes(mode) ? mode : null;
}

/**
 * List templates.
 * @param {number} tenantId
 * @param {object} [filters]
 */
async function listTemplates(tenantId, filters = {}) {
  const { query } = db();
  const params = [tenantId];
  let sql = `SELECT ${TEMPLATE_COLUMNS} FROM print_templates WHERE tenant_id = ?`;
  if (filters.documentType && DOCUMENT_TYPES.includes(filters.documentType)) {
    sql += " AND document_type = ?";
    params.push(filters.documentType);
  }
  sql += " ORDER BY document_type ASC, is_default DESC, name ASC";
  const rows = await query(sql, params);
  return rows.map((row) => ({ ...row, is_default: Number(row.is_default) ? 1 : 0 }));
}

/**
 * Fetch a template.
 */
async function getTemplate(tenantId, templateId) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT ${TEMPLATE_COLUMNS} FROM print_templates WHERE id = ? AND tenant_id = ?`,
    [templateId, tenantId]
  );
  if (!row) throw AppError.notFound("PRINT_TEMPLATE_NOT_FOUND", "Print template not found");
  return { ...row, is_default: Number(row.is_default) ? 1 : 0 };
}

/**
 * The default template of a document type (or null).
 */
async function getDefaultTemplate(tenantId, documentType) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT ${TEMPLATE_COLUMNS} FROM print_templates
      WHERE tenant_id = ? AND document_type = ? AND is_default = 1
      LIMIT 1`,
    [tenantId, documentType]
  );
  return row ? { ...row, is_default: 1 } : null;
}

/**
 * Create a template.
 */
async function createTemplate(tenantId, data) {
  const { withTransaction } = db();
  const documentType = data.document_type;
  if (!DOCUMENT_TYPES.includes(documentType)) {
    throw AppError.badRequest("INVALID_DOCUMENT_TYPE", `Unknown document type: ${documentType}`);
  }
  const name = String(data.name || "").trim();
  if (!name) throw AppError.badRequest("TEMPLATE_NAME_REQUIRED", "Template name is required");

  return withTransaction(async (conn) => {
    const isDefault = data.is_default ? 1 : 0;
    if (isDefault) {
      await conn.query(
        `UPDATE print_templates SET is_default = 0 WHERE tenant_id = ? AND document_type = ?`,
        [tenantId, documentType]
      );
    }

    const [result] = await conn.query(
      `INSERT INTO print_templates
         (tenant_id, document_type, name, template_data, template_format, is_default, is_active,
          paper_size, copies, printer_id, print_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        documentType,
        name,
        data.template_data === undefined || data.template_data === null ? null : String(data.template_data),
        ["text", "html", "json"].includes(data.template_format) ? data.template_format : "text",
        isDefault,
        data.is_active === false ? 0 : 1,
        Number(data.paper_size) || 80,
        Number(data.copies) || 1,
        data.printer_id || null,
        normalisePrintMode(data.print_mode),
      ]
    );

    const [rows] = await conn.query(
      `SELECT ${TEMPLATE_COLUMNS} FROM print_templates WHERE id = ? AND tenant_id = ?`,
      [result.insertId, tenantId]
    );
    return rows[0];
  });
}

/**
 * Update a template.
 */
async function updateTemplate(tenantId, templateId, data) {
  const { withTransaction } = db();
  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id, document_type FROM print_templates WHERE id = ? AND tenant_id = ?`,
      [templateId, tenantId]
    );
    if (!existing.length) throw AppError.notFound("PRINT_TEMPLATE_NOT_FOUND", "Print template not found");

    const documentType = existing[0].document_type;

    if (data.is_default) {
      await conn.query(
        `UPDATE print_templates SET is_default = 0 WHERE tenant_id = ? AND document_type = ?`,
        [tenantId, documentType]
      );
    }

    const fields = [];
    const values = [];
    const push = (column, value) => {
      fields.push(`${column} = ?`);
      values.push(value);
    };

    if (data.name !== undefined) push("name", String(data.name).trim());
    if (data.template_data !== undefined) push("template_data", data.template_data === null ? null : String(data.template_data));
    if (data.template_format !== undefined) push("template_format", ["text", "html", "json"].includes(data.template_format) ? data.template_format : "text");
    if (data.is_default !== undefined) push("is_default", data.is_default ? 1 : 0);
    if (data.is_active !== undefined) push("is_active", data.is_active ? 1 : 0);
    if (data.paper_size !== undefined) push("paper_size", Number(data.paper_size) || 80);
    if (data.copies !== undefined) push("copies", Number(data.copies) || 1);
    if (data.printer_id !== undefined) push("printer_id", data.printer_id || null);
    if (data.print_mode !== undefined) push("print_mode", normalisePrintMode(data.print_mode));

    if (fields.length) {
      values.push(templateId, tenantId);
      await conn.query(
        `UPDATE print_templates SET ${fields.join(", ")} WHERE id = ? AND tenant_id = ?`,
        values
      );
    }

    const [rows] = await conn.query(
      `SELECT ${TEMPLATE_COLUMNS} FROM print_templates WHERE id = ? AND tenant_id = ?`,
      [templateId, tenantId]
    );
    return rows[0];
  });
}

/**
 * Delete a template.
 */
async function deleteTemplate(tenantId, templateId) {
  const { query } = db();
  const result = await query(`DELETE FROM print_templates WHERE id = ? AND tenant_id = ?`, [
    templateId,
    tenantId,
  ]);
  if (!result.affectedRows) throw AppError.notFound("PRINT_TEMPLATE_NOT_FOUND", "Print template not found");
  return { id: Number(templateId) };
}

/**
 * Make a template the default of its document type.
 */
async function setDefaultTemplate(tenantId, templateId) {
  return updateTemplate(tenantId, templateId, { is_default: true });
}

/**
 * Render a template body against a payload.
 * @param {string} body template text with {{token}} placeholders
 * @param {object} payload
 */
function renderTemplateBody(body, payload) {
  return formatter.resolveTemplate(body, payload || {});
}

/**
 * Render the default template of a document type.
 */
async function renderDefaultTemplate(tenantId, documentType, payload) {
  const template = await getDefaultTemplate(tenantId, documentType);
  if (!template) return null;
  return {
    template_id: template.id,
    document_type: template.document_type,
    format: template.template_format,
    body: renderTemplateBody(template.template_data || "", payload),
  };
}

module.exports = {
  DOCUMENT_TYPES,
  PRINT_MODES,
  normalisePrintMode,
  listTemplates,
  getTemplate,
  getDefaultTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  setDefaultTemplate,
  renderTemplateBody,
  renderDefaultTemplate,
};
