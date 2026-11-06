/**
 * Notification templates.
 *
 * A template binds a (channel, event key) pair to a subject/body pair with
 * `{{variable}}` placeholders. Tenants may override the built-in defaults by
 * creating their own row in `notification_templates`; the built-in catalogue
 * below is always available as a fallback so a freshly provisioned tenant
 * still receives readable messages.
 *
 * Rendering is pure and unit tested — see `test/analytics/notification-templates.test.js`.
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");

/** Channels the platform can deliver on. */
const CHANNELS = ["in_app", "email", "sms", "whatsapp", "push"];

/**
 * Built-in default template set.
 *
 * Every entry lists the variables it consumes so the notification engine can
 * tell a caller what to provide.
 */
const DEFAULT_TEMPLATES = {
  "order.paid": {
    title: "Order #{{order_no}} paid",
    subject: "Payment received for order #{{order_no}}",
    body: "Order #{{order_no}} was paid {{amount}} on {{method}}. Invoice {{invoice_no}} is ready.",
    variables: ["order_no", "amount", "method", "invoice_no"],
    severity: "success",
  },
  "order.ready": {
    title: "Order #{{order_no}} is ready",
    subject: "Order #{{order_no}} is ready for service",
    body: "Order #{{order_no}} ({{table}}) has been marked ready at {{time}}.",
    variables: ["order_no", "table", "time"],
    severity: "info",
  },
  "low_stock": {
    title: "Low stock: {{item}}",
    subject: "Low stock alert for {{item}}",
    body: "{{item}} is down to {{quantity}} {{unit}}. The reorder level is {{reorder_level}} {{unit}}.",
    variables: ["item", "quantity", "unit", "reorder_level"],
    severity: "warning",
  },
  "reservation.reminder": {
    title: "Reservation reminder",
    subject: "Reservation reminder for {{customer}}",
    body: "Hi {{customer}}, this is a reminder for your reservation on {{date}} at {{time}} for {{people}} people.",
    variables: ["customer", "date", "time", "people"],
    severity: "info",
  },
  "refund.requested": {
    title: "Refund requested",
    subject: "Refund of {{amount}} awaiting approval",
    body: "A refund of {{amount}} was requested for invoice {{invoice_no}} by {{requested_by}}. Reason: {{reason}}.",
    variables: ["amount", "invoice_no", "requested_by", "reason"],
    severity: "warning",
  },
  "shift.open": {
    title: "Shift opened",
    subject: "Shift opened at {{time}}",
    body: "{{username}} opened the shift at {{time}} with an opening float of {{opening_float}}.",
    variables: ["username", "time", "opening_float"],
    severity: "info",
  },
  "shift.close": {
    title: "Shift closed",
    subject: "Shift closed at {{time}}",
    body: "{{username}} closed the shift at {{time}}. Expected cash {{expected_cash}}, actual cash {{actual_cash}}, variance {{variance_amount}}.",
    variables: ["username", "time", "expected_cash", "actual_cash", "variance_amount"],
    severity: "info",
  },
  "gift_card.expiring": {
    title: "Gift card expiring",
    subject: "Gift card {{card_number}} expires soon",
    body: "Gift card {{card_number}} held by {{customer}} expires on {{expires_at}} with an outstanding balance of {{balance}}.",
    variables: ["card_number", "customer", "expires_at", "balance"],
    severity: "warning",
  },
  "new_review": {
    title: "New {{rating}}-star review",
    subject: "New customer review ({{rating}} stars)",
    body: "A customer left a {{rating}}-star review: {{remarks}}",
    variables: ["rating", "remarks"],
    severity: "info",
  },
  "payment.failed": {
    title: "Payment failed",
    subject: "Payment failed for order #{{order_no}}",
    body: "The payment of {{amount}} for order #{{order_no}} failed via {{method}}. Reason: {{reason}}.",
    variables: ["amount", "order_no", "method", "reason"],
    severity: "error",
  },
};

/** Every event key the built-in catalogue knows about. */
const DEFAULT_EVENT_KEYS = Object.keys(DEFAULT_TEMPLATES);

/**
 * Substitute `{{variable}}` placeholders.
 *
 * Unknown placeholders are left untouched so a partially rendered message is
 * visible as such rather than silently losing information.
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
 * Render the built-in default for an event key.
 * @param {string} eventKey
 * @param {object} [variables]
 * @param {string} [channel]
 * @returns {{title:string, body:string, subject:string, severity:string, source:"default"}}
 */
function renderDefault(eventKey, variables = {}, channel = "in_app") {
  const definition = DEFAULT_TEMPLATES[eventKey];
  if (!definition) {
    return {
      title: variables.title || eventKey,
      body: variables.body || "",
      subject: variables.title || eventKey,
      severity: variables.severity || "info",
      source: "default",
      channel,
    };
  }

  return {
    title: renderTemplate(definition.title, variables),
    body: renderTemplate(definition.body, variables),
    subject: renderTemplate(definition.subject, variables),
    severity: definition.severity || "info",
    source: "default",
    channel,
  };
}

/**
 * Resolve the effective template for a tenant / channel / event.
 *
 * A tenant row wins over the built-in catalogue. An inactive tenant row falls
 * back to the built-in default (disabling a template must not silence the
 * product completely).
 *
 * @param {number} tenantId
 * @param {string} channel
 * @param {string} eventKey
 * @param {object} [variables]
 * @returns {Promise<{title:string, body:string, subject:string, severity:string, source:string, channel:string}>}
 */
async function resolveTemplate(tenantId, channel, eventKey, variables = {}) {
  const row = await queryOne(
    `SELECT id, channel, event_key, name, subject_template, body_template, is_active
       FROM notification_templates
      WHERE tenant_id = ? AND event_key = ? AND channel = ?
      LIMIT 1`,
    [tenantId, eventKey, channel]
  );

  if (row && Number(row.is_active) === 1) {
    const fallback = renderDefault(eventKey, variables, channel);
    return {
      title: renderTemplate(row.subject_template || fallback.title, variables),
      body: renderTemplate(row.body_template || fallback.body, variables),
      subject: renderTemplate(row.subject_template || fallback.subject, variables),
      severity: variables.severity || fallback.severity,
      source: "tenant",
      channel,
      templateId: row.id,
    };
  }

  return renderDefault(eventKey, variables, channel);
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * List the templates of a tenant.
 * @param {number} tenantId
 * @returns {Promise<Array>}
 */
async function listTemplates(tenantId) {
  const rows = await query(
    `SELECT id, channel, event_key, name, subject_template, body_template, is_active, created_at, updated_at
       FROM notification_templates
      WHERE tenant_id = ?
      ORDER BY channel, event_key`,
    [tenantId]
  );
  return rows;
}

/**
 * Get one template of a tenant.
 * @param {number} tenantId
 * @param {number} id
 */
async function getTemplate(tenantId, id) {
  const row = await queryOne(
    `SELECT id, channel, event_key, name, subject_template, body_template, is_active, created_at, updated_at
       FROM notification_templates
      WHERE tenant_id = ? AND id = ?`,
    [tenantId, id]
  );
  if (!row) throw AppError.notFound("TEMPLATE_NOT_FOUND", "Notification template not found");
  return row;
}

/**
 * Create (or replace) a template.
 * @param {number} tenantId
 * @param {object} data
 */
async function createTemplate(tenantId, data) {
  const channel = CHANNELS.includes(data.channel) ? data.channel : "in_app";
  const eventKey = String(data.event_key || "").trim();
  if (!eventKey) throw AppError.badRequest("INVALID_EVENT_KEY", "event_key is required");

  const name = String(data.name || eventKey).trim();

  return withTransaction(async (conn) => {
    const [existing] = await conn.query(
      `SELECT id FROM notification_templates WHERE tenant_id = ? AND channel = ? AND event_key = ? LIMIT 1`,
      [tenantId, channel, eventKey]
    );

    if (existing && existing.length) {
      await conn.query(
        `UPDATE notification_templates
            SET name = ?, subject_template = ?, body_template = ?, is_active = ?
          WHERE tenant_id = ? AND id = ?`,
        [
          name,
          data.subject_template ?? null,
          data.body_template ?? null,
          data.is_active === false || data.is_active === 0 ? 0 : 1,
          tenantId,
          existing[0].id,
        ]
      );
      const [rows] = await conn.query(
        `SELECT id, channel, event_key, name, subject_template, body_template, is_active, created_at, updated_at
           FROM notification_templates WHERE tenant_id = ? AND id = ?`,
        [tenantId, existing[0].id]
      );
      return rows[0];
    }

    const [result] = await conn.query(
      `INSERT INTO notification_templates (tenant_id, channel, event_key, name, subject_template, body_template, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        channel,
        eventKey,
        name,
        data.subject_template ?? null,
        data.body_template ?? null,
        data.is_active === false || data.is_active === 0 ? 0 : 1,
      ]
    );
    const [rows] = await conn.query(
      `SELECT id, channel, event_key, name, subject_template, body_template, is_active, created_at, updated_at
         FROM notification_templates WHERE tenant_id = ? AND id = ?`,
      [tenantId, result.insertId]
    );
    return rows[0];
  });
}

/**
 * Update a template.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updateTemplate(tenantId, id, data) {
  const existing = await getTemplate(tenantId, id);
  const patch = {
    name: data.name !== undefined ? String(data.name).trim() : existing.name,
    subject_template: data.subject_template !== undefined ? data.subject_template : existing.subject_template,
    body_template: data.body_template !== undefined ? data.body_template : existing.body_template,
    is_active:
      data.is_active === undefined
        ? existing.is_active
        : data.is_active === false || data.is_active === 0
        ? 0
        : 1,
  };

  await query(
    `UPDATE notification_templates
        SET name = ?, subject_template = ?, body_template = ?, is_active = ?
      WHERE tenant_id = ? AND id = ?`,
    [patch.name, patch.subject_template, patch.body_template, patch.is_active, tenantId, id]
  );

  return getTemplate(tenantId, id);
}

/**
 * Delete a template.
 * @param {number} tenantId
 * @param {number} id
 */
async function deleteTemplate(tenantId, id) {
  await getTemplate(tenantId, id);
  await query("DELETE FROM notification_templates WHERE tenant_id = ? AND id = ?", [tenantId, id]);
  return { deleted: true, id };
}

/**
 * The full catalogue (built-in defaults + tenant overrides) for a tenant.
 * @param {number} tenantId
 */
async function listCatalogue(tenantId) {
  const tenantRows = await listTemplates(tenantId);
  const byKey = new Map();
  for (const row of tenantRows) {
    byKey.set(`${row.channel}:${row.event_key}`, {
      id: row.id,
      channel: row.channel,
      event_key: row.event_key,
      name: row.name,
      subject_template: row.subject_template,
      body_template: row.body_template,
      is_active: row.is_active,
      source: "tenant",
    });
  }

  const catalogue = [];
  for (const eventKey of DEFAULT_EVENT_KEYS) {
    const definition = DEFAULT_TEMPLATES[eventKey];
    for (const channel of CHANNELS) {
      const key = `${channel}:${eventKey}`;
      if (byKey.has(key)) {
        catalogue.push(byKey.get(key));
        continue;
      }
      catalogue.push({
        id: null,
        channel,
        event_key: eventKey,
        name: `${definition.title} (${channel})`,
        subject_template: definition.subject,
        body_template: definition.body,
        is_active: 1,
        variables: definition.variables,
        severity: definition.severity,
        source: "default",
      });
    }
  }

  return catalogue;
}

module.exports = {
  CHANNELS,
  DEFAULT_TEMPLATES,
  DEFAULT_EVENT_KEYS,
  renderTemplate,
  renderDefault,
  resolveTemplate,
  listTemplates,
  listCatalogue,
  getTemplate,
  createTemplate,
  updateTemplate,
  deleteTemplate,
};
