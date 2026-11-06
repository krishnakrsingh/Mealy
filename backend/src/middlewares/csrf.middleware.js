/**
 * CSRF protection (SEC-04).
 *
 * Cookies are SameSite=Lax where possible. Where the SPA and the API are on
 * different origins (the local dev rig), Lax is impossible and the double
 * submit is the barrier instead: a cross-site form or fetch can carry the
 * victim's cookie, but it cannot read it, so it cannot produce the matching
 * `X-CSRF-Token` header.
 *
 * Rules:
 *   - safe methods pass through;
 *   - webhook endpoints are exempt (HMAC-verified, cookie-less);
 *   - anonymous calls (no staff cookie present) pass through — there is no
 *     ambient authority to steal;
 *   - everything else needs a matching header and cookie, compared in
 *     constant time.
 */

const crypto = require("crypto");
const { csrfCookieOptions } = require("../utils/cookie");

const CSRF_COOKIE = "restroprosaas__csrf";
const CSRF_HEADER = "x-csrf-token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const EXEMPT_PREFIXES = [
  "/api/v1/auth/stripe-webhook",
  "/api/v1/auth/paystack-webhook",
];

/** Issue a fresh token. Safe to call pre-login; holds no authority. */
function issueCsrfToken(req, res) {
  const token = crypto.randomBytes(32).toString("hex");
  res.cookie(CSRF_COOKIE, token, csrfCookieOptions());
  return res.status(200).json({ success: true, csrfToken: token });
}

function csrfProtection(req, res, next) {
  const method = String(req.method || "GET").toUpperCase();
  if (SAFE_METHODS.has(method)) return next();

  const url = String(req.originalUrl || req.url || "");
  if (EXEMPT_PREFIXES.some((prefix) => url.startsWith(prefix))) return next();

  /* The check exists to stop a cross-site page riding on an ambient staff
     cookie. No staff cookie means no ambient authority, so public endpoints
     (the QR menu, webhooks, pre-login sign-in) are unaffected. */
  const hasStaffCookie = Boolean(req.cookies?.accessToken || req.cookies?.refreshToken);
  if (!hasStaffCookie) return next();

  const header = req.headers[CSRF_HEADER];
  const cookie = req.cookies?.[CSRF_COOKIE];

  if (!header || !cookie) {
    return res.status(403).json({
      success: false,
      code: "CSRF_TOKEN_MISSING",
      message: "A CSRF token is required for this request.",
    });
  }

  const headerBuf = Buffer.from(String(header));
  const cookieBuf = Buffer.from(String(cookie));
  if (headerBuf.length !== cookieBuf.length || !crypto.timingSafeEqual(headerBuf, cookieBuf)) {
    return res.status(403).json({
      success: false,
      code: "CSRF_TOKEN_MISMATCH",
      message: "A CSRF token is required for this request.",
    });
  }

  return next();
}

module.exports = {
  CSRF_COOKIE,
  CSRF_HEADER,
  issueCsrfToken,
  csrfProtection,
};
