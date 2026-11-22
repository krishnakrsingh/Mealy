import ApiClient from "../helpers/ApiClient";

/**
 * Revoke the current server session as part of the central forced-logout path.
 *
 * This lives in a controller because it is the only layer allowed (by the
 * api-layer gate in scripts/api-layer-check.cjs) to use the shared HTTP client.
 * `skipAuthRefresh` stops the response interceptor from refreshing / re-entering
 * the forced-logout flow if the sign-out itself returns 401, and the short
 * timeout keeps sign-out fail-closed and non-blocking.
 */
export function revokeSession(role) {
  const url = role === "superadmin" ? "/superadmin/signout" : "/auth/signout";
  return ApiClient.post(url, undefined, { skipAuthRefresh: true, timeout: 3000 });
}
