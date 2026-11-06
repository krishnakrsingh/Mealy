/**
 * Permission gate (feature-level RBAC).
 *
 * `authorize()` works on coarse scopes; a handful of actions need a named
 * permission from the catalogue (`orders.reprint`, `orders.hold`, ...).
 * Administrators bypass the check exactly like they bypass scope checks; every
 * other user must hold the code (or a `module.*` / `*` wildcard).
 */

const { ROLES } = require("../config/user.config");
const permissionService = require("../services/permission.service");

/**
 * @param {string} code a code from `PERMISSION_CATALOGUE`
 */
function requirePermission(code) {
  return async (req, res, next) => {
    try {
      if (!req.user || !req.user.username || !req.user.tenant_id) {
        return res.status(401).json({
          success: false,
          code: "UNAUTHENTICATED",
          message: "Please sign in again",
        });
      }
      if (req.user.role === ROLES.ADMIN) return next();

      const allowed = await permissionService.userHasPermission(
        req.user.username,
        req.user.tenant_id,
        code
      );
      if (!allowed) {
        return res.status(403).json({
          success: false,
          code: "INSUFFICIENT_PERMISSION",
          message: `This action requires the "${code}" permission`,
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { requirePermission };
