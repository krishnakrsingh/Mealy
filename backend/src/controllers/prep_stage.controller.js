const { AppError, asyncHandler } = require("../utils/errors");
const prepStageService = require("../services/prep_stage.service");
const kotService = require("../services/kot.service");
const audit = require("../services/audit.service");
const { PERMISSIONS, KITCHEN_STAGE_SKIP_PERMISSIONS } = require("../config/permissions.config");
const permissionService = require("../services/permission.service");

/**
 * RBAC-11: authorize stage skipping through the database-backed RBAC resolver.
 * The tenant JWT deliberately omits permissions/scopes, so checking req.user
 * (or a hardcoded role) could never enforce the documented permission gate.
 * All permission codes come from the canonical catalogue.
 * @param {object} user req.user
 */
async function assertCanSkipStage(user) {
  if (!user || !user.username || !user.tenant_id) {
    throw AppError.unauthorized("UNAUTHENTICATED", "Please sign in again");
  }
  for (const code of KITCHEN_STAGE_SKIP_PERMISSIONS) {
    // eslint-disable-next-line no-await-in-loop
    const allowed = await permissionService.userHasPermission(user.username, user.tenant_id, code);
    if (allowed) return;
  }
  throw AppError.forbidden(
    "STAGE_SKIP_FORBIDDEN",
    `Skipping a prep stage requires the ${PERMISSIONS.KITCHEN_STAGE_SKIP} permission`
  );
}

/**
 * GET /api/v1/prep-stages
 * List the prep stages of the tenant (optionally one template).
 */
const listStages = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.listStages(tenantId, {
      templateId: req.query.template_id ? Number(req.query.template_id) : undefined,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/prep-stages
 */
const createStage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.createStage(tenantId, req.body, req.user.username);
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "prep_stage",
        entity_id: data.id,
        summary: `Prep stage created: ${data.name}`,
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
 * PUT /api/v1/prep-stages/:id
 */
const updateStage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.updateStage(tenantId, req.params.id, req.body);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/prep-stages/:id
 */
const deactivateStage = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.deactivateStage(tenantId, req.params.id);
    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "prep_stage",
        entity_id: req.params.id,
        summary: "Prep stage deactivated",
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
 * GET /api/v1/prep-stages/templates
 */
const listTemplates = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.listStageTemplates(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/prep-stages/templates
 */
const createTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.createStageTemplate(tenantId, req.body, req.user.username);
    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "prep_stage_template",
        entity_id: data.id,
        summary: `Stage template created: ${data.name}`,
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
 * PUT /api/v1/prep-stages/templates/:id
 */
const updateTemplate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.updateStageTemplate(tenantId, req.params.id, req.body);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/prep-stages/routes
 */
const listRoutes = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.listStageRoutes(tenantId, {
      stationId: req.query.station_id ? Number(req.query.station_id) : undefined,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/prep-stages/routes
 * Replace the stage route of a station / dish.
 */
const setRoute = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.setStageRoute(
      tenantId,
      {
        station_id: req.body.station_id,
        menu_item_id: req.body.menu_item_id,
      },
      req.body.stage_ids || [],
      req.user.username
    );
    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "dish_stage_route",
        entity_id: req.body.station_id || 0,
        summary: `Stage route updated (${(req.body.stage_ids || []).length} stage(s))`,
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
 * GET /api/v1/prep-stages/batches/:batchId
 * Stage state of one KOT ticket.
 */
const batchStages = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.listBatchStages(tenantId, req.params.batchId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/prep-stages/batches/:batchId/items/:itemId/advance
 */
const advanceItem = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.advanceBatchItemStage(tenantId, req.params.itemId, {
      actor: req.user.username,
      skip: false,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/prep-stages/batches/:batchId/items/:itemId/skip
 * Requires a database-backed kitchen permission (see assertCanSkipStage).
 */
const skipItem = async (req, res) => {
  try {
    await assertCanSkipStage(req.user);
    const tenantId = req.user.tenant_id;
    const data = await prepStageService.advanceBatchItemStage(tenantId, req.params.itemId, {
      actor: req.user.username,
      skip: true,
    });
    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "kot_item_stage",
        entity_id: req.params.itemId,
        summary: `Stage skipped (previous stage ${data.previous_stage_id})`,
        meta: { batch_id: req.params.batchId, actor: req.user.username },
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

module.exports = {
  listStages: asyncHandler(listStages),
  createStage: asyncHandler(createStage),
  updateStage: asyncHandler(updateStage),
  deactivateStage: asyncHandler(deactivateStage),
  listTemplates: asyncHandler(listTemplates),
  createTemplate: asyncHandler(createTemplate),
  updateTemplate: asyncHandler(updateTemplate),
  listRoutes: asyncHandler(listRoutes),
  setRoute: asyncHandler(setRoute),
  batchStages: asyncHandler(batchStages),
  advanceItem: asyncHandler(advanceItem),
  skipItem: asyncHandler(skipItem),
};
