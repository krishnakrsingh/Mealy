/**
 * Centralised auth-cookie options (SEC-04).
 *
 * Every cookie the platform sets goes through here so the security flags can
 * never drift between call sites. The defaults are production safe:
 *
 *   SameSite=Lax  — the browser withholds the cookie on cross-site POSTs,
 *                   which is the primary CSRF defence. Set COOKIE_SAME_SITE
 *                   to `none` only when the SPA and the API are served from
 *                   different origins (the local dev rig); `none` implies
 *                   `Secure`.
 *   HttpOnly      — JavaScript can never read the session cookie.
 *   Path=/        — no per-path scoping mistakes.
 *
 * The CSRF double-submit token is created by `src/middlewares/csrf.middleware.js`
 * and is *not* httpOnly, because the check needs the value on both sides of
 * the request; it is not a credential.
 */

const { CONFIG } = require("../config");

const isProduction = String(process.env.NODE_ENV || "").toLowerCase() === "production";

/**
 * Normalise COOKIE_SAME_SITE. Anything unrecognised falls back to `lax`, never
 * to `none`.
 */
function sameSite() {
  const raw = String(process.env.COOKIE_SAME_SITE || "lax").trim().toLowerCase();
  if (raw === "none") return "none";
  if (raw === "strict") return "strict";
  return "lax";
}

function baseOptions() {
  const value = sameSite();
  const domain =
    !CONFIG.FRONTEND_DOMAIN_COOKIE ||
    CONFIG.FRONTEND_DOMAIN_COOKIE === "localhost" ||
    CONFIG.FRONTEND_DOMAIN_COOKIE === "127.0.0.1"
      ? undefined
      : CONFIG.FRONTEND_DOMAIN_COOKIE;

  const options = {
    httpOnly: true,
    path: "/",
    sameSite: value,
    secure: isProduction || value === "none",
  };

  if (domain) {
    options.domain = domain;
  }

  return options;
}

/** The access/refresh/authenticated cookies. */
function cookieOptions() {
  return baseOptions();
}

/** Same flags; call sites add the expiry. */
function refreshCookieOptions() {
  return baseOptions();
}

/** Clearing a cookie must carry the same path/domain/flags as setting it. */
function clearCookieOptions() {
  return baseOptions();
}

/** The CSRF double-submit cookie. Not a credential, so readable by the SPA. */
function csrfCookieOptions() {
  return {
    ...baseOptions(),
    httpOnly: false,
  };
}

module.exports = {
  cookieOptions,
  refreshCookieOptions,
  clearCookieOptions,
  csrfCookieOptions,
  sameSite,
};
