/**
 * AI features — HTTP layer.
 *
 * Every endpoint is tenant-scoped, authenticated and scope-checked. Without a
 * configured provider key every AI endpoint answers with a clear
 * "not configured" error — it never invents an answer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const { query } = require("../db/pool");
const provider = require("../services/ai_provider.service");
const assistant = require("../services/ai_assistant.service");
const reportService = require("../services/ai_report.service");
const importService = require("../services/ai_import.service");
const warnings = require("../services/ai_warnings.service");
const anomaly = require("../services/ai_anomaly.service");
const proposals = require("../services/ai_write_proposal.service");
const tools = require("../services/ai_tools.service");
const tenantSettings = require("../services/tenant_settings.service");

/**
 * Wrap a handler so an AppError reaches the global error handler.
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      console.error("[ai]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * The tenant of the request.
 * @param {object} req
 */
function tenantOf(req) {
  return req.user.tenant_id;
}

/**
 * The acting user.
 * @param {object} req
 */
function usernameOf(req) {
  return req.user.username || null;
}

/**
 * Build the language-model adapter of the import pipeline.
 *
 * The pipeline stays pure: this is the only place that talks to the provider.
 *
 * @param {number} tenantId
 * @param {string} username
 * @returns {Function}
 */
function makeLlm(tenantId, username) {
  return async function llm(request = {}) {
    const task = request.task || "reporting";
    let content = request.user || "";

    if (request.image) {
      const url = `data:${request.mimeType || "image/jpeg"};base64,${request.image}`;
      content = [
        { type: "text", text: request.user || "Extract the data from this document." },
        { type: "image_url", image_url: { url } },
      ];
    } else if (request.mimeType === "application/pdf" && request.document) {
      content = [
        { type: "text", text: request.user || "Extract the data from this document." },
        {
          type: "file",
          file: { filename: request.filename || "document.pdf", file_data: request.document },
        },
      ];
    }

    const result = await provider.chat({
      tenantId,
      task,
      username,
      messages: [
        { role: "system", content: request.system || "You are a precise data extraction assistant." },
        { role: "user", content },
      ],
    });

    return { content: result.content };
  };
}

/**
 * Read the image of the request: an uploaded file or a base64 body.
 * @param {object} req
 * @returns {{image:?string, mimeType:string, filename:?string}}
 */
function readImage(req) {
  const file = (req.files && (req.files.image || req.files.file || req.files.photo)) || null;
  if (file && file.data) {
    return {
      image: Buffer.from(file.data).toString("base64"),
      mimeType: file.mimetype || "image/jpeg",
      filename: file.name || null,
    };
  }

  const base64 = req.body?.image_base64 || req.body?.image || null;
  if (base64) {
    const cleaned = String(base64).replace(/^data:[^;]+;base64,/, "");
    return {
      image: cleaned,
      mimeType: req.body?.mime_type || "image/jpeg",
      filename: req.body?.filename || null,
    };
  }

  return { image: null, mimeType: req.body?.mime_type || "image/jpeg", filename: null };
}

/* -------------------------------------------------------------------------- */
/* Status and health                                                           */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/ai/status
 * Is the AI available for this tenant, and how much of the quota is left?
 */
exports.getStatus = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const [quota, configured, enabled] = await Promise.all([
    provider.getQuotaState(tenantId),
    provider.isConfigured(tenantId),
    provider.isTenantEnabled(tenantId),
  ]);

  return res.status(200).json({
    success: true,
    data: {
      configured,
      enabled,
      reason: configured ? null : provider.ERROR_CODES.NOT_CONFIGURED,
      quota: {
        usage: quota.usage,
        limits: quota.limits,
        remaining: quota.remaining,
        exhausted: quota.exhausted,
      },
      profiles: provider.TASKS,
    },
  });
});

/**
 * GET /api/v1/ai/health
 * Can the configured provider be reached?
 */
exports.getHealth = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const health = await provider.healthCheck(tenantId);
  return res.status(200).json({ success: true, data: health });
});

/**
 * GET /api/v1/ai/tools
 * The catalogue of the read-only tools the assistant can call.
 */
exports.listTools = handle(async (req, res) => {
  return res.status(200).json({ success: true, data: tools.listTools() });
});

/* -------------------------------------------------------------------------- */
/* The assistant                                                               */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/ai/assistant/chat
 */
exports.chat = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);
  const currency = await tenantSettings.getCurrency(tenantId);

  const result = await assistant.runAssistant({
    tenantId,
    username,
    question: req.body?.question,
    conversationId: req.body?.conversation_id ? Number(req.body.conversation_id) : null,
    currency,
  });

  return res.status(200).json({ success: true, data: result });
});

/**
 * GET /api/v1/ai/assistant/conversations
 */
exports.listConversations = handle(async (req, res) => {
  const rows = await assistant.listConversations(tenantOf(req), usernameOf(req), {
    limit: req.query.limit,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * GET /api/v1/ai/assistant/conversations/:id
 */
exports.getConversation = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const messages = await assistant.listMessages(tenantId, Number(req.params.id));
  if (!messages.length) {
    throw AppError.notFound("AI_CONVERSATION_NOT_FOUND", "Conversation not found");
  }
  return res.status(200).json({ success: true, data: messages });
});

/**
 * DELETE /api/v1/ai/assistant/conversations/:id
 */
exports.deleteConversation = handle(async (req, res) => {
  const deleted = await assistant.deleteConversation(
    tenantOf(req),
    usernameOf(req),
    Number(req.params.id)
  );
  if (!deleted) {
    throw AppError.notFound("AI_CONVERSATION_NOT_FOUND", "Conversation not found");
  }
  return res.status(200).json({ success: true, data: { deleted: true } });
});

/* -------------------------------------------------------------------------- */
/* The natural language report                                                 */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/ai/report
 */
exports.report = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);

  const data = await reportService.answerReportQuestion({
    tenantId,
    username,
    question: req.body?.question,
    type: req.body?.type || "today",
    from: req.body?.from || null,
    to: req.body?.to || null,
  });

  return res.status(200).json({ success: true, data });
});

/* -------------------------------------------------------------------------- */
/* The imports                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * POST /api/v1/ai/import/menu-photo
 * Extract the dishes of a menu photo. The image is never stored.
 */
exports.importMenuPhoto = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);
  const llm = makeLlm(tenantId, username);
  const { image, mimeType } = readImage(req);

  if (!image) {
    throw AppError.badRequest("AI_IMPORT_NO_IMAGE", "Please upload a menu image.");
  }

  const proposals = await importService.extractMenuFromImage({ image, mimeType, llm });
  const currency = await tenantSettings.getCurrency(tenantId);

  const records = proposals.map((proposal) => ({ values: proposal, issues: [], valid: proposal.valid }));
  const staged = await importService.stageImport({
    tenantId,
    username,
    kind: "menu",
    sourceKind: "image",
    records,
  });

  return res.status(200).json({
    success: true,
    data: {
      stagedId: staged.id,
      kind: "menu",
      currency,
      proposals,
      categories: await importService.listCategories(tenantId),
    },
  });
});

/**
 * POST /api/v1/ai/import/recipe-photo
 * Extract the ingredients of a recipe photo and match them against the stock.
 */
exports.importRecipePhoto = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);
  const llm = makeLlm(tenantId, username);
  const { image, mimeType } = readImage(req);

  if (!image) {
    throw AppError.badRequest("AI_IMPORT_NO_IMAGE", "Please upload a recipe image.");
  }

  const inventoryItems = await importService.listInventoryItems(tenantId);
  const proposals = await importService.extractRecipeFromImage({ image, mimeType, llm, inventoryItems });

  const records = proposals.map((proposal) => ({ values: proposal, issues: [], valid: proposal.valid }));
  const staged = await importService.stageImport({
    tenantId,
    username,
    kind: "recipe",
    sourceKind: "image",
    records,
  });

  return res.status(200).json({
    success: true,
    data: {
      stagedId: staged.id,
      kind: "recipe",
      proposals,
      inventoryItems,
    },
  });
});

/**
 * POST /api/v1/ai/import/columns
 * Map unknown headers onto the fields of an import.
 */
exports.suggestColumns = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);
  const llm = makeLlm(tenantId, username);

  const headers = Array.isArray(req.body?.headers) ? req.body.headers.map(String) : [];
  if (!headers.length) {
    throw AppError.badRequest("AI_IMPORT_NO_HEADERS", "Please send the headers of the file.");
  }

  const fields =
    req.body?.kind === "recipe" ? importService.RECIPE_FIELDS : importService.MENU_FIELDS;

  const suggestion = await importService.suggestColumnMapping({ headers, fields, llm });

  return res.status(200).json({
    success: true,
    data: {
      headers,
      fields: fields.map((field) => ({ name: field.name, label: field.label, required: field.required })),
      mapping: suggestion.mapping,
      unmapped: suggestion.unmapped,
      needsReview: importService.mappingNeedsReview(fields, suggestion.mapping),
      source: suggestion.source,
    },
  });
});

/**
 * POST /api/v1/ai/import/pipeline
 * The multi-modal import: CSV, pasted text, a PDF or an image.
 */
exports.runImportPipeline = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);
  const llm = makeLlm(tenantId, username);

  const kind = req.body?.kind === "recipe" ? "recipe" : "menu";
  const fields = kind === "recipe" ? importService.RECIPE_FIELDS : importService.MENU_FIELDS;
  const { image, mimeType, filename } = readImage(req);

  const source = {
    kind: req.body?.source_kind || null,
    text: req.body?.text || req.body?.csv || null,
    base64: image,
    mimeType,
    filename,
  };

  const inventoryItems =
    kind === "recipe" ? await importService.listInventoryItems(tenantId) : [];

  const result = await importService.runImportPipeline({
    source,
    llm,
    fields,
    mode: kind,
    inventoryItems,
    mapping: req.body?.mapping || null,
  });

  if (result.phase === "ready" || result.phase === "review") {
    const staged = await importService.stageImport({
      tenantId,
      username,
      kind,
      sourceKind: result.sourceKind,
      records: result.records,
      mapping: result.mapping,
    });
    return res.status(200).json({
      success: true,
      data: { ...result, stagedId: staged.id },
    });
  }

  return res.status(200).json({ success: true, data: result });
});

/**
 * GET /api/v1/ai/import/staged
 */
exports.listStaged = handle(async (req, res) => {
  const rows = await importService.listStagedImports(tenantOf(req), { limit: req.query.limit });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/ai/import/commit
 * Apply a confirmed import. Everything happens in one transaction.
 */
exports.commitImport = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const username = usernameOf(req);

  const records = Array.isArray(req.body?.records) ? req.body.records : [];
  if (!records.length) {
    throw AppError.badRequest("AI_IMPORT_EMPTY", "There is nothing to import.");
  }

  const kind = req.body?.kind === "recipe" ? "recipe" : "menu";
  const result = await importService.commitImport({
    tenantId,
    username,
    kind,
    stagedId: req.body?.staged_id ? Number(req.body.staged_id) : null,
    records,
  });

  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* The warnings                                                                */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/ai/warnings
 */
exports.listWarnings = handle(async (req, res) => {
  const rows = await warnings.listWarnings(tenantOf(req), {
    acknowledged: req.query.acknowledged,
    severity: req.query.severity,
    ruleCode: req.query.rule_code,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/ai/warnings/evaluate
 * Run the rules engine against an event without storing anything.
 */
exports.evaluateWarnings = handle(async (req, res) => {
  const found = warnings.evaluateWarnings(req.body?.event || "sale", req.body?.context || {});
  return res.status(200).json({ success: true, data: found });
});

/**
 * POST /api/v1/ai/warnings/:id/acknowledge
 */
exports.acknowledgeWarning = handle(async (req, res) => {
  const ok = await warnings.acknowledgeWarning(
    tenantOf(req),
    Number(req.params.id),
    usernameOf(req)
  );
  if (!ok) throw AppError.notFound("AI_WARNING_NOT_FOUND", "Warning not found");
  return res.status(200).json({ success: true, data: { acknowledged: true } });
});

/* -------------------------------------------------------------------------- */
/* The anomalies                                                               */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/ai/anomalies
 */
exports.listAnomalies = handle(async (req, res) => {
  const rows = await anomaly.listAnomalies(tenantOf(req), {
    type: req.query.type,
    severity: req.query.severity,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * POST /api/v1/ai/anomalies/scan
 */
exports.scanAnomalies = handle(async (req, res) => {
  const found = await anomaly.scanAnomalies(tenantOf(req), {
    hours: req.body?.hours,
    notify: req.body?.notify !== false,
  });
  return res.status(200).json({ success: true, data: found });
});

/**
 * POST /api/v1/ai/anomalies/:id/acknowledge
 */
exports.acknowledgeAnomaly = handle(async (req, res) => {
  const ok = await anomaly.acknowledgeAnomaly(tenantOf(req), Number(req.params.id));
  if (!ok) throw AppError.notFound("AI_ANOMALY_NOT_FOUND", "Anomaly not found");
  return res.status(200).json({ success: true, data: { acknowledged: true } });
});

/* -------------------------------------------------------------------------- */
/* The write proposals                                                         */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/ai/proposals
 */
exports.listProposals = handle(async (req, res) => {
  const rows = await proposals.listProposals(tenantOf(req), {
    status: req.query.status,
    operation: req.query.operation,
    limit: req.query.limit,
    offset: req.query.offset,
  });
  return res.status(200).json({ success: true, data: rows });
});

/**
 * GET /api/v1/ai/proposals/operations
 * The allow-list of the write operations.
 */
exports.listOperations = handle(async (req, res) => {
  const data = proposals.OPERATION_NAMES.map((name) => ({
    name,
    description: proposals.OPERATIONS[name].description,
    scope: proposals.OPERATIONS[name].scope,
  }));
  return res.status(200).json({ success: true, data });
});

/**
 * POST /api/v1/ai/proposals
 * Store a proposal. Nothing is applied.
 */
exports.createProposal = handle(async (req, res) => {
  const proposal = await proposals.createProposal({
    tenantId: tenantOf(req),
    username: usernameOf(req),
    operation: req.body?.operation,
    payload: req.body?.payload || {},
    summary: req.body?.summary || null,
  });
  return res.status(201).json({ success: true, data: proposal });
});

/**
 * POST /api/v1/ai/proposals/:id/approve
 */
exports.approveProposal = handle(async (req, res) => {
  const applied = await proposals.approveProposal(
    tenantOf(req),
    Number(req.params.id),
    usernameOf(req)
  );
  return res.status(200).json({ success: true, data: applied });
});

/**
 * POST /api/v1/ai/proposals/:id/reject
 */
exports.rejectProposal = handle(async (req, res) => {
  const rejected = await proposals.rejectProposal(
    tenantOf(req),
    Number(req.params.id),
    usernameOf(req)
  );
  return res.status(200).json({ success: true, data: rejected });
});

/* -------------------------------------------------------------------------- */
/* The usage and the settings                                                  */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/ai/usage
 * The metered usage of the tenant.
 */
exports.getUsage = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const quota = await provider.getQuotaState(tenantId);
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);

  const rows = await query(
    `SELECT id, username, profile, task, model, prompt_tokens, completion_tokens,
            total_tokens, duration_ms, status, error_code, created_at
       FROM ai_usage_log
      WHERE tenant_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?`,
    [tenantId, limit]
  );

  return res.status(200).json({
    success: true,
    data: { quota, calls: rows },
  });
});

/**
 * GET /api/v1/ai/settings
 */
exports.getSettings = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const settings = await provider.getTenantSettings(tenantId);
  const enabled = await provider.isTenantEnabled(tenantId);
  return res.status(200).json({
    success: true,
    data: { ...settings, is_enabled: enabled },
  });
});

/**
 * PUT /api/v1/ai/settings
 * The quotas and the hard switch of the tenant.
 */
exports.updateSettings = handle(async (req, res) => {
  const tenantId = tenantOf(req);
  const body = req.body || {};

  if (body.is_enabled !== undefined && body.is_enabled !== null) {
    const enabled = body.is_enabled === true || body.is_enabled === 1 || body.is_enabled === "true";
    await query(
      "UPDATE tenants SET ai_enabled = ? WHERE id = ?",
      [enabled ? 1 : 0, tenantId]
    );
  }

  const settings = await provider.updateTenantSettings(tenantId, {
    daily_call_limit: body.daily_call_limit,
    daily_token_limit: body.daily_token_limit,
    monthly_call_limit: body.monthly_call_limit,
    monthly_token_limit: body.monthly_token_limit,
    default_profile: body.default_profile,
    disabled_reason: body.disabled_reason,
  });

  return res.status(200).json({ success: true, data: settings });
});
