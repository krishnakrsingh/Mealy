/**
 * Outlets / branches — HTTP layer.
 *
 * The tenant is always taken from `req.user.tenant_id`; the request body can
 * never choose it.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const outletService = require("../services/outlet.service");
const { withIdempotency } = require("../services/idempotency.service");
const audit = require("../services/audit.service");

/**
 * The idempotency key of a request: the `Idempotency-Key` header wins, the
 * `client_request_id` body field is the fallback.
 * @param {import('express').Request} req
 */
function idempotencyKey(req) {
  return (
    req.get("Idempotency-Key") ||
    req.body?.client_request_id ||
    req.query?.client_request_id ||
    ""
  );
}

/**
 * Wrap an async controller so rejections reach the central error handler.
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[outlets]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/outlets
 */
exports.listOutlets = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const includeInactive = req.query.includeInactive === "true" || req.query.includeInactive === "1";
  const outlets = await outletService.listOutlets(tenantId, { includeInactive });
  return res.status(200).json({ success: true, data: outlets });
});

/**
 * GET /api/v1/outlets/:id
 */
exports.getOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outlet = await outletService.getOutlet(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: outlet });
});

/**
 * GET /api/v1/outlets/default
 */
exports.getDefaultOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outlet = await outletService.getDefaultOutlet(tenantId);
  return res.status(200).json({ success: true, data: outlet });
});

/**
 * POST /api/v1/outlets
 */
exports.createOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const payload = { ...req.body };
  delete payload.tenant_id;

  const result = await withIdempotency(tenantId, "outlet.create", idempotencyKey(req), async () => {
    const outlet = await outletService.createOutlet(tenantId, payload);

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "outlet",
        entity_id: outlet.id,
        summary: `Outlet "${outlet.name}" created`,
        after: { name: outlet.name, code: outlet.code },
      },
      audit.contextFromRequest(req)
    );

    return { statusCode: 201, body: { success: true, data: outlet } };
  });

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});

/**
 * PUT /api/v1/outlets/:id
 */
exports.updateOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outletId = req.params.id;
  const payload = { ...req.body };
  delete payload.tenant_id;

  const result = await withIdempotency(
    tenantId,
    "outlet.update",
    idempotencyKey(req),
    async () => {
      const before = await outletService.getOutlet(tenantId, outletId);
      const outlet = await outletService.updateOutlet(tenantId, outletId, payload);

      await audit.record(
        {
          action: audit.ACTIONS.UPDATE,
          entity: "outlet",
          entity_id: outlet.id,
          summary: `Outlet "${outlet.name}" updated`,
          before: { name: before.name, code: before.code },
          after: { name: outlet.name, code: outlet.code },
        },
        audit.contextFromRequest(req)
      );

      return { statusCode: 200, body: { success: true, data: outlet } };
    }
  );

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});

/**
 * PATCH /api/v1/outlets/:id/default
 */
exports.setDefaultOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outlet = await outletService.setDefaultOutlet(tenantId, req.params.id);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "outlet",
      entity_id: outlet.id,
      summary: `Outlet "${outlet.name}" set as the default outlet`,
      after: { is_default: true },
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: outlet });
});

/**
 * PATCH /api/v1/outlets/:id/status
 */
exports.setOutletStatus = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const isActive = req.body.isActive === true || req.body.isActive === "true" || req.body.isActive === 1;

  const outlet = await outletService.setOutletActive(tenantId, req.params.id, isActive);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "outlet",
      entity_id: outlet.id,
      summary: `Outlet "${outlet.name}" ${isActive ? "activated" : "deactivated"}`,
      after: { is_active: isActive },
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: outlet });
});

/**
 * DELETE /api/v1/outlets/:id
 */
exports.deleteOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const outcome = await outletService.deleteOutlet(tenantId, req.params.id);

  await audit.record(
    {
      action: audit.ACTIONS.DELETE,
      entity: "outlet",
      entity_id: outcome.id,
      summary: outcome.deactivated
        ? "Outlet deactivated instead of deleted because it already holds transactions"
        : "Outlet deleted",
      after: outcome,
    },
    audit.contextFromRequest(req)
  );

  return res.status(200).json({ success: true, data: outcome });
});

/**
 * POST /api/v1/outlets/seed-default
 */
exports.seedDefaultOutlet = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const payload = {
    name: req.body?.name || "Main Outlet",
    code: req.body?.code || "MAIN",
    currency: req.body?.currency,
    timezone: req.body?.timezone,
  };

  const result = await withIdempotency(
    tenantId,
    "outlet.seed_default",
    idempotencyKey(req),
    async () => {
      const outcome = await outletService.seedDefaultOutlet(tenantId, payload);

      await audit.record(
        {
          action: audit.ACTIONS.CREATE,
          entity: "outlet",
          entity_id: outcome.outlet?.id,
          summary: outcome.created
            ? `Default outlet "${outcome.outlet?.name}" seeded`
            : "Default outlet already present",
          after: { created: outcome.created },
        },
        audit.contextFromRequest(req)
      );

      return { statusCode: 200, body: { success: true, data: outcome } };
    }
  );

  return res.status(result.statusCode).json({ ...result.body, replayed: result.replayed });
});
