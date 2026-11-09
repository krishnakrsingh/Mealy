/**
 * E-mail delivery.
 *
 * `sendEmail(tenantId, { to, templateKey, vars })` is the single entry point:
 *
 *   1. the template of the tenant is resolved (built-in fallback included),
 *   2. the business details of the tenant are merged into the variables,
 *   3. the SMTP transport of the tenant is used, the platform SMTP is the
 *      fallback,
 *   4. the result is written to `notification_logs` with a TRUTHFUL status.
 *
 * TRUTHFUL STATUS
 * ---------------
 *   sent       the SMTP server accepted the message
 *   suppressed the tenant has no SMTP transport — nothing was sent
 *   failed     the SMTP server rejected the message
 *
 * "sent" is never reported when nothing was handed over to an SMTP server.
 */

const nodemailer = require("nodemailer");
const { query } = require("../db/pool");
const emailTemplates = require("./email_template.service");
const emailSettings = require("./tenant_email_settings.service");
const { assertSafeSmtpHost } = require("../utils/urlSafety");

/** The statuses of `notification_logs.status`. */
const STATUS = Object.freeze({
  QUEUED: "queued",
  SENT: "sent",
  DELIVERED: "delivered",
  FAILED: "failed",
  SUPPRESSED: "suppressed",
});

/**
 * The business details of a tenant, merged into every template.
 * @param {number} tenantId
 * @returns {Promise<object>}
 */
async function buildBusinessVars(tenantId) {
  const [businessName, from] = await Promise.all([
    emailSettings.resolveBusinessName(tenantId),
    emailSettings.resolveFromName(tenantId),
  ]);

  return {
    business_name: businessName || from.name,
    business_email: null,
    business_phone: null,
    business_address: null,
  };
}

/**
 * Merge the business details into the variables of a template.
 * The explicit variables always win.
 *
 * @param {object} businessVars
 * @param {object} vars
 * @returns {object}
 */
function mergeVars(businessVars, vars) {
  const merged = { ...(businessVars || {}) };
  for (const [key, value] of Object.entries(vars || {})) {
    if (value !== undefined && value !== null && value !== "") merged[key] = value;
  }
  return merged;
}

/**
 * Write the delivery result to `notification_logs`.
 *
 * @param {number} tenantId
 * @param {object} entry
 */
async function logDelivery(tenantId, entry = {}) {
  try {
    await query(
      `INSERT INTO notification_logs
         (tenant_id, channel, event_key, recipient, destination, status, provider,
          provider_message_id, error_message, cost, attempt_count, meta)
       VALUES (?, 'email', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        tenantId,
        entry.eventKey || null,
        entry.recipient || null,
        entry.destination || null,
        entry.status,
        entry.provider || null,
        entry.providerMessageId || null,
        entry.error ? String(entry.error).slice(0, 1000) : null,
        Number(entry.attemptCount || 1),
        entry.meta ? JSON.stringify(entry.meta).slice(0, 4000) : null,
      ]
    );
  } catch (error) {
    console.error("[email] could not write the delivery log:", error.message);
  }
}

/**
 * Send an e-mail.
 *
 * @param {number} tenantId
 * @param {{to:string|string[], templateKey?:string, subject?:string, body?:string, vars?:object, eventKey?:string}} payload
 * @returns {Promise<{status:string, provider:string, messageId:string|null, error:string|null, subject:string, body:string}>}
 */
async function sendEmail(tenantId, payload = {}) {
  const to = payload.to;
  const recipients = Array.isArray(to) ? to.filter(Boolean) : to ? [String(to)] : [];

  if (!recipients.length) {
    const result = {
      status: STATUS.SUPPRESSED,
      provider: "email",
      messageId: null,
      error: "NO_DESTINATION",
      subject: payload.subject || "",
      body: payload.body || "",
    };
    await logDelivery(tenantId, {
      eventKey: payload.eventKey || payload.templateKey || null,
      status: result.status,
      provider: result.provider,
      error: result.error,
      destination: null,
    });
    return result;
  }

  let subject = payload.subject || "";
  let body = payload.body || "";
  let templateKey = payload.templateKey || payload.eventKey || null;

  if (templateKey && (!subject || !body)) {
    const template = await emailTemplates.resolveEmailTemplateDB(tenantId, templateKey);
    const businessVars = await buildBusinessVars(tenantId);
    const vars = mergeVars(businessVars, payload.vars);
    subject = subject || emailTemplates.renderTemplate(template.subject, vars);
    body = body || emailTemplates.renderTemplate(template.body, vars);
  }

  const smtp = await emailSettings.resolveSmtpConfig(tenantId);
  const fromName = await emailSettings.resolveFromName(tenantId);

  if (!smtp.configured) {
    const result = {
      status: STATUS.SUPPRESSED,
      provider: "email",
      messageId: null,
      error: smtp.reason || "SMTP_NOT_CONFIGURED",
      subject,
      body,
      note: "No SMTP transport is configured for this tenant — nothing was sent.",
    };
    await logDelivery(tenantId, {
      eventKey: templateKey,
      status: result.status,
      provider: result.provider,
      error: result.error,
      recipient: fromName.name,
      destination: recipients.join(", "),
      meta: { smtp_source: smtp.source },
    });
    return result;
  }

  try {
    // Tenant-controlled SMTP host — refuse private/internal addresses
    // (SSRF via nodemailer). A blocked host fails the send with a truthful
    // "failed" status; the port is the tenant's SMTP port (host guard only).
    // NOTE: notification_channel.service.js has its own SMTP path outside
    // this agent's ownership and was not changed here.
    await assertSafeSmtpHost(smtp.host);

    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: Boolean(smtp.secure),
      auth: { user: smtp.user, pass: smtp.pass },
    });

    const info = await transporter.sendMail({
      from: `"${fromName.name}" <${smtp.from}>`,
      to: recipients.join(", "),
      subject,
      text: body,
    });

    const result = {
      status: STATUS.SENT,
      provider: "email",
      messageId: info && info.messageId ? String(info.messageId) : null,
      error: null,
      subject,
      body,
      note: "The message was handed over to the SMTP server.",
    };

    await logDelivery(tenantId, {
      eventKey: templateKey,
      status: result.status,
      provider: result.provider,
      providerMessageId: result.messageId,
      recipient: fromName.name,
      destination: recipients.join(", "),
      meta: { smtp_source: smtp.source },
    });

    return result;
  } catch (error) {
    const result = {
      status: STATUS.FAILED,
      provider: "email",
      messageId: null,
      error: error.message,
      subject,
      body,
      note: "The SMTP server rejected the message.",
    };

    await logDelivery(tenantId, {
      eventKey: templateKey,
      status: result.status,
      provider: result.provider,
      error: result.error,
      recipient: fromName.name,
      destination: recipients.join(", "),
      meta: { smtp_source: smtp.source },
    });

    return result;
  }
}

/**
 * Send a raw e-mail (no template).
 * @param {number} tenantId
 * @param {{to:string, subject:string, body:string}} payload
 */
async function sendRawEmail(tenantId, payload = {}) {
  return sendEmail(tenantId, { ...payload, eventKey: payload.eventKey || null });
}

module.exports = {
  STATUS,
  buildBusinessVars,
  mergeVars,
  logDelivery,
  sendEmail,
  sendRawEmail,
};
