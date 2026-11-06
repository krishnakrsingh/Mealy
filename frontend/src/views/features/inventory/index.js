/**
 * Inventory & procurement — screen catalogue.
 *
 * `src/App.jsx` is owned by another workstream, so the routes are NOT
 * registered here. This module exports every screen plus the route paths so
 * the integrator can mount them with a single import:
 *
 *   import {
 *     SuppliersPage,
 *     PurchaseOrdersPage,
 *     PurchaseOrderDetailPage,
 *     GoodsReceiptPage,
 *     StockTransfersPage,
 *     LocationsPage,
 *     WastagePage,
 *     StockCountPage,
 *     RecipeCostPage,
 *     ReorderPage,
 *     ItemCostBadge,
 *   } from "./views/features/inventory";
 *
 * Suggested routes (all below the existing `/dashboard` layout, inside the
 * `SCOPES.INVENTORY` guard):
 *
 *   /dashboard/inventory/suppliers         -> SuppliersPage
 *   /dashboard/inventory/purchase-orders    -> PurchaseOrdersPage
 *   /dashboard/inventory/purchase-orders/:id -> PurchaseOrderDetailPage
 *   /dashboard/inventory/goods-receipt/:id  -> GoodsReceiptPage
 *   /dashboard/inventory/stock-transfers    -> StockTransfersPage
 *   /dashboard/inventory/locations          -> LocationsPage
 *   /dashboard/inventory/wastage            -> WastagePage
 *   /dashboard/inventory/stock-counts       -> StockCountPage
 *   /dashboard/inventory/recipe-cost        -> RecipeCostPage
 *   /dashboard/inventory/reorder            -> ReorderPage
 *
 * The navigation links to those screens live in `src/views/InventoryPage.jsx`
 * (the "Procurement" dropdown), so the screens are reachable as soon as the
 * routes exist.
 *
 * `ItemCostBadge` is a drop-in badge for the menu item screen
 * (`src/views/SettingsViews/MenuItemViewPage.jsx`): it shows the recipe
 * cost, the selling price and the margin of a menu item.
 */

export { default as SuppliersPage } from "./SuppliersPage";
export { default as PurchaseOrdersPage } from "./PurchaseOrdersPage";
export { default as PurchaseOrderDetailPage } from "./PurchaseOrderDetailPage";
export { default as GoodsReceiptPage } from "./GoodsReceiptPage";
export { default as StockTransfersPage } from "./StockTransfersPage";
export { default as LocationsPage } from "./LocationsPage";
export { default as WastagePage } from "./WastagePage";
export { default as StockCountPage } from "./StockCountPage";
export { default as RecipeCostPage } from "./RecipeCostPage";
export { default as ReorderPage } from "./ReorderPage";
export { default as SerialNumbersPage } from "./SerialNumbersPage";
export { default as ProductionPage } from "./ProductionPage";
export { default as BuffetPage } from "./BuffetPage";
export { default as BarCountPage } from "./BarCountPage";
export { default as KegsPage } from "./KegsPage";
export { default as LiquorRegisterPage } from "./LiquorRegisterPage";
export { default as RequisitionsPage } from "./RequisitionsPage";
export { default as QuotationsPage } from "./QuotationsPage";
export { default as QuotationComparePage } from "./QuotationComparePage";
export { default as CentralKitchenPage } from "./CentralKitchenPage";
export { default as ItemCostBadge } from "./ItemCostBadge";

export { default as api } from "./api";
export * from "./api";

/** The route path of every screen, so the router and the links agree. */
export const INVENTORY_ROUTES = {
  suppliers: "/dashboard/inventory/suppliers",
  purchaseOrders: "/dashboard/inventory/purchase-orders",
  purchaseOrderDetail: "/dashboard/inventory/purchase-orders/:id",
  goodsReceipt: "/dashboard/inventory/goods-receipt/:id",
  stockTransfers: "/dashboard/inventory/stock-transfers",
  locations: "/dashboard/inventory/locations",
  wastage: "/dashboard/inventory/wastage",
  stockCounts: "/dashboard/inventory/stock-counts",
  recipeCost: "/dashboard/inventory/recipe-cost",
  reorder: "/dashboard/inventory/reorder",
  serialNumbers: "/dashboard/inventory/serial-numbers",
  production: "/dashboard/inventory/production",
  buffet: "/dashboard/inventory/buffet",
  barCount: "/dashboard/inventory/bar-count",
  kegs: "/dashboard/inventory/kegs",
  liquorRegister: "/dashboard/inventory/liquor-register",
  requisitions: "/dashboard/inventory/requisitions",
  quotations: "/dashboard/inventory/quotations",
  quotationCompare: "/dashboard/inventory/quotations/compare",
  centralKitchen: "/dashboard/inventory/central-kitchen",
};
