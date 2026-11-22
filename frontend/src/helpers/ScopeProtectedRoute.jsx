import { Navigate } from "react-router-dom";
import { getUserDetailsInLocalStorage } from "./UserDetails";
import { hasPermission } from "./permissionHelper";

/**
 * Client-side route guard (UX ONLY — not a security boundary).
 *
 * Reads `user.permissions` from the browser-editable localStorage blob and
 * hides routes the user should not see. This is convenience gating: any client
 * value can be forged in devtools. The BACKEND (auth.middleware authorize() /
 * isSuperAdmin) is the authoritative enforcement point and re-checks every
 * protected request. Missing/unknown data fails closed (/no-access).
 *
 * Zero hardcoded role bypasses.
 */
const ScopeProtectedRoute = ({ children, permissions, scopes, mode = "ANY" }) => {
  const user = getUserDetailsInLocalStorage();
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const isActive = user?.is_active;
  if (String(isActive) === "0") {
    return <Navigate to="/dashboard/inactive-subscription" replace />;
  }

  const required = permissions || scopes;
  if (!required || required.length === 0) {
    return <Navigate to="/no-access" replace />;
  }

  // UX-only check against cached database-backed permissions; fails closed.
  const hasAccess = hasPermission(user, required, { mode });

  if (hasAccess) {
    return children;
  }

  return <Navigate to="/no-access" replace />;
};

export default ScopeProtectedRoute;
