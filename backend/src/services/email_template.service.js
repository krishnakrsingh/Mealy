/**
 * Per tenant e-mail templates.
 *
 * A template binds an event key ("order.paid", "reservation.reminder", ...)
 * to a subject and a body with `{{placeholder}}` placeholders. The tenant's
 * business details are merged into the variables automatically, so a template
 * can say `{{business_name}}` without the caller having to pass it.
 *
 * The built-in catalogue below is always available as a fallback, so a tenant
 * that never customised anything still receives a readable message.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");

/**
 * The built-in templates. Every entry lists the variables it consumes.
 */
const DEFAULT_TEMPLATES = Object.freeze({
  "order.paid": {
    name: "Order paid",
    subject: "Payment received for order #{{order_no}}",
    body: "Hi {{customer_name}}, we received {{amount}} for order #{{order_no}} ({{payment_method}}).\n\n{{business_name}}\n{{business_address}}\n{{business_phone}}",
    variables: ["order_no", "amount", "payment_method", "customer_name", "invoice_no"],
  },
  "order.ready": {
    name: "Order ready",
    subject: "Order #{{order_no}} is ready",
    body: "Hi {{customer_name}}, your order #{{order_no}} is ready for collection at {{business_name}}.\n\n{{business_address}}",
    variables: ["order_no", "customer_name", "business_name"],
  },
  "reservation.reminder": {
    name: "Reservation reminder",
    subject: "Reservation reminder for {{customer_name}}",
    body: "Hi {{customer_name}}, this is a reminder for your reservation on {{reservation_date}} at {{reservation_time}} for {{people}} people.\n\n{{business_name}}",
    variables: ["customer_name", "reservation_date", "reservation_time", "people"],
  },
  "invoice.receipt": {
    name: "Invoice receipt",
    subject: "Your receipt #{{invoice_no}} from {{business_name}}",
    body: "Hi {{customer_name}}, thank you for your payment of {{amount}}.\n\nInvoice: {{invoice_no}}\nDate: {{invoice_date}}\n\n{{business_name}}\n{{business_address}}",
    variables: ["invoice_no", "amount", "customer_name", "invoice_date"],
  },
  "refund.processed": {
    name: "Refund processed",
    subject: "Your refund of {{amount}} was processed",
    body: "Hi {{customer_name}}, we refunded {{amount}} to your {{payment_method}}.\n\n{{business_name}}",
    variables: ["amount", "customer_name", "payment_method"],
  },
});

/** The event keys of the built-in catalogue. */
const DEFAULT_EVENT_KEYS = Object.freeze(Object.keys(DEFAULT_TEMPLATES));

/**
 * Substitute the `{{placeholder}}` placeholders.
 *
 * An unknown placeholder is left untouched so a partially rendered template
 * is visible as such instead of silently losing information.
 *
 * @param {string} template
 * @param {object} [variables]
 * @returns {string}
 */
function renderTemplate(template, variables = {}) {
  if (template === null || template === undefined) return "";
  return String(template).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, token) => {
    const value = variables ? variables[token] : undefined;
    if (value === undefined || value === null) return match;
    return String(value);
  });
}

/**
 * The placeholders a template uses.
 * @param {string} template
 * @returns {string[]}
 */
function extractPlaceholders(template) {
  const out = [];
  const text = String(template || "");
  const re = /\{\{\s*([\w.]+)\s*\}\}/g;
  let match = re.exec(text);
  while (match) {
    if (!out.includes(match[1])) out.push(match[1]);
    match = re.exec(text);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * List the templates of a tenant.
 * @param {number} tenantId
 */
async function listEmailTemplatesDB(tenantId) {
  return query(
    `SELECT id, tenant_id, template_key, name, subject, body, is_active, created_at, updated_at
       FROM email_templates
      WHERE tenant_id = ?
      ORDER BY template_key ASC`,
    [tenantId]
  );
}

/**
 * Read one template of a tenant.
 * @param {number} tenantId
 * @param {number} id
 */
async function getEmailTemplateDB(tenantId, id) {
  const row = await queryOne(
    `SELECT id, tenant_id, template_key, name, subject, body, is_active, created_at, updated_at
       FROM email_templates
      WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  if (!row) throw AppError.notFound("EMAIL_TEMPLATE_NOT_FOUND", "E-mail template not found");
  return row;
}

/**
 * Create a template (the (tenant, template_key) pair is unique).
 * @param {number} tenantId
 * @param {object} data
 */
async function createEmailTemplateDB(tenantId, data = {}) {
  const templateKey = String(data.template_key || "").trim();
  if (!templateKey) throw AppError.badRequest("VALIDATION_ERROR", "template_key is required");

  const subject = String(data.subject || "").trim();
  const body = String(data.body || "");
  if (!subject) throw AppError.badRequest("VALIDATION_ERROR", "subject is required");
  if (!body) throw AppError.badRequest("VALIDATION_ERROR", "body is required");

  const existing = await queryOne(
    `SELECT id FROM email_templates WHERE tenant_id = ? AND template_key = ? LIMIT 1`,
    [tenantId, templateKey]
  );
  if (existing) {
    throw AppError.conflict(
      "EMAIL_TEMPLATE_EXISTS",
      `A template with the key "${templateKey}" already exists — update it instead`
    );
  }

  const rows = await query(
    `INSERT INTO email_templates (tenant_id, template_key, name, subject, body, is_active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      templateKey,
      String(data.name || templateKey).trim(),
      subject,
      body,
      data.is_active === false || data.is_active === 0 ? 0 : 1,
      data.created_by || null,
    ]
  );
  return rows.insertId;
}

/**
 * Update a template.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updateEmailTemplateDB(tenantId, id, data = {}) {
  const existing = await getEmailTemplateDB(tenantId, id);

  await query(
    `UPDATE email_templates
        SET template_key = ?, name = ?, subject = ?, body = ?, is_active = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      data.template_key !== undefined ? String(data.template_key).trim() : existing.template_key,
      data.name !== undefined ? String(data.name).trim() : existing.name,
      data.subject !== undefined ? String(data.subject).trim() : existing.subject,
      data.body !== undefined ? String(data.body) : existing.body,
      data.is_active !== undefined
        ? data.is_active === false || data.is_active === 0
          ? 0
          : 1
        : existing.is_active,
      id,
      tenantId,
    ]
  );

  return getEmailTemplateDB(tenantId, id);
}

/**
 * Delete a template.
 * @param {number} tenantId
 * @param {number} id
 */
async function deleteEmailTemplateDB(tenantId, id) {
  await getEmailTemplateDB(tenantId, id);
  await query(`DELETE FROM email_templates WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return { deleted: true, id };
}

/**
 * The effective template of a tenant for an event key.
 *
 * The tenant row wins; the built-in catalogue is the fallback.
 *
 * @param {number} tenantId
 * @param {string} templateKey
 * @returns {Promise<{template_key:string, name:string, subject:string, body:string, source:string, variables:string[]}>}
 */
async function resolveEmailTemplateDB(tenantId, templateKey) {
  const row = await queryOne(
    `SELECT id, template_key, name, subject, body, is_active
       FROM email_templates
      WHERE tenant_id = ? AND template_key = ?
      LIMIT 1`,
    [tenantId, templateKey]
  );

  if (row && Number(row.is_active) === 1) {
    return {
      id: row.id,
      template_key: row.template_key,
      name: row.name,
      subject: row.subject,
      body: row.body,
      source: "tenant",
      variables: [...new Set([...extractPlaceholders(row.subject), ...extractPlaceholders(row.body)])],
    };
  }

  const fallback = DEFAULT_TEMPLATES[templateKey];
  if (!fallback) {
    throw AppError.notFound("EMAIL_TEMPLATE_NOT_FOUND", `No e-mail template for "${templateKey}"`);
  }

  return {
    id: row ? row.id : null,
    template_key: templateKey,
    name: fallback.name,
    subject: fallback.subject,
    body: fallback.body,
    source: "default",
    variables: fallback.variables,
  };
}

/**
 * The catalogue of the templates of a tenant (the tenant rows + the built-in
 * defaults that the tenant did not override).
 *
 * @param {number} tenantId
 */
async function listEmailCatalogueDB(tenantId) {
  const rows = await listEmailTemplatesDB(tenantId);
  const byKey = new Map(rows.map((row) => [row.template_key, row]));

  const catalogue = [];
  for (const key of DEFAULT_EVENT_KEYS) {
    const definition = DEFAULT_TEMPLATES[key];
    const row = byKey.get(key);
    if (row) {
      catalogue.push({
        ...row,
        source: "tenant",
        variables: [...new Set([...extractPlaceholders(row.subject), ...extractPlaceholders(row.body)])],
      });
      continue;
    }
    catalogue.push({
      id: null,
      template_key: key,
      name: definition.name,
      subject: definition.subject,
      body: definition.body,
      is_active: 1,
      source: "default",
      variables: definition.variables,
    });
  }

  for (const row of rows) {
    if (DEFAULT_EVENT_KEYS.includes(row.template_key)) continue;
    catalogue.push({
      ...row,
      source: "tenant",
      variables: [...new Set([...extractPlaceholders(row.subject), ...extractPlaceholders(row.body)])],
    });
  }

  return catalogue;
}

module.exports = {
  DEFAULT_TEMPLATES,
  DEFAULT_EVENT_KEYS,
  renderTemplate,
  extractPlaceholders,
  listEmailTemplatesDB,
  getEmailTemplateDB,
  createEmailTemplateDB,
  updateEmailTemplateDB,
  deleteEmailTemplateDB,
  resolveEmailTemplateDB,
  listEmailCatalogueDB,
};
