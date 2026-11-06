/**
 * Purchase orders, goods receipts and supplier invoices — HTTP layer.
 */

const { AppError, asyncHandler } = require("../utils/errors");
const purchaseService = require("../services/purchase.service");

function handle(fn) {
  return asyncHandler(async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error && error.status) throw error;
      if (error.status) throw error;
      console.error("[purchase-orders]", error);
      throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
    }
  });
}

/**
 * GET /api/v1/purchase-orders
 */
exports.listPurchaseOrders = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await purchaseService.getPurchaseOrdersDB(tenantId, {
    status: req.query.status,
    supplierId: req.query.supplierId,
    outletId: req.query.outletId,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    perPage: req.query.perPage,
  });
  return res.status(200).json({
    success: true,
    data: result.purchase_orders,
    pagination: result.pagination,
  });
});

/**
 * GET /api/v1/purchase-orders/drafts
 */
exports.listDrafts = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const drafts = await purchaseService.getPurchaseOrderDraftsDB(tenantId);
  return res.status(200).json({ success: true, data: drafts });
});

/**
 * POST /api/v1/purchase-orders/drafts/items
 */
exports.addDraftItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await purchaseService.addItemToPurchaseOrdersDraftsDB(
    req.body.inventory_item_id,
    tenantId,
    req.body.quantity,
    {
      supplierId: req.body.supplier_id,
      outletId: req.body.outlet_id,
      unitPrice: req.body.unit_price,
      taxRate: req.body.tax_rate,
      createdBy: req.user.username,
    }
  );
  return res.status(201).json({ success: true, data: result });
});

/**
 * POST /api/v1/purchase-orders/drafts/items/bulk
 */
exports.addBulkDraftItems = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await purchaseService.addBulkItemsToPurchaseOrdersDraftsDB(
    req.body.items,
    tenantId
  );
  return res.status(201).json({ success: true, data: result });
});

/**
 * PUT /api/v1/purchase-orders/drafts/items/:itemId
 */
exports.updateDraftItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await purchaseService.updatePurchaseOrderDraftItemQuantityDB(
    req.params.itemId,
    req.body.quantity,
    tenantId
  );
  return res.status(200).json({ success: true, message: "Draft updated" });
});

/**
 * DELETE /api/v1/purchase-orders/drafts/items/:itemId
 */
exports.deleteDraftItem = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await purchaseService.deletePurchaseOrderDraftItemDB(req.params.itemId, tenantId);
  return res.status(200).json({ success: true, message: "Draft item removed" });
});

/**
 * GET /api/v1/purchase-orders/:id
 */
exports.getPurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.getPurchaseOrderDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * GET /api/v1/purchase-orders/:id/items
 */
exports.getPurchaseOrderItems = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const items = await purchaseService.getPurchaseOrderItemsDB(req.params.id, tenantId);
  return res.status(200).json({ success: true, data: items });
});

/**
 * POST /api/v1/purchase-orders
 */
exports.createPurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.createPurchaseOrderDB(req.body, tenantId, req.user.username);
  return res.status(201).json({ success: true, data: purchaseOrder });
});

/**
 * PUT /api/v1/purchase-orders/:id
 */
exports.updatePurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.updatePurchaseOrderDB(
    tenantId,
    req.params.id,
    req.body
  );
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * DELETE /api/v1/purchase-orders/:id
 */
exports.deletePurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  await purchaseService.deletePurchaseOrderDB(tenantId, req.params.id);
  return res.status(200).json({ success: true, message: "Purchase order deleted" });
});

/**
 * POST /api/v1/purchase-orders/:id/submit — draft -> pending_approval.
 */
exports.submitPurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.transitionPurchaseOrderDB(
    tenantId,
    req.params.id,
    "pending_approval",
    { username: req.user.username }
  );
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * POST /api/v1/purchase-orders/:id/approve — pending_approval -> approved.
 */
exports.approvePurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.transitionPurchaseOrderDB(
    tenantId,
    req.params.id,
    "approved",
    { username: req.user.username }
  );
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * POST /api/v1/purchase-orders/:id/reject — pending_approval -> draft.
 */
exports.rejectPurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.transitionPurchaseOrderDB(
    tenantId,
    req.params.id,
    "draft",
    { username: req.user.username, reason: req.body.reason }
  );
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * POST /api/v1/purchase-orders/:id/order — approved -> ordered.
 */
exports.markOrdered = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.transitionPurchaseOrderDB(
    tenantId,
    req.params.id,
    "ordered",
    { username: req.user.username }
  );
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * POST /api/v1/purchase-orders/:id/cancel
 */
exports.cancelPurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const purchaseOrder = await purchaseService.transitionPurchaseOrderDB(
    tenantId,
    req.params.id,
    "cancelled",
    { username: req.user.username, reason: req.body.reason }
  );
  return res.status(200).json({ success: true, data: purchaseOrder });
});

/**
 * POST /api/v1/purchase-orders/:id/receive — the goods receipt (GRN).
 */
exports.receivePurchaseOrder = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await purchaseService.receivePurchaseOrderDB(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: result });
});

/**
 * POST /api/v1/purchase-orders/:id/convert-to-invoice
 */
exports.convertToInvoice = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const invoice = await purchaseService.convertToSupplierInvoiceDB(tenantId, req.params.id, {
    ...req.body,
    username: req.user.username,
  });
  return res.status(201).json({ success: true, data: invoice });
});

/**
 * GET /api/v1/purchase-orders/invoices/list
 */
exports.listSupplierInvoices = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const invoices = await purchaseService.getSupplierInvoicesDB(tenantId, {
    supplierId: req.query.supplierId,
    status: req.query.status,
  });
  return res.status(200).json({ success: true, data: invoices });
});

/**
 * POST /api/v1/purchase-orders/invoices/:id/pay
 */
exports.paySupplierInvoice = handle(async (req, res) => {
  const tenantId = req.user.tenant_id;
  const result = await purchaseService.paySupplierInvoiceDB(
    tenantId,
    req.params.id,
    req.body.amount,
    req.user.username
  );
  return res.status(200).json({ success: true, data: result });
});
