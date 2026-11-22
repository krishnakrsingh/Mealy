/**
 * Frontend Permission Helper (UI gating only — NOT a security boundary).
 *
 * Evaluates authorization requirements against the user's database-backed
 * permissions array (`user.permissions`) populated on login/refresh and cached
 * in localStorage. That blob is browser-editable, so these checks exist purely
 * to hide UI the user cannot use. The BACKEND (auth.middleware authorize() /
 * isSuperAdmin, superadmin routes) is the authoritative enforcement point and
 * must always be trusted over anything computed here.
 *
 * Zero hardcoded role checks.
 * Zero root-wildcard grants (a client-editable '*' must never unlock anything).
 * Zero coarse string switches.
 * Zero domain prefix wildcard shortcuts.
 */

import { PERMISSIONS } from "../config/permissions";

/**
 * Extract permissions array safely from user object in localStorage.
 * NOTE: the source object is browser-editable and therefore untrusted; this
 * only normalises its shape for UI gating, it does not authenticate anything.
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
 * 1. Database-backed permissions in `user.permissions` are the sole authority
 *    for UI gating; the backend remains the authoritative enforcement point.
 * 2. Exact match (`code`) or module wildcard (`module.*`) only. The legacy
 *    root wildcard (`*`) is intentionally NOT honoured client-side: it can be
 *    injected into localStorage and the backend never grants it to users/roles.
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

  // NOTE: no root-wildcard ("*") shortcut on purpose. localStorage is
  // user-editable, so a forged `{"permissions":["*"]}` blob must fail closed.
  // The backend prohibits granting "*" to users/roles and is the authority.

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
