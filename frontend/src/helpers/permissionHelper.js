/**
 * Frontend Permission Helper (Single Authoritative RBAC Architecture).
 *
 * Evaluates authorization requirements strictly against the user's database
 * permissions array (`user.permissions`) populated on login/refresh.
 *
 * Rules:
 * 1. Admin superusers (`role === "admin"`) hold full tenant authority.
 * 2. Wildcard grants (`*` or `module.*`) are fully respected.
 * 3. Domain module tokens (e.g. SCOPES.POS) map to their domain permissions.
 * 4. Granular permission codes (e.g. 'pos.order.create') check exact grants.
 */

/**
 * Extract permissions array safely from user object in localStorage.
 * @param {object} user
 * @returns {string[]}
 */
export function getUserPermissions(user) {
  if (!user) return [];
  if (Array.isArray(user.permissions)) return user.permissions;
  if (typeof user.permissions === "string") {
    try {
      const parsed = JSON.parse(user.permissions);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return user.permissions.split(",").map((p) => p.trim()).filter(Boolean);
    }
  }
  return [];
}

/**
 * Check whether a user possesses the required permission(s).
 *
 * @param {object} user - User details from localStorage
 * @param {string|string[]} requirement - Permission code or array of permissions/scopes
 * @returns {boolean}
 */
export function hasPermission(user, requirement) {
  if (!user) return false;

  // 1. Tenant admin retains full access across the tenant
  if (String(user.role || "").toLowerCase() === "admin") {
    return true;
  }

  const permissions = getUserPermissions(user);
  if (!permissions || permissions.length === 0) return false;

  // Wildcard grant
  if (permissions.includes("*")) return true;

  const reqs = Array.isArray(requirement) ? requirement : [requirement];
  if (reqs.length === 0) return false;

  return reqs.some((req) => {
    if (!req) return false;
    const reqStr = String(req).trim();

    // Direct match
    if (permissions.includes(reqStr)) return true;

    // Module wildcard grant ("pos.*") covers "pos.access"
    if (reqStr.includes(".")) {
      const module = reqStr.split(".")[0];
      if (permissions.includes(`${module}.*`)) return true;
    }

    // Domain scope mapping for module-level route guards & navbar items
    const upper = reqStr.toUpperCase();
    switch (upper) {
      case "POS":
        return permissions.some((p) => p.startsWith("pos."));
      case "ORDERS":
      case "ORDER_STATUS":
      case "ORDER_STATUS_DISPLAY":
        return permissions.some((p) => p.startsWith("orders."));
      case "KITCHEN":
      case "KITCHEN_DISPLAY":
        return permissions.some((p) => p.startsWith("kitchen."));
      case "INVENTORY":
      case "VIEW_INVENTORY":
      case "MANAGE_INVENTORY":
        return permissions.some((p) => p.startsWith("inventory."));
      case "REPORTS":
        return permissions.some((p) => p.startsWith("reports."));
      case "SETTINGS":
        return permissions.some(
          (p) =>
            p.startsWith("settings.") ||
            p.startsWith("gateways.") ||
            p.startsWith("billing.") ||
            p.startsWith("staff.")
        );
      case "STAFF":
        return permissions.some((p) => p.startsWith("staff."));
      case "CUSTOMERS":
      case "VIEW_CUSTOMERS":
      case "MANAGE_CUSTOMERS":
      case "MEMBERSHIP":
        return permissions.some((p) => p.startsWith("customers."));
      case "INVOICES":
        return permissions.some(
          (p) =>
            p.startsWith("finance.") ||
            p.startsWith("accounting.") ||
            p.startsWith("billing.")
        );
      case "RESERVATIONS":
      case "VIEW_RESERVATIONS":
      case "MANAGE_RESERVATIONS":
        return permissions.some(
          (p) =>
            p === "pos.table.manage" ||
            p.startsWith("orders.") ||
            p.startsWith("customers.")
        );
      case "DASHBOARD":
        return permissions.some(
          (p) =>
            p.startsWith("reports.") ||
            p.startsWith("accounting.") ||
            p.startsWith("dashboard.")
        );
      default: {
        const prefix = reqStr.toLowerCase() + ".";
        return permissions.some((p) => p.startsWith(prefix));
      }
    }
  });
}
