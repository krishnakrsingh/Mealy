import { Navigate } from "react-router-dom";
import { getUserDetailsInLocalStorage } from "./UserDetails";
import { PLAN_FEATURES } from "../config/scopes";

const ScopeProtectedRoute = ({ children, scopes }) => {
  const user = getUserDetailsInLocalStorage();
  const role = user?.role;
  const userPlanFeatures = Array.isArray(user?.planFeatures)
  ? user?.planFeatures
  : String(user?.planFeatures || "").split(",");

  const isActive = user?.is_active;

  if (!isActive) return <Navigate to="/dashboard/inactive-subscription" replace />;

  if (role === "admin") {
    return children;
  }

  if (!scopes || scopes.length === 0) {
    return children;
  }

  // check plan scopes
  const hasPlanAccess = scopes.some((scope) => userPlanFeatures?.includes(scope));

  if (!hasPlanAccess) {
    return <Navigate to="/no-access" replace />;
  }

  const userScopes = String(user?.scope || "").split(",");

  // check scopes
  const hasAccess = scopes.some((scope) => userScopes?.includes(scope));

  if (hasAccess) {
    return children;
  }

  return <Navigate to="/no-access" replace />;
};

export default ScopeProtectedRoute;
