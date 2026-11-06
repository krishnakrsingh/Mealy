const { AppError, asyncHandler } = require("../utils/errors");
const labelService = require("../services/label.service");
const printJobService = require("../services/print_job.service");
const audit = require("../services/audit.service");

/**
 * GET /api/v1/labels
 */
const listTemplates = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await labelService.listTemplates(tenantId, { activeOnly: req.query.active === "true" });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/labels/:id
 */
const getTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await labelService.getTemplate(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/labels
 */
const createTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await labelService.createTemplate(tenantId, req.body, req.user.username);
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "label_template",
        entity_id: data.id,
        summary: `Label template created: ${data.name}`,
      },
      audit.contextFromRequest(req)
    );
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/labels/:id
 */
const updateTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await labelService.updateTemplate(tenantId, req.params.id, req.body);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/labels/:id
 */
const deleteTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await labelService.deleteTemplate(tenantId, req.params.id);
    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "label_template",
        entity_id: req.params.id,
        summary: "Label template deleted",
      },
      audit.contextFromRequest(req)
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/labels/:id/render
 * Render the layout with the given data. Returns the preview lines and the
 * ESC/POS payload (base64) without queueing a print job.
 */
const renderTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const template = await labelService.getTemplate(tenantId, req.params.id);
    const data = req.body.data || {};
    const buffer = labelService.renderLabelEscpos(template, data, req.body.options || {});
    const document = labelService.renderLabelDocument(template, data, req.body.options || {});
    return res.status(200).json({
      success: true,
      data: {
        lines: document.lines,
        blocks: document.blocks.map((block) =>
          block.type === "raster"
            ? { ...block, data: block.data.toString("base64") }
            : block
        ),
        payload_base64: buffer.toString("base64"),
        bytes: buffer.length,
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/labels/:id/print
 * Queue a label print job for the template's printer (or the browser queue).
 */
const printTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const template = await labelService.getTemplate(tenantId, req.params.id);
    const data = req.body.data || {};
    const buffer = labelService.renderLabelEscpos(template, data, req.body.options || {});
    const job = await printJobService.createPrintJob(tenantId, {
      printer_id: template.printer_id || null,
      job_type: "other",
      payload: buffer,
      payload_encoding: "base64",
      paper_size: 80,
      document: { documentType: "label", templateId: template.id, lines: labelService.renderLabelDocument(template, data).lines },
      created_by: req.user.username,
      source: "labels",
    });
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "print_job",
        entity_id: job.id,
        summary: `Label queued for printing (template ${template.name})`,
      },
      audit.contextFromRequest(req)
    );
    return res.status(201).json({ success: true, data: job });
  } catch (error) {
    if (error && error.status) throw error;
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
  renderTemplate: asyncHandler(renderTemplate),
  printTemplate: asyncHandler(printTemplate),
};
