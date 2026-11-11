/**
 * Procurement — the umbrella area for everything that is not a supplier, a
 * purchase order, a transfer or a location.
 *
 * Mounted at /api/v1/inventory/procurement
 *
 *   /wastage/...        wastage reasons, entries and the analysis report
 *   /units/...          unit conversions and the recipe quantity parser
 *   /batches/...        batches, expiry and FEFO consumption
 *   /stock-counts/...   physical counts, variance approval and posting
 *   /valuation          weighted average and FIFO inventory valuation
 *   /recipe-cost/...    recipe costing and the menu profitability report
 *   /reorder/...        reorder suggestions, low stock alerts, draft POs
 *   /items/...          the procurement fields of the inventory items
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

const wastageController = require("../controllers/wastage.controller");
const recipeCostController = require("../controllers/recipe_cost.controller");
const reorderController = require("../controllers/reorder.controller");
const locationController = require("../controllers/location.controller");

const router = Router();

const READ_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];
const WRITE_PERMISSIONS = [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE];

const idParam = param("id").isInt({ min: 1 }).withMessage("must be a positive integer");

/* -------------------------------------------------------------------------- */
/* Wastage                                                                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/wastage/reasons",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("includeInactive").optional({ values: "falsy" }).isBoolean()]),
  wastageController.listReasons
);

router.post(
  "/wastage/reasons",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    requiredString("reason", { min: 2, max: 200 }),
    body("category")
      .optional({ values: "falsy" })
      .isIn([
        "spillage",
        "spoilage",
        "over_prep",
        "over_pour",
        "quality",
        "staff_meal",
        "complimentary",
        "other",
      ]),
    body("requires_note").optional({ values: "falsy" }).isBoolean(),
    body("requires_approval").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  wastageController.createReason
);

router.put(
  "/wastage/reasons/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("reason").optional({ values: "falsy" }).isString().trim().isLength({ min: 2, max: 200 }),
    body("category")
      .optional({ values: "falsy" })
      .isIn([
        "spillage",
        "spoilage",
        "over_prep",
        "over_pour",
        "quality",
        "staff_meal",
        "complimentary",
        "other",
      ]),
    body("requires_note").optional({ values: "falsy" }).isBoolean(),
    body("requires_approval").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
  ]),
  wastageController.updateReason
);

router.delete(
  "/wastage/reasons/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  wastageController.deleteReason
);

router.get(
  "/wastage/analysis",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
    query("itemId").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  wastageController.getAnalysis
);

router.get(
  "/wastage",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("itemId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("reasonId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    query("from").optional({ values: "falsy" }).isISO8601(),
    query("to").optional({ values: "falsy" }).isISO8601(),
  ]),
  wastageController.listEntries
);

router.post(
  "/wastage",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("reason_id").isInt({ min: 1 }).withMessage("a wastage reason is required"),
    body("quantity").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("note", { max: 500 }),
  ]),
  wastageController.recordWastage
);

router.post(
  "/wastage/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  wastageController.approveWastage
);

router.post(
  "/wastage/:id/reject",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  wastageController.rejectWastage
);

/* -------------------------------------------------------------------------- */
/* Units                                                                       */
/* -------------------------------------------------------------------------- */

router.get(
  "/units",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  recipeCostController.listUnitConversions
);

router.post(
  "/units/convert",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    body("quantity").isFloat({ min: 0 }).withMessage("must be a number"),
    requiredString("from_unit", { max: 20 }),
    requiredString("to_unit", { max: 20 }),
    body("item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  recipeCostController.convertQuantity
);

router.post(
  "/units/parse",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([requiredString("text", { max: 100 })]),
  recipeCostController.parseQuantity
);

router.post(
  "/units",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    requiredString("from_unit", { max: 20 }),
    requiredString("to_unit", { max: 20 }),
    body("multiplier").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
    body("item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  recipeCostController.createUnitConversion
);

router.put(
  "/units/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("from_unit").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("to_unit").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("multiplier").optional({ values: "falsy" }).isFloat({ gt: 0 }),
    body("item_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  recipeCostController.updateUnitConversion
);

router.delete(
  "/units/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  recipeCostController.deleteUnitConversion
);

/* -------------------------------------------------------------------------- */
/* Batches                                                                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/batches/expiry-report",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("days").optional({ values: "falsy" }).isInt({ min: 1, max: 365 })]),
  locationController.getExpiryReport
);

router.get(
  "/batches",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("itemId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("locationId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    query("expiringInDays").optional({ values: "falsy" }).isInt({ min: 1, max: 365 }),
  ]),
  locationController.listBatches
);

router.post(
  "/batches",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("quantity").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("batch_code", { max: 96 }),
    optionalString("barcode", { max: 96 }),
    body("unit_cost").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("expires_at").optional({ values: "falsy" }).isISO8601(),
  ]),
  locationController.createBatch
);

router.post(
  "/batches/consume",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("inventory_item_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("quantity").isFloat({ gt: 0 }).withMessage("must be greater than zero"),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  locationController.consumeBatches
);

router.get(
  "/batches/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  locationController.getBatch
);

router.put(
  "/batches/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    optionalString("batch_code", { max: 96 }),
    optionalString("barcode", { max: 96 }),
    body("expires_at").optional({ values: "falsy" }).isISO8601(),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("status")
      .optional({ values: "falsy" })
      .isIn(["active", "quarantine", "expired", "consumed", "depleted"]),
  ]),
  locationController.updateBatch
);

router.post(
  "/batches/:id/status",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("status")
      .isIn(["active", "quarantine", "expired", "consumed", "depleted"])
      .withMessage("must be a valid batch status"),
  ]),
  locationController.setBatchStatus
);

/* -------------------------------------------------------------------------- */
/* Stock counts & reconciliation                                               */
/* -------------------------------------------------------------------------- */

router.get(
  "/stock-counts",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 40 }),
    query("locationId").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  locationController.listStockCounts
);

router.post(
  "/stock-counts",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("location_id").isInt({ min: 1 }).withMessage("must be a positive integer"),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("notes", { max: 500 }),
  ]),
  locationController.createStockCount
);

router.get(
  "/stock-counts/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([idParam]),
  locationController.getStockCount
);

router.put(
  "/stock-counts/:id/counts",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("items").isArray({ min: 1 }).withMessage("at least one item is required"),
  ]),
  locationController.recordStockCounts
);

router.post(
  "/stock-counts/:id/submit",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  locationController.submitStockCount
);

router.post(
  "/stock-counts/:id/approve",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  locationController.approveStockCount
);

router.post(
  "/stock-counts/:id/post",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([idParam]),
  locationController.postStockCount
);

/* -------------------------------------------------------------------------- */
/* Valuation & recipe costing                                                  */
/* -------------------------------------------------------------------------- */

router.get(
  "/valuation",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("method")
      .optional({ values: "falsy" })
      .isIn(["weighted_average", "fifo"]),
    query("locationId").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  recipeCostController.getValuation
);

router.get(
  "/recipe-cost/menu",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("categoryId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("onlyLossMaking").optional({ values: "falsy" }).isBoolean(),
    query("search").optional({ values: "falsy" }).isString().isLength({ max: 100 }),
  ]),
  recipeCostController.getMenuProfitability
);

router.get(
  "/recipe-cost/:menuItemId",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    param("menuItemId").isInt({ min: 1 }).withMessage("must be a positive integer"),
    query("variantId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("addonIds").optional({ values: "falsy" }).isString().isLength({ max: 200 }),
  ]),
  recipeCostController.getMenuItemCost
);

/* -------------------------------------------------------------------------- */
/* Reorder                                                                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/reorder/suggestions",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("days").optional({ values: "falsy" }).isInt({ min: 1, max: 365 }),
    query("locationId").optional({ values: "falsy" }).isInt({ min: 1 }),
  ]),
  reorderController.getSuggestions
);

router.get(
  "/reorder/low-stock",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([query("locationId").optional({ values: "falsy" }).isInt({ min: 1 })]),
  reorderController.getLowStockAlerts
);

router.post(
  "/reorder/draft-po",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    body("supplierId").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outletId").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("expectedDate").optional({ values: "falsy" }).isISO8601(),
    optionalString("notes", { max: 500 }),
    body("items").optional({ values: "falsy" }).isArray(),
  ]),
  reorderController.createDraftPurchaseOrder
);

/* -------------------------------------------------------------------------- */
/* Inventory items (the procurement fields)                                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/items",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("search").optional({ values: "falsy" }).isString().isLength({ max: 100 }),
    query("status").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    query("locationId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("supplierId").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("page").optional({ values: "falsy" }).isInt({ min: 1 }),
    query("perPage").optional({ values: "falsy" }).isInt({ min: 1, max: 200 }),
  ]),
  reorderController.listItems
);

router.post(
  "/items/bulk-price-update",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([body("items").isArray({ min: 1 }).withMessage("at least one item is required")]),
  reorderController.bulkPriceUpdate
);

router.post(
  "/items/bulk-stock-adjustment/preview",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([body("items").isArray({ min: 1 }).withMessage("at least one item is required")]),
  reorderController.previewBulkStockAdjustment
);

router.post(
  "/items/bulk-stock-adjustment",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([body("items").isArray({ min: 1 }).withMessage("at least one item is required")]),
  reorderController.applyBulkStockAdjustment
);

router.put(
  "/items/:id",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(WRITE_PERMISSIONS),
  validate([
    idParam,
    body("title").optional({ values: "falsy" }).isString().trim().isLength({ min: 1, max: 255 }),
    body("unit").optional({ values: "falsy" }).isString().isLength({ max: 20 }),
    body("cost_price").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("supplier_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    optionalString("barcode", { max: 96 }),
    optionalString("hsn_code", { max: 12 }),
    body("reorder_quantity").optional({ values: "falsy" }).isFloat({ min: 0 }),
    body("location_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("outlet_id").optional({ values: "falsy" }).isInt({ min: 1 }),
    body("track_batches").optional({ values: "falsy" }).isBoolean(),
    body("is_active").optional({ values: "falsy" }).isBoolean(),
    optionalString("notes", { max: 500 }),
  ]),
  reorderController.updateItem
);

/* -------------------------------------------------------------------------- */
/* Margin cockpit (FEA-04)                                                     */
/* -------------------------------------------------------------------------- */

router.get(
  "/margin-cockpit",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    query("month")
      .optional({ values: "falsy" })
      .matches(/^\d{4}-(0[1-9]|1[0-2])$/)
      .withMessage("must be YYYY-MM"),
  ]),
  async (req, res) => {
    const marginCockpit = require("../services/margin_cockpit.service");
    const data = await marginCockpit.getMarginCockpitDB(req.user.tenant_id, {
      month: req.query.month,
    });
    return res.status(200).json({ success: true, data });
  }
);

router.post(
  "/margin-cockpit/simulate",
  isLoggedIn,
  isAuthenticated,
  isSubscriptionActive,
  authorize(READ_PERMISSIONS),
  validate([
    body("menuItemId").isInt({ min: 1 }).withMessage("menuItemId is required"),
    body("newPrice").isFloat({ min: 0 }).withMessage("newPrice must be a non-negative number"),
  ]),
  async (req, res) => {
    const marginCockpit = require("../services/margin_cockpit.service");
    const data = await marginCockpit.simulatePriceChange(req.user.tenant_id, {
      menuItemId: req.body.menuItemId,
      newPrice: req.body.newPrice,
    });
    return res.status(200).json({ success: true, data });
  }
);

module.exports = router;
