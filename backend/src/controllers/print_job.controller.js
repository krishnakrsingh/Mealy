const { AppError, asyncHandler } = require("../utils/errors");
const printJobService = require("../services/print_job.service");
const reprintService = require("../services/reprint.service");

const RETRY_PERMISSION_CODES = ["orders.reprint", "kitchen.print.manage"];

/**
 * Retrying a print job re-queues physical output, so it requires a named
 * permission. Unlike requirePermission(), this helper has no role-based admin
 * bypass: access is granted only when the principal's effective permissions
 * contain one of the codes below (an admin qualifies through its granted
 * permissions / wildcard, never by role alone).
 * @param {object} user
 */
async function assertCanRetryPrintJob(user) {
  if (!user || !user.username || !user.tenant_id) {
    throw AppError.unauthorized("UNAUTHENTICATED", "Please sign in again");
  }
  const permissionService = require("../services/permission.service");
  for (const code of RETRY_PERMISSION_CODES) {
    // eslint-disable-next-line no-await-in-loop
    const allowed = await permissionService.userHasPermission(user.username, user.tenant_id, code);
    if (allowed) return;
  }
  throw AppError.forbidden(
    "INSUFFICIENT_PERMISSION",
    `This action requires the "${RETRY_PERMISSION_CODES[0]}" or "${RETRY_PERMISSION_CODES[1]}" permission`
  );
}

/**
 * Agent authentication: the LAN print agent presents a token instead of a
 * user session. The token hash is globally unique, so it also resolves the
 * tenant.
 */
const agentAuth = asyncHandler(async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const token =
      req.headers["x-print-agent-token"] ||
      (header.toLowerCase().startsWith("agent ") ? header.slice(6).trim() : null);

    const agent = await printJobService.resolveAgentByToken(token);
    req.agent = agent;
    req.user = { tenant_id: agent.tenant_id, username: agent.name };
    return next();
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.unauthorized("PRINT_AGENT_INVALID", "Invalid print agent token");
  }
});

/**
 * GET /api/v1/print-jobs
 */
const listJobs = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const filters = {
      status: req.query.status ? String(req.query.status).split(",") : undefined,
      job_type: req.query.job_type,
      printer_id: req.query.printer_id ? Number(req.query.printer_id) : undefined,
      from: req.query.from,
      to: req.query.to,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    };
    const data = await printJobService.listPrintJobs(tenantId, filters);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/print-jobs/:id
 */
const getJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.getPrintJob(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-jobs
 * Queue a print (receipt / bill / invoice of an order).
 */
const createJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const jobType = req.body.job_type || "receipt";
    const payload = await printJobService.buildOrderPayload(tenantId, req.body.order_id);
    const data = await printJobService.queueReceiptPrint(tenantId, payload, {
      job_type: jobType,
      order_id: req.body.order_id,
      invoice_id: payload.order.invoice_id || null,
      copies: req.body.copies,
      created_by: req.user.username,
      source: "app",
    });
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-jobs/:id/print
 * Process a job right now (send it through its transport).
 */
const printJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.processPrintJob(tenantId, req.params.id, {
      actor: req.user.username,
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
 * POST /api/v1/print-jobs/:id/retry
 */
const retryJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    await assertCanRetryPrintJob(req.user);
    const data = await printJobService.retryPrintJob(tenantId, req.params.id, { reason: req.body?.reason });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/print-jobs/:id
 */
const cancelJob = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.cancelPrintJob(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/print-jobs/browser/next
 * The browser picks queued jobs here and prints them with the print dialog.
 */
const browserNext = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.pickBrowserJobs(tenantId, { limit: req.query.limit });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-jobs/browser/:id/complete
 */
const browserComplete = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.completeBrowserJob(tenantId, req.params.id, {
      success: req.body.success !== false,
      error: req.body.error,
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
 * GET /api/v1/print-jobs/agents
 */
const listAgents = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.listAgents(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-jobs/agents
 * Create an agent credential. The token is returned exactly once.
 */
const createAgent = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.createAgent(tenantId, { name: req.body.name });
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/print-jobs/agents/:id
 */
const disableAgent = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await printJobService.disableAgent(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/print-jobs/agent/next
 * Print agent contract: pull the next queued job.
 */
const agentNext = async (req, res) => {
  try {
    const tenantId = req.agent.tenant_id;
    const job = await printJobService.claimNextJob(tenantId, {
      agentId: req.agent.id,
      printerId: req.query.printer_id ? Number(req.query.printer_id) : undefined,
    });
    if (!job) return res.status(200).json({ success: true, data: null });
    return res.status(200).json({ success: true, data: job });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/print-jobs/agent/:id/complete
 * Print agent contract: report the outcome of a job.
 */
const agentComplete = async (req, res) => {
  try {
    const tenantId = req.agent.tenant_id;
    const data = await printJobService.completePrintJob(tenantId, req.params.id, {
      success: req.body.success !== false,
      error: req.body.error,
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
 * POST /api/v1/print-jobs/agent/heartbeat
 */
const agentHeartbeat = async (req, res) => {
  try {
    const tenantId = req.agent.tenant_id;
    const data = await printJobService.heartbeatAgent(tenantId, req.agent.id, req.ip);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  agentAuth,
  listJobs: asyncHandler(listJobs),
  getJob: asyncHandler(getJob),
  createJob: asyncHandler(createJob),
  printJob: asyncHandler(printJob),
  retryJob: asyncHandler(retryJob),
  cancelJob: asyncHandler(cancelJob),
  browserNext: asyncHandler(browserNext),
  browserComplete: asyncHandler(browserComplete),
  listAgents: asyncHandler(listAgents),
  createAgent: asyncHandler(createAgent),
  disableAgent: asyncHandler(disableAgent),
  agentNext: asyncHandler(agentNext),
  agentComplete: asyncHandler(agentComplete),
  agentHeartbeat: asyncHandler(agentHeartbeat),
  reprintJob: asyncHandler(async (req, res) => {
    const data = await reprintService.reprintJobDB(
      req.user.tenant_id,
      req.params.id,
      req.body || {},
      req.user.username
    );
    return res.status(201).json({ success: true, data });
  }),
  listReprints: asyncHandler(async (req, res) => {
    const data = await reprintService.listReprintsDB(req.user.tenant_id, req.params.id);
    return res.status(200).json({ success: true, data });
  }),
};
