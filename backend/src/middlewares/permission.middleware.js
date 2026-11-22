/**
 * Permission gate (feature-level RBAC).
 *
 * `authorize()` works on coarse scopes; a handful of actions need a named
 * permission from the catalogue (`orders.reprint`, `orders.hold`, ...).
 * Access is granted solely through the user's effective (database-backed)
 * relational permissions — there is NO legacy role bypass. Every user,
 * administrators included, must hold the code (or a `module.*` / `*` wildcard).
 */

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
      // A platform "account" principal is not a staff user. Resolving its
      // e-mail against the staff `users` table would let it inherit a
      // same-named staff member's permissions, including owner standing.
      if (req.user.role === "account" || req.user.account_id) {
        return res.status(403).json({
          success: false,
          code: "STAFF_PRINCIPAL_REQUIRED",
          message: "This action requires a staff principal",
        });
      }
      // RBAC-08: no legacy role bypass. Authorization is decided exclusively by
      // the user's effective relational permissions, so a stale/forged
      // `req.user.role` claim cannot sidestep a named-permission gate.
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
