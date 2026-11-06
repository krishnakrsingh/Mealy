/**
 * E-mail templates and the per tenant SMTP settings (12.9).
 *
 * The SMTP password is encrypted at rest and is never part of a response.
 */

const { AppError } = require("../utils/errors");
const audit = require("../services/audit.service");
const templateService = require("../services/email_template.service");
const settingsService = require("../services/tenant_email_settings.service");
const emailService = require("../services/email_service.service");

/**
 * The templates of the tenant (the tenant rows + the built-in catalogue).
 */
exports.listTemplates = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const rows = await templateService.listEmailCatalogueDB(tenantId);
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Read one template.
 */
exports.getTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await templateService.getEmailTemplateDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Create a template.
 */
exports.createTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await templateService.createEmailTemplateDB(tenantId, {
      ...req.body,
      created_by: req.user?.username || null,
    });

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "email_template",
        entity_id: id,
        summary: `E-mail template "${req.body?.template_key}" created`,
        after: { template_key: req.body?.template_key },
      },
      audit.contextFromRequest(req)
    );

    const row = await templateService.getEmailTemplateDB(tenantId, id);
    return res.status(201).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update a template.
 */
exports.updateTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const row = await templateService.updateEmailTemplateDB(tenantId, id, req.body || {});

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "email_template",
        entity_id: id,
        summary: `E-mail template "${row.template_key}" updated`,
        after: { template_key: row.template_key, is_active: row.is_active },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete a template.
 */
exports.deleteTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const result = await templateService.deleteEmailTemplateDB(tenantId, id);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "email_template",
        entity_id: id,
        summary: "E-mail template deleted",
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The SMTP settings of the tenant — the password is never returned.
 */
exports.getSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const settings = await settingsService.getTenantEmailSettingsDB(tenantId);
    const smtp = await settingsService.resolveSmtpConfig(tenantId);
    const from = await settingsService.resolveFromName(tenantId);

    return res.status(200).json({
      success: true,
      data: {
        settings: settings || null,
        transport: {
          configured: smtp.configured,
          source: smtp.source,
          reason: smtp.reason || null,
        },
        from_name: from.name,
        from_source: from.source,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Store the SMTP settings of the tenant.
 */
exports.saveSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await settingsService.saveTenantEmailSettingsDB(tenantId, req.body || {});

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "tenant_email_settings",
        entity_id: id,
        summary: "Tenant SMTP settings updated",
        after: { host: req.body?.host, port: req.body?.port, from_name: req.body?.from_name },
      },
      audit.contextFromRequest(req)
    );

    const settings = await settingsService.getTenantEmailSettingsDB(tenantId);
    return res.status(200).json({ success: true, data: settings });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete the SMTP settings of the tenant (the platform SMTP is used again).
 */
exports.deleteSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await settingsService.deleteTenantEmailSettingsDB(tenantId);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "tenant_email_settings",
        entity_id: null,
        summary: "Tenant SMTP settings deleted",
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Send a test e-mail through the tenant transport.
 */
exports.sendTest = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { to, subject = "RestroPro test e-mail", body = "This is a test e-mail from RestroPro." } =
      req.body || {};

    const result = await emailService.sendRawEmail(tenantId, { to, subject, body, eventKey: "smtp.test" });

    await audit.record(
      {
        action: audit.ACTIONS.ACCESS,
        entity: "email",
        entity_id: null,
        summary: `Test e-mail attempted (${result.status})`,
        after: { status: result.status },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({
      success: true,
      data: {
        status: result.status,
        provider: result.provider,
        message_id: result.messageId,
        error: result.error,
        note: result.note || null,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Send an e-mail through one of the templates of the tenant.
 */
exports.send = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const { to, template_key = null, vars = {} } = req.body || {};

    const result = await emailService.sendEmail(tenantId, {
      to,
      templateKey: template_key,
      vars,
      eventKey: template_key,
    });

    return res.status(200).json({
      success: true,
      data: {
        status: result.status,
        provider: result.provider,
        message_id: result.messageId,
        error: result.error,
        note: result.note || null,
      },
    });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
