/**
 * Suppliers — HTTP layer.
 *
 * The tenant always comes from `req.user.tenant_id`; a request can never
 * choose it.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const vendorService = require("../services/vendor.service");
const audit = require("../services/audit.service");

/**
 * Wrap an async controller so rejections reach the central error handler.
 * @param {Function} fn
 */
function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[suppliers]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/suppliers
 */
exports.listSuppliers = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await vendorService.getVendorsDB(
    {
      page: req.query.page,
      perPage: req.query.perPage,
      sort: req.query.sort,
      filter: req.query.search || req.query.filter,
      is_active: req.query.is_active,
    },
    tenantId
  );
  return res.status(200).json({ success: true, data: result.vendors, pagination: result.pagination ? {
    page: result.currentPage,
    perPage: result.perPage,
    total: result.totalVendors,
    totalPages: result.totalPages,
  } : null });
});

/**
 * GET /api/v1/suppliers/all — every supplier, for the pickers.
 */
exports.listAllSuppliers = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const suppliers = await vendorService.getAllVendorsDB(tenantId);
  return res.status(200).json({ success: true, data: suppliers });
});

/**
 * GET /api/v1/suppliers/search?q=...
 */
exports.searchSuppliers = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const term = String(req.query.q || req.query.search || "").trim();
  if (!term) return res.status(200).json({ success: true, data: [] });
  const suppliers = await vendorService.searchVendorDB(term, tenantId);
  return res.status(200).json({ success: true, data: suppliers });
});

/**
 * GET /api/v1/suppliers/:id
 */
exports.getSupplier = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const supplier = await vendorService.getVendorDB(req.params.id, tenantId);
  const items = await vendorService.getSupplierItemsDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: { ...supplier, items } });
});

/**
 * POST /api/v1/suppliers
 */
exports.createSupplier = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const id = await vendorService.addVendorDB(req.body, tenantId, req.user.username);
  const supplier = await vendorService.getVendorDB(id, tenantId);
  return res.status(201).json({ success: true, data: supplier });
});

/**
 * PUT /api/v1/suppliers/:id
 */
exports.updateSupplier = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const supplier = await vendorService.updateVendorDB(req.params.id, req.body, tenantId);
  return res.status(200).json({ success: true, data: supplier });
});

/**
 * DELETE /api/v1/suppliers/:id — soft delete.
 */
exports.deleteSupplier = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await vendorService.deleteVendorDB(req.params.id, tenantId, req.user.username);
  return res.status(200).json({ success: true, message: "Supplier deleted" });
});

/**
 * POST /api/v1/suppliers/:id/restore
 */
exports.restoreSupplier = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const supplier = await vendorService.restoreVendorDB(req.params.id, tenantId);
  return res.status(200).json({ success: true, data: supplier });
});

/**
 * GET /api/v1/suppliers/:id/items — the price list of the supplier.
 */
exports.listSupplierItems = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const items = await vendorService.getSupplierItemsDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: items });
});

/**
 * POST /api/v1/suppliers/:id/items
 */
exports.addSupplierItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const items = await vendorService.saveSupplierItemDB(tenantId, req.params.id, req.body);
  return res.status(200).json({ success: true, data: items });
});

/**
 * PUT /api/v1/suppliers/:id/items/:itemId
 */
exports.updateSupplierItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const items = await vendorService.getSupplierItemsDB(tenantId, req.params.id);
  const existing = items.find((item) => Number(item.id) === Number(req.params.itemId));
  if (!existing) {
    throw AppError.notFound("SUPPLIER_ITEM_NOT_FOUND", "Supplier item not found");
  }
  const updated = await vendorService.saveSupplierItemDB(tenantId, req.params.id, {
    inventory_item_id: existing.inventory_item_id,
    unit_price:
      req.body.unit_price === undefined ? existing.unit_price : req.body.unit_price,
    pack_size: req.body.pack_size === undefined ? existing.pack_size : req.body.pack_size,
    pack_unit: req.body.pack_unit === undefined ? existing.pack_unit : req.body.pack_unit,
    lead_time_days:
      req.body.lead_time_days === undefined ? existing.lead_time_days : req.body.lead_time_days,
    is_preferred:
      req.body.is_preferred === undefined ? existing.is_preferred : req.body.is_preferred,
  });
  return res.status(200).json({ success: true, data: updated });
});

/**
 * DELETE /api/v1/suppliers/:id/items/:itemId
 */
exports.deleteSupplierItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await vendorService.deleteSupplierItemDB(tenantId, req.params.id, req.params.itemId);
  return res.status(200).json({ success: true, message: "Supplier item removed" });
});

/**
 * GET /api/v1/suppliers/:id/performance
 */
exports.getSupplierPerformance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const performance = await vendorService.getSupplierPerformanceDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: performance });
});

/**
 * GET /api/v1/suppliers/:id/balance
 */
exports.getSupplierBalance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const balance = await vendorService.getSupplierBalanceDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: balance });
});

/**
 * POST /api/v1/suppliers/:id/balance/reconcile
 */
exports.reconcileSupplierBalance = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const balance = await vendorService.reconcileSupplierBalanceDB(
    tenantId,
    req.params.id,
    req.user.username
  );
  return res.status(200).json({ success: true, data: balance });
});

void audit;
