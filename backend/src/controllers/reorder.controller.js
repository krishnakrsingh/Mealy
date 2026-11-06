/**
 * Auto reorder and low stock alerts — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const reorderService = require("../services/reorder.service");
const inventoryService = require("../services/inventory.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[reorder]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/inventory/procurement/reorder/suggestions
 */
exports.getSuggestions = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const suggestions = await reorderService.getReorderSuggestionsDB(tenantId, {
    days: req.query.days,
    locationId: req.query.locationId,
  });
  return res.status(200).json({ success: true, data: suggestions });
});

/**
 * POST /api/v1/inventory/procurement/reorder/draft-po — turn the suggestions
 * into a draft purchase order.
 */
exports.createDraftPurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await reorderService.createReorderPurchaseOrderDB(
    tenantId,
    req.body || {},
    req.user.username
  );
  return res.status(201).json({ success: true, data: purchaseOrder });
});

/**
 * GET /api/v1/inventory/procurement/reorder/low-stock
 */
exports.getLowStockAlerts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const alerts = await reorderService.getLowStockAlertsDB(tenantId, {
    locationId: req.query.locationId,
  });
  return res.status(200).json({ success: true, data: alerts });
});

/**
 * GET /api/v1/inventory/procurement/items — the items with their procurement
 * fields (cost price, supplier, barcode, reorder quantity, location).
 */
exports.listItems = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await inventoryService.listInventoryItemsExtendedDB(tenantId, {
    search: req.query.search,
    status: req.query.status,
    locationId: req.query.locationId,
    supplierId: req.query.supplierId,
    page: req.query.page,
    perPage: req.query.perPage,
  });

  /* the same status counters the legacy inventory endpoint exposes, so the
     procurement screens can show the same tabs. */
  const counts = await inventoryService.getInventoryItemsDB(
    req.query.status || "all",
    tenantId
  );

  return res.status(200).json({
    success: true,
    data: result.items,
    pagination: result.pagination,
    statusCounts: counts.statusCounts,
  });
});

/**
 * PUT /api/v1/inventory/procurement/items/:id — update the procurement
 * fields of an item.
 */
exports.updateItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const item = await inventoryService.updateInventoryItemDetailsDB(
    tenantId,
    req.params.id,
    req.body
  );
  return res.status(200).json({ success: true, data: item });
});

/**
 * POST /api/v1/inventory/procurement/items/bulk-price-update
 */
exports.bulkPriceUpdate = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await inventoryService.bulkUpdateItemPricesDB(
    tenantId,
    req.body.items,
    req.user.username
  );
  return res.status(200).json({ success: true, data: result });
});

/**
 * POST /api/v1/inventory/procurement/items/bulk-stock-adjustment/preview
 */
exports.previewBulkStockAdjustment = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const preview = await inventoryService.previewBulkStockAdjustmentDB(
    tenantId,
    req.body.items
  );
  return res.status(200).json({ success: true, data: preview });
});

/**
 * POST /api/v1/inventory/procurement/items/bulk-stock-adjustment
 */
exports.applyBulkStockAdjustment = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await inventoryService.applyBulkStockAdjustmentDB(
    tenantId,
    req.body.items,
    req.user.username
  );
  return res.status(200).json({ success: true, data: result });
});
