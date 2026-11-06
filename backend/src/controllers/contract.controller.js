const contract = require("../services/contract.service");
const { AppError } = require("../utils/errors");

function wrap(fn) {
  return async (req, res) => {
    try {
      return await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error(error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  };
}

/* contracts ---------------------------------------------------------------- */

exports.listContracts = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await contract.listContractsDB(tenantId, req.query || {});
  return res.status(200).json({ success: true, data: rows });
});

exports.getContract = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const row = await contract.getContractDB(tenantId, Number(req.params.id));
  return res.status(200).json({ success: true, data: row });
});

exports.createContract = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await contract.createContractDB(tenantId, req.body || {}, username);
  return res.status(201).json({ success: true, data: row });
});

exports.updateContract = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const result = await contract.updateContractDB(tenantId, Number(req.params.id), req.body || {}, username);
  return res.status(200).json({ success: true, data: result });
});

exports.printContract = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const templateId = req.query.template_id ? Number(req.query.template_id) : null;
  const data = await contract.renderContractPrintViewDB(
    tenantId,
    Number(req.params.id),
    templateId,
    req.query || {}
  );
  if (String(req.query.raw || "") === "1") {
    return res.status(200).type("html").send(data.html);
  }
  return res.status(200).json({ success: true, data });
});

/* documents ---------------------------------------------------------------- */

exports.uploadDocument = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await contract.uploadDocumentDB(tenantId, Number(req.params.id), req.body || {}, username);
  return res.status(201).json({ success: true, data: row });
});

exports.downloadDocument = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const row = await contract.downloadDocumentDB(tenantId, Number(req.params.docId));
  const buffer = Buffer.from(row.file_data || "", "base64");
  res.setHeader("Content-Type", row.mime_type || "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${row.file_name}"`);
  return res.status(200).send(buffer);
});

/* templates ---------------------------------------------------------------- */

exports.listTemplates = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const rows = await contract.listTemplatesDB(tenantId);
  return res.status(200).json({ success: true, data: rows });
});

exports.getTemplate = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const row = await contract.getTemplateDB(tenantId, Number(req.params.id));
  return res.status(200).json({ success: true, data: row });
});

exports.saveTemplate = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const row = await contract.saveTemplateDB(tenantId, req.body || {}, username);
  return res.status(req.body?.id ? 200 : 201).json({ success: true, data: row });
});

exports.deleteTemplate = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await contract.deleteTemplateDB(tenantId, Number(req.params.id));
  return res.status(200).json({ success: true, data: result });
});

exports.getPresets = wrap(async (req, res) => {
  const country = req.query.country || "IN";
  return res.status(200).json({
    success: true,
    data: {
      country: String(country).toUpperCase(),
      templates: contract.presetTemplatesFor(country),
      placeholders: contract.PRESET_PLACEHOLDERS,
    },
  });
});

exports.installPreset = wrap(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const username = req.user.username;
  const rows = await contract.installPresetDB(tenantId, req.body?.country || "IN", username);
  return res.status(201).json({ success: true, data: rows });
});
