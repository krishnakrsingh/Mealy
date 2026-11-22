import ApiClient from "../helpers/ApiClient";

/**
 * Platform superadmin 2FA steps.
 *
 * Superadmin sign-in is a multi-step flow over the single public
 * /superadmin/signin route. The short-lived, single-use challenge token
 * returned by the password step is the credential for every step below and
 * grants no session on its own — sign-in completes only when `verify` succeeds.
 */
export function enrollSuperAdmin2FA(challengeToken) {
  return ApiClient.post("/superadmin/signin", { step: "enroll", challengeToken });
}

export function confirmSuperAdmin2FA(challengeToken, code) {
  return ApiClient.post("/superadmin/signin", { step: "confirm", challengeToken, code });
}

export function verifySuperAdmin2FA(challengeToken, code) {
  return ApiClient.post("/superadmin/signin", { step: "verify", challengeToken, code });
}
