const { AppError, asyncHandler } = require("../utils/errors");
const stationService = require("../services/station.service");

/**
 * GET /api/v1/stations
 * List the kitchen stations of the tenant.
 */
const listStations = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const includeInactive = req.query.includeInactive === "true";
    const stations = await stationService.listStations(tenantId, { includeInactive });
    return res.status(200).json({ success: true, data: stations });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/stations/:id
 */
const getStation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const station = await stationService.getStation(tenantId, req.params.id);
    return res.status(200).json({ success: true, data: station });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/stations
 */
const createStation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const station = await stationService.createStation(tenantId, req.body, req.user.username);
    return res.status(201).json({ success: true, data: station });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/stations/:id
 */
const updateStation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const station = await stationService.updateStation(tenantId, req.params.id, req.body);
    return res.status(200).json({ success: true, data: station });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/stations/:id
 */
const deleteStation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await stationService.deactivateStation(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * POST /api/v1/stations/:id/default
 */
const setDefaultStation = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const station = await stationService.setDefaultStation(tenantId, req.params.id);
    return res.status(200).json({ success: true, data: station });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * GET /api/v1/stations/routes
 * Dish -> station routing.
 */
const listDishRoutes = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const menuItemId = req.query.menuItemId ? Number(req.query.menuItemId) : undefined;
    const routes = await stationService.listDishRoutes(tenantId, { menuItemId });
    return res.status(200).json({ success: true, data: routes });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * PUT /api/v1/stations/routes/:menuItemId
 * Replace the station routing of a dish.
 */
const setDishRoutes = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const routes = Array.isArray(req.body.routes) ? req.body.routes : [];
    const data = await stationService.setDishRoutes(tenantId, req.params.menuItemId, routes, req.user.username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * DELETE /api/v1/stations/routes/:id
 */
const deleteDishRoute = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await stationService.removeDishRoute(tenantId, req.params.id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

module.exports = {
  listStations: asyncHandler(listStations),
  getStation: asyncHandler(getStation),
  createStation: asyncHandler(createStation),
  updateStation: asyncHandler(updateStation),
  deleteStation: asyncHandler(deleteStation),
  setDefaultStation: asyncHandler(setDefaultStation),
  listDishRoutes: asyncHandler(listDishRoutes),
  setDishRoutes: asyncHandler(setDishRoutes),
  deleteDishRoute: asyncHandler(deleteDishRoute),
};
