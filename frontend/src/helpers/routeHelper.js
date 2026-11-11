import { hasPermission } from "./permissionHelper";
import { SCOPES } from "../config/scopes";

/**
 * Resolve the authoritative operational landing workspace for any authenticated user
 * based strictly on database-backed permissions.
 *
 * @param {object} user - User object from session/localStorage
 * @returns {string} Target dashboard path
 */
export function getDefaultDashboardRoute(user) {
  if (!user) return "/login";
  const role = String(user.role || "").toLowerCase();
  if (role === "admin" || role === "superadmin") return "/dashboard/home";

  // Dedicated Kitchen role (e.g. Chef, KDS station) -> /dashboard/kitchen
  if (hasPermission(user, "kitchen.kot.view") && !hasPermission(user, "pos.access") && !hasPermission(user, "reports.view")) {
    return "/dashboard/kitchen";
  }

  // Dedicated Inventory / Store role -> /dashboard/inventory
  if ((hasPermission(user, "inventory.items.manage") || hasPermission(user, "inventory.manage") || hasPermission(user, "inventory.view")) && !hasPermission(user, "pos.access") && !hasPermission(user, "reports.view")) {
    return "/dashboard/inventory";
  }
  if ((hasPermission(user, "inventory.items.manage") || hasPermission(user, "inventory.manage")) && !hasPermission(user, "reports.view")) {
    return "/dashboard/inventory";
  }

  // Operational POS staff (Cashier, Waiter) without executive reports access -> /dashboard/pos
  if (hasPermission(user, "pos.access")) {
    if (!hasPermission(user, "reports.view")) {
      return "/dashboard/pos";
    }
    // Management with both POS and Reports -> /dashboard/home
    return "/dashboard/home";
  }

  // Executives, Accountants, Auditors with reporting / dashboard permissions -> /dashboard/home
  if (hasPermission(user, SCOPES.DASHBOARD) || hasPermission(user, "reports.view") || hasPermission(user, "accounting.view")) {
    return "/dashboard/home";
  }

  // Kitchen display
  if (hasPermission(user, "kitchen.display.manage")) {
    return "/dashboard/kitchen";
  }

  // Orders only
  if (hasPermission(user, "orders.view")) {
    return "/dashboard/orders";
  }

  return "/dashboard/profile";
}
