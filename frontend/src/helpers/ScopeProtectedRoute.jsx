import { Navigate } from "react-router-dom";
import { getUserDetailsInLocalStorage } from "./UserDetails";
import { hasPermission } from "./permissionHelper";

const ScopeProtectedRoute = ({ children, scopes }) => {
  const user = getUserDetailsInLocalStorage();
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const role = user?.role;
  const isActive = user?.is_active;

  if (String(isActive) === "0") {
    return <Navigate to="/dashboard/inactive-subscription" replace />;
  }

  // Admin role retains full access across tenant modules
  if (role === "admin") {
    return children;
  }

  if (!scopes || scopes.length === 0) {
    return <Navigate to="/no-access" replace />;
  }

  // Single authoritative check against database-backed permissions
  const hasAccess = hasPermission(user, scopes);

  if (hasAccess) {
    return children;
  }

  return <Navigate to="/no-access" replace />;
};

export default ScopeProtectedRoute;
