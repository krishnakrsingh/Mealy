/**
 * Stock locations — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const locationService = require("../services/location.service");
const batchService = require("../services/batch.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[locations]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/locations
 */
exports.listLocations = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const locations = await locationService.listLocationsDB(tenantId, {
    includeInactive: req.query.includeInactive === "true" || req.query.includeInactive === "1",
    outletId: req.query.outletId,
  });
  return res.status(200).json({ success: true, data: locations });
});

/**
 * GET /api/v1/locations/stock — the per location stock overview.
 */
exports.listAllStock = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const stock = await locationService.getAllLocationStockDB(tenantId);
  return res.status(200).json({ success: true, data: stock });
});

/**
 * GET /api/v1/locations/:id
 */
exports.getLocation = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const location = await locationService.getLocationDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: location });
});

/**
 * GET /api/v1/locations/:id/stock
 */
exports.getLocationStock = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const stock = await locationService.getLocationStockDB(tenantId, req.params.id, {
    search: req.query.search,
  });
  return res.status(200).json({ success: true, data: stock });
});

/**
 * POST /api/v1/locations
 */
exports.createLocation = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const location = await locationService.createLocationDB(tenantId, req.body, req.user.username);
  return res.status(201).json({ success: true, data: location });
});

/**
 * PUT /api/v1/locations/:id
 */
exports.updateLocation = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const location = await locationService.updateLocationDB(tenantId, req.params.id, req.body);
  return res.status(200).json({ success: true, data: location });
});

/**
 * DELETE /api/v1/locations/:id
 */
exports.deleteLocation = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await locationService.deleteLocationDB(tenantId, req.params.id, req.user.username);
  return res.status(200).json({ success: true, data: result });
});

/* -------------------------------------------------------------------------- */
/* Stock counts & reconciliation                                               */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/inventory/procurement/stock-counts
 */
exports.listStockCounts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const counts = await locationService.listStockCountsDB(tenantId, {
    status: req.query.status,
    locationId: req.query.locationId,
  });
  return res.status(200).json({ success: true, data: counts });
});

/**
 * GET /api/v1/inventory/procurement/stock-counts/:id
 */
exports.getStockCount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const count = await locationService.getStockCountDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: count });
});

/**
 * POST /api/v1/inventory/procurement/stock-counts
 */
exports.createStockCount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const count = await locationService.createStockCountDB(tenantId, req.body, req.user.username);
  return res.status(201).json({ success: true, data: count });
});

/**
 * PUT /api/v1/inventory/procurement/stock-counts/:id/counts
 */
exports.recordStockCounts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const count = await locationService.recordStockCountsDB(tenantId, req.params.id, req.body.items);
  return res.status(200).json({ success: true, data: count });
});

/**
 * POST /api/v1/inventory/procurement/stock-counts/:id/submit
 */
exports.submitStockCount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const count = await locationService.submitStockCountDB(
    tenantId,
    req.params.id,
    req.user.username
  );
  return res.status(200).json({ success: true, data: count });
});

/**
 * POST /api/v1/inventory/procurement/stock-counts/:id/approve
 */
exports.approveStockCount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const count = await locationService.approveStockCountDB(
    tenantId,
    req.params.id,
    req.user.username
  );
  return res.status(200).json({ success: true, data: count });
});

/**
 * POST /api/v1/inventory/procurement/stock-counts/:id/post
 */
exports.postStockCount = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const count = await locationService.postStockCountDB(
    tenantId,
    req.params.id,
    req.user.username
  );
  return res.status(200).json({ success: true, data: count });
});

/* -------------------------------------------------------------------------- */
/* Batches & expiry                                                            */
/* -------------------------------------------------------------------------- */

/**
 * GET /api/v1/inventory/procurement/batches
 */
exports.listBatches = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const batches = await batchService.listBatchesDB(tenantId, {
    itemId: req.query.itemId,
    locationId: req.query.locationId,
    status: req.query.status,
    expiringInDays: req.query.expiringInDays,
  });
  return res.status(200).json({ success: true, data: batches });
});

/**
 * GET /api/v1/inventory/procurement/batches/expiry-report
 */
exports.getExpiryReport = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const report = await batchService.getExpiryReportDB(tenantId, { days: req.query.days });
  return res.status(200).json({ success: true, data: report });
});

/**
 * GET /api/v1/inventory/procurement/batches/:id
 */
exports.getBatch = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const batch = await batchService.getBatchDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: batch });
});

/**
 * POST /api/v1/inventory/procurement/batches
 */
exports.createBatch = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const batch = await batchService.createBatchDB(tenantId, req.body);
  return res.status(201).json({ success: true, data: batch });
});

/**
 * PUT /api/v1/inventory/procurement/batches/:id
 */
exports.updateBatch = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const batch = await batchService.updateBatchDB(tenantId, req.params.id, req.body);
  return res.status(200).json({ success: true, data: batch });
});

/**
 * POST /api/v1/inventory/procurement/batches/:id/status
 */
exports.setBatchStatus = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const batch = await batchService.setBatchStatusDB(tenantId, req.params.id, req.body.status);
  return res.status(200).json({ success: true, data: batch });
});

/**
 * POST /api/v1/inventory/procurement/batches/consume — consume FEFO.
 */
exports.consumeBatches = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await batchService.consumeBatchesFefoDB(tenantId, req.body, req.user.username);
  return res.status(200).json({ success: true, data: result });
});
