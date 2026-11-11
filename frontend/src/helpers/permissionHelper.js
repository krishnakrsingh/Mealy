/**
 * Frontend Permission Helper (Single Authoritative RBAC Architecture).
 *
 * Evaluates authorization requirements strictly against the user's database
 * permissions array (`user.permissions`) populated on login/refresh.
 *
 * Zero hardcoded role checks.
 * Zero coarse string switches.
 * Zero domain prefix wildcard shortcuts.
 */

import { PERMISSIONS } from "../config/permissions";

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
 * Rules:
 * 1. Database-backed permissions in `user.permissions` are the sole authority.
 * 2. Exact match (`code`), module wildcard (`module.*`), or root (`*`).
 * 3. Supports options: `{ mode: "ANY" | "ALL" }` (default "ANY").
 *
 * @param {object} user - User details from localStorage
 * @param {string|string[]} requirement - Canonical permission code or array of permissions
 * @param {object|string} [options] - Evaluation mode ({ mode: "ANY" | "ALL" })
 * @returns {boolean}
 */
export function hasPermission(user, requirement, options = { mode: "ANY" }) {
  if (!user) return false;
  const permissions = getUserPermissions(user);
  if (!permissions || permissions.length === 0) return false;

  // Root wildcard grants all
  if (permissions.includes("*")) return true;

  const mode = typeof options === "string" ? options : (options?.mode || "ANY");
  const reqs = Array.isArray(requirement) ? requirement : [requirement];
  if (reqs.length === 0) return false;

  const checkSingle = (req) => {
    if (!req) return false;
    const reqStr = String(req).trim();

    // Exact canonical match
    if (permissions.includes(reqStr)) return true;

    // Module wildcard (e.g. "pos.*" grants "pos.access")
    if (reqStr.includes(".")) {
      const module = reqStr.split(".")[0];
      if (permissions.includes(`${module}.*`)) return true;
    }

    return false;
  };

  if (mode === "ALL") {
    return reqs.every(checkSingle);
  }
  return reqs.some(checkSingle);
}

export default hasPermission;
