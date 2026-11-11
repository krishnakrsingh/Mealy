/**
 * Purchase orders, goods receipts and supplier invoices.
 * Mounted at /api/v1/purchase-orders
 */

const { Router } = require("express");
const {
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize,
} = require("../middlewares/auth.middleware");
const { PERMISSIONS } = require("../config/permissions.config");
const {
  validate,
  body,
  param,
  query,
  requiredString,
  optionalString,
} = require("../utils/validation");
const controller = require("../controllers/purchase.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

const itemValidator = body("items").isArray({ min: 1 }).withMessage("at least one item is required");

/* -------------------------------------------------------------------------- */
/* Drafts (the scratch pad)                                                    */
/* -------------------------------------------------------------------------- */

router.get(
  "/drafts",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  controller.listDrafts
);

router.post(
  "/drafts/items",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("quantity").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
    body("supplier_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("unit_price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("tax_rate").optional({ values: "falsy" }).isFloat({ min: 0, max: 100 }),
  ]),
  controller.addDraftItem
);

router.post(
  "/drafts/items/bulk",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([itemValidator]),
  controller.addBulkDraftItems
);

router.put(
  "/drafts/items/:itemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    param("itemId").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("quantity").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
  ]),
  controller.updateDraftItem
);

router.delete(
  "/drafts/items/:itemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([param("itemId").isInt({ min: 1 }).withMessage("must be a positive integer")]),
  controller.deleteDraftItem
);

/* -------------------------------------------------------------------------- */
/* Supplier invoices                                                           */
/* -------------------------------------------------------------------------- */

router.get(
  "/invoices/list",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("supplierId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
  ]),
  controller.listSupplierInvoices
);

router.post(
  "/invoices/:id/pay",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("amount").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
  ]),
  controller.paySupplierInvoice
);

/* -------------------------------------------------------------------------- */
/* Purchase orders                                                             */
/* -------------------------------------------------------------------------- */

router.get(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    query("supplierId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("outletId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 100 }),
  ]),
  controller.listPurchaseOrders
);

router.post(
  "/",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("supplier_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("expected_date").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 1000 }),
    body("status")
      .optional({ values: "falsy" })
      .isIn(["draft", "pending_approval", "approved", "ordered"]),
    itemValidator,
  ]),
  controller.createPurchaseOrder
);

router.get(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getPurchaseOrder
);

router.get(
  "/:id/items",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  controller.getPurchaseOrderItems
);

router.put(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("supplier_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("expected_date").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 1000 }),
    body("items").optional({ values: "falsy" }).isArray(),
  ]),
  controller.updatePurchaseOrder
);

router.delete(
  "/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.deletePurchaseOrder
);

router.post(
  "/:id/submit",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.submitPurchaseOrder
);

router.post(
  "/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.approvePurchaseOrder
);

router.post(
  "/:id/reject",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam, optionalString("reason", { max: 255 })]),
  controller.rejectPurchaseOrder
);

router.post(
  "/:id/order",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  controller.markOrdered
);

router.post(
  "/:id/cancel",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam, optionalString("reason", { max: 255 })]),
  controller.cancelPurchaseOrder
);

router.post(
  "/:id/receive",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    itemValidator,
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("invoice_number", { max: 64 }),
    body("invoice_date").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 1000 }),
  ]),
  controller.receivePurchaseOrder
);

router.post(
  "/:id/convert-to-invoice",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    optionalString("invoice_number", { max: 64 }),
    body("invoice_date").optional({ values: "falsy" }).isISO8601(),
    body("due_date").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 500 }),
  ]),
  controller.convertToInvoice
);

module.exports = router;
