import { hasPermission } from "./permissionHelper";
import { PERMISSIONS } from "../config/permissions";

/**
 * Resolve the authoritative operational landing workspace for any authenticated user
 * based strictly on database-backed permissions.
 *
 * @param {object} user - User object from session/localStorage
 * @returns {string} Target dashboard path
 */
export function getDefaultDashboardRoute(user) {
  if (!user) return "/login";

  // Dedicated Kitchen role (e.g. Chef, KDS station) -> /dashboard/kitchen
  if (
    hasPermission(user, PERMISSIONS.KITCHEN_KOT_VIEW) &&
    !hasPermission(user, PERMISSIONS.POS_ACCESS) &&
    !hasPermission(user, PERMISSIONS.REPORTS_VIEW)
  ) {
    return "/dashboard/kitchen";
  }

  // Dedicated Inventory / Store role -> /dashboard/inventory
  if (
    hasPermission(user, [
      PERMISSIONS.INVENTORY_ITEMS_MANAGE,
      PERMISSIONS.INVENTORY_STOCK_ADJUST,
      PERMISSIONS.INVENTORY_VIEW,
    ]) &&
    !hasPermission(user, PERMISSIONS.POS_ACCESS) &&
    !hasPermission(user, PERMISSIONS.REPORTS_VIEW)
  ) {
    return "/dashboard/inventory";
  }
  if (
    hasPermission(user, [
      PERMISSIONS.INVENTORY_ITEMS_MANAGE,
      PERMISSIONS.INVENTORY_STOCK_ADJUST,
    ]) &&
    !hasPermission(user, PERMISSIONS.REPORTS_VIEW)
  ) {
    return "/dashboard/inventory";
  }

  // Operational POS staff (Cashier, Waiter) without executive reports access -> /dashboard/pos
  if (hasPermission(user, PERMISSIONS.POS_ACCESS)) {
    if (!hasPermission(user, PERMISSIONS.REPORTS_VIEW)) {
      return "/dashboard/pos";
    }
    // Management with both POS and Reports -> /dashboard/home
    return "/dashboard/home";
  }

  // Executives, Accountants, Auditors with reporting / dashboard permissions -> /dashboard/home
  if (
    hasPermission(user, [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.ACCOUNTING_VIEW,
    ])
  ) {
    return "/dashboard/home";
  }

  // Kitchen display
  if (hasPermission(user, PERMISSIONS.KITCHEN_DISPLAY_MANAGE)) {
    return "/dashboard/kitchen";
  }

  // Orders only
  if (hasPermission(user, PERMISSIONS.ORDERS_VIEW)) {
    return "/dashboard/orders";
  }

  return "/dashboard/profile";
}
