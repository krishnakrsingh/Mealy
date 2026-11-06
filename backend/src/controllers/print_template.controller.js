const { AppError, asyncHandler } = require("../utils/errors");
const printTemplateService = require("../services/print_template.service");
const audit = require("../services/audit.service");

/**
 * GET /api/v1/print-templates
 */
const listTemplates = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printTemplateService.listTemplates(tenantId, {
      documentType: req.query.document_type,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/print-templates/:id
 */
const getTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printTemplateService.getTemplate(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-templates
 */
const createTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printTemplateService.createTemplate(tenantId, req.body);
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "print_template",
        entity_id: data.id,
        summary: `Print template created: ${data.document_type} / ${data.name}`,
        after: { document_type: data.document_type, name: data.name },
      },
      audit.contextFromRequest(req)
    );
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/print-templates/:id
 */
const updateTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printTemplateService.updateTemplate(tenantId, req.params.id, req.body);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/print-templates/:id
 */
const deleteTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printTemplateService.deleteTemplate(tenantId, req.params.id);
    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "print_template",
        entity_id: req.params.id,
        summary: "Print template deleted",
      },
      audit.contextFromRequest(req)
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-templates/:id/default
 */
const setDefaultTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printTemplateService.setDefaultTemplate(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-templates/:id/render
 * Preview a template with a payload.
 */
const renderTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const template = await printTemplateService.getTemplate(tenantId, req.params.id);
    const body = printTemplateService.renderTemplateBody(template.template_data || "", req.body.payload || {});
    return res.status(200).json({ success: true, data: { ...template, rendered: body } });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  listTemplates: asyncHandler(listTemplates),
  getTemplate: asyncHandler(getTemplate),
  createTemplate: asyncHandler(createTemplate),
  updateTemplate: asyncHandler(updateTemplate),
  deleteTemplate: asyncHandler(deleteTemplate),
  setDefaultTemplate: asyncHandler(setDefaultTemplate),
  renderTemplate: asyncHandler(renderTemplate),
};
