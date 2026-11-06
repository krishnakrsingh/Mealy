/**
 * Floors controller.
 */

const floorService = require("../services/floor.service");
const { AppError } = require("../utils/errors");

/**
 * GET /api/v1/floors
 */
exports.listFloors = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const floors = await floorService.listFloors(tenantId, {
      outletId: req.query.outletId ? Number(req.query.outletId) : null,
      includeInactive: req.query.includeInactive === "true",
    });
    return res.status(200).json({ success: true, data: floors });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/floors/:id
 */
exports.getFloor = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const floor = await floorService.getFloor(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: floor });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/floors
 */
exports.createFloor = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const floor = await floorService.createFloor(tenantId, req.body);
    return res.status(201).json({ success: true, data: floor });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/floors/:id
 */
exports.updateFloor = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const floor = await floorService.updateFloor(
      tenantId,
      Number(req.params.id),
      req.body
    );
    return res.status(200).json({ success: true, data: floor });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/floors/:id
 */
exports.deleteFloor = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const result = await floorService.deleteFloor(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/floors/order
 */
exports.reorderFloors = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const floors = await floorService.reorderFloors(tenantId, req.body.floor_ids || []);
    return res.status(200).json({ success: true, data: floors });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
