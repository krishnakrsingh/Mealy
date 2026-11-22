/**
 * Aggregator controller (integrations + the signed webhook ingest).
 */

const aggregatorService = require("../services/aggregator.service");
const { AppError } = require("../utils/errors");

/**
 * The raw payloads a signature may have been computed over.
 *
 * The API parses the JSON body before the router runs, so the exact bytes are
 * not always available. Both the raw buffer and the canonical re-serialisation
 * of the parsed body are tried — a tampered body changes both.
 *
 * @param {import('express').Request} req
 * @returns {string[]}
 */
function rawBodyCandidates(req) {
  const candidates = [];

  if (typeof req.rawBody === "string" && req.rawBody.length) {
    candidates.push(req.rawBody);
  }
  if (Buffer.isBuffer(req.body)) {
    candidates.push(req.body.toString("utf8"));
  }
  if (req.body && typeof req.body === "object") {
    try {
      candidates.push(JSON.stringify(req.body));
    } catch (error) {
      if (error && error.status) throw error;
      /* ignore */
    }
  }

  return candidates;
}

/**
 * GET /api/v1/delivery/aggregators
 */
exports.listIntegrations = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const integrations = await aggregatorService.listIntegrations(tenantId);
    return res.status(200).json({ success: true, data: integrations });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/aggregators/:id
 */
exports.getIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const integration = await aggregatorService.getIntegration(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: integration });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/aggregators
 */
exports.createIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const integration = await aggregatorService.createIntegration(tenantId, req.body);
    return res.status(201).json({ success: true, data: integration });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/delivery/aggregators/:id
 */
exports.updateIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const integration = await aggregatorService.updateIntegration(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: integration });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/delivery/aggregators/:id
 */
exports.deleteIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await aggregatorService.deleteIntegration(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/delivery/aggregators/events
 */
exports.listWebhookEvents = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const events = await aggregatorService.listWebhookEvents(tenantId, {
      provider: req.query.provider,
      limit: req.query.limit,
    });
    return res.status(200).json({ success: true, data: events });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/delivery/aggregators/:provider/webhook/:tenantKey
 *
 * The webhook of a provider. The signature is verified before anything is
 * written, and the ingestion is idempotent per external order id.
 */
exports.ingestWebhook = async (req, res) => {
  try {
    const provider = String(req.params.provider || "").toLowerCase();
    const tenantKey = req.params.tenantKey;

    let outlet = null;
    let tenant = null;

    if (/^\d+$/.test(String(tenantKey))) {
      tenant = await aggregatorService.resolveTenant(tenantKey);
    }
    if (!tenant) {
      outlet = await aggregatorService.resolveOutlet(tenantKey);
    }
    if (!tenant && !outlet) {
      throw AppError.notFound("OUTLET_NOT_FOUND", "Unknown outlet");
    }

    // Always resolve a concrete tenant so the integration lookup is scoped in
    // SQL by tenant_id (and by outlet_id when the key is an outlet code).
    // resolveOutlet() yields both; resolveTenant() yields the tenant only.
    const tenantId = tenant?.tenantId ?? outlet?.tenantId ?? null;
    if (!tenantId) {
      throw AppError.notFound("TENANT_NOT_FOUND", "Unknown tenant");
    }

    const signature =
      req.get("x-webhook-signature") ||
      req.get("x-signature") ||
      req.get("x-restropro-signature") ||
      req.body?.signature ||
      null;

    const timestamp =
      req.get("x-webhook-timestamp") ||
      req.get("x-timestamp") ||
      req.body?.timestamp ||
      null;

    const result = await aggregatorService.ingestWebhook({
      provider,
      tenantId,
      outletId: outlet?.outletId ?? null,
      rawBodies: rawBodyCandidates(req),
      payload: Buffer.isBuffer(req.body) ? safeParse(req.body) : req.body,
      signature,
      timestamp,
      ip: req.ip || req.connection?.remoteAddress || null,
    });

    return res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Parse a JSON buffer without throwing.
 * @param {Buffer} buffer
 */
function safeParse(buffer) {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch (error) {
    if (error && error.status) throw error;
    return {};
  }
}
