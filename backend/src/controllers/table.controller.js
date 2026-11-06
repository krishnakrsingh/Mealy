/**
 * Tables controller.
 */

const tableService = require("../services/table.service");
const tableGroupService = require("../services/table_group.service");
const { AppError } = require("../utils/errors");

/**
 * GET /api/v1/tables
 */
exports.listTables = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const tables = await tableService.listTables(tenantId, {
      floorId: req.query.floorId ? Number(req.query.floorId) : null,
      includeInactive: req.query.includeInactive === "true",
      section: req.query.section || null,
    });
    return res.status(200).json({ success: true, data: tables });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/tables/:id
 */
exports.getTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableService.getTable(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables
 */
exports.createTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableService.createTable(tenantId, req.body);
    return res.status(201).json({ success: true, data: table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/tables/:id
 */
exports.updateTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableService.updateTable(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/tables/:id
 */
exports.deleteTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.deleteTable(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PATCH /api/v1/tables/:id/status
 */
exports.setStatus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableService.setTableStatus(
      tenantId,
      Number(req.params.id),
      req.body.status,
      {
        actor: req.user.username,
        manual: req.body.manual === true,
        force: req.body.force === true,
        reason: req.body.reason || null,
      }
    );
    return res.status(200).json({ success: true, data: table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/tables/:id/status-override
 */
exports.clearStatusOverride = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableService.clearTableStatusOverride(
      tenantId,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data: table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/:id/waiter
 */
exports.assignWaiter = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const table = await tableService.assignWaiter(
      tenantId,
      Number(req.params.id),
      req.body.assigned_waiter ?? null
    );
    return res.status(200).json({ success: true, data: table });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/tables/floors/:floorId/waiters
 */
exports.listFloorWaiters = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const waiters = await tableService.listFloorWaiters(
      tenantId,
      req.params.floorId ? Number(req.params.floorId) : null
    );
    return res.status(200).json({ success: true, data: waiters });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/tables/floors/:floorId/waiters
 */
exports.setFloorWaiters = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const waiters = await tableService.setFloorWaiters(
      tenantId,
      Number(req.params.floorId),
      req.body.waiters || []
    );
    return res.status(200).json({ success: true, data: waiters });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/tables/floors/:floorId/layout
 */
exports.getLayout = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const layout = await tableService.getFloorLayout(tenantId, Number(req.params.floorId));
    return res.status(200).json({ success: true, data: layout });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/tables/floors/:floorId/layout
 */
exports.saveLayout = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const layout = await tableService.saveFloorLayout(
      tenantId,
      Number(req.params.floorId),
      req.body.tables || []
    );
    return res.status(200).json({ success: true, data: layout });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/recompute-status
 */
exports.recomputeStatuses = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const updated = await tableService.recomputeTableStatuses(tenantId);
    return res.status(200).json({ success: true, data: updated });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/:id/qr — delegated to the QR service.
 */
exports.generateQr = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.generateQrToken(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/:id/qr/rotate
 */
exports.rotateQr = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.rotateQrToken(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/:id/pin
 */
exports.setPin = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.setPin(
      tenantId,
      Number(req.params.id),
      req.body.pin,
      { ttlMinutes: req.body.ttl_minutes }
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
 * DELETE /api/v1/tables/:id/pin
 */
exports.clearPin = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.clearPin(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/:id/activate
 */
exports.activate = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.activate(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/:id/close
 */
exports.close = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableService.close(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/* -------------------------------------------------------------------------- */
/* Table groups                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/tables/groups
 */
exports.listGroups = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const groups = await tableGroupService.listGroups(tenantId);
    return res.status(200).json({ success: true, data: groups });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/tables/groups/:id
 */
exports.getGroup = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const group = await tableGroupService.getGroup(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: group });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/groups
 */
exports.createGroup = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const group = await tableGroupService.createGroup(tenantId, {
      ...req.body,
      created_by: req.user.username,
    });
    return res.status(201).json({ success: true, data: group });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/tables/groups/:id
 */
exports.dissolveGroup = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableGroupService.dissolveGroup(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/groups/merge
 */
exports.mergeTables = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableGroupService.mergeTables(tenantId, {
      ...req.body,
      actor: req.user.username,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/groups/split
 */
exports.splitTable = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableGroupService.splitTable(tenantId, {
      ...req.body,
      actor: req.user.username,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/tables/groups/transfer
 */
exports.transferOrders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await tableGroupService.transferOrders(tenantId, {
      ...req.body,
      actor: req.user.username,
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
