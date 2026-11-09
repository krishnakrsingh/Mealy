import { SCOPES } from "../config/scopes";

/**
 * Resolve the operational landing workspace for any authenticated user
 * based on role and effective scopes.
 *
 * @param {object} user
 * @returns {string} Target dashboard path
 */
export function getDefaultDashboardRoute(user) {
  if (!user) return "/login";
  const role = user.role;
  if (role === "admin" || role === "superadmin") return "/dashboard/home";

  const rawScopes = user.scope || "";
  const userScopes = typeof rawScopes === "string"
    ? rawScopes.split(",").map((s) => s.trim())
    : (Array.isArray(rawScopes) ? rawScopes : []);

  if (userScopes.includes(SCOPES.DASHBOARD)) return "/dashboard/home";
  if (userScopes.includes(SCOPES.POS)) return "/dashboard/pos";
  if (userScopes.includes(SCOPES.KITCHEN) || userScopes.includes(SCOPES.KITCHEN_DISPLAY)) return "/dashboard/kitchen";
  if (userScopes.includes(SCOPES.INVOICES)) return "/dashboard/invoices";
  if (userScopes.includes(SCOPES.INVENTORY)) return "/dashboard/inventory";
  if (userScopes.includes(SCOPES.ORDERS)) return "/dashboard/orders";
  if (userScopes.includes(SCOPES.REPORTS)) return "/dashboard/reports";

  return "/dashboard/profile";
}
