import { Navigate } from "react-router-dom";
import { getUserDetailsInLocalStorage } from "./UserDetails";
import { hasPermission } from "./permissionHelper";

/**
 * Single Authoritative Route Guard.
 * Evaluates access strictly against relational database-backed permissions in user.permissions.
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

  // Single authoritative check against database-backed permissions
  const hasAccess = hasPermission(user, required, { mode });

  if (hasAccess) {
    return children;
  }

  return <Navigate to="/no-access" replace />;
};

export default ScopeProtectedRoute;
