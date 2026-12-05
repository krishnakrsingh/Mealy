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

  // Waiters hold POS_ACCESS and KITCHEN_KOT_VIEW but no reports access. They
  // must land in their own tablet workflow, not in the cashier register.
  if (
    hasPermission(user, PERMISSIONS.POS_ACCESS) &&
    hasPermission(user, PERMISSIONS.KITCHEN_KOT_VIEW) &&
    !hasPermission(user, PERMISSIONS.REPORTS_VIEW)
  ) {
    return "/dashboard/waiter";
  }

  // Operational POS staff (Cashier) without executive reports access -> /dashboard/pos
  if (hasPermission(user, PERMISSIONS.POS_ACCESS)) {
    if (!hasPermission(user, PERMISSIONS.REPORTS_VIEW)) {
      return "/dashboard/pos";
    }
    // Management with both POS and Reports -> /dashboard/home
    return "/dashboard/home";
  }

  // Landing must match the guard of the target route. Sending a reports-only
  // or accounting-only user to /dashboard/home produced a /no-access screen.
  if (hasPermission(user, PERMISSIONS.DASHBOARD_VIEW)) {
    return "/dashboard/home";
  }
  if (hasPermission(user, PERMISSIONS.REPORTS_VIEW)) {
    return "/dashboard/reports";
  }
  if (hasPermission(user, PERMISSIONS.ACCOUNTING_VIEW)) {
    return "/dashboard/accounting/chart-of-accounts";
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
