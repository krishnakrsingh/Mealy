import { Navigate } from "react-router-dom";
import { getUserDetailsInLocalStorage } from "./UserDetails";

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

  const rawScopes = user?.scope || "";
  const userScopes = typeof rawScopes === "string"
    ? rawScopes.split(",").map((s) => s.trim())
    : (Array.isArray(rawScopes) ? rawScopes : []);

  // Check whether user possesses at least one required scope
  const hasAccess = scopes.some((scope) => userScopes.includes(scope));

  if (hasAccess) {
    return children;
  }

  return <Navigate to="/no-access" replace />;
};

export default ScopeProtectedRoute;
