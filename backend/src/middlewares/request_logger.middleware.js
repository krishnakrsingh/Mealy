/**
 * Request access-log middleware (OPS-06).
 *
 * One JSON line per completed request. The request id produced by
 * `requestContext` is carried through, so a single rid joins the access log,
 * the error report and the audit trail.
 */

"use strict";

const logger = require("../utils/logger");

/**
 * Remove the reset-password token from a URL path before it is logged.
 * The token is a credential: POST /auth/reset-password/:token carries it in
 * the path, so a raw access log would otherwise persist it verbatim.
 */
function scrubPasswordResetPath(rawPath) {
  return String(rawPath || "").replace(/(\/reset-password\/)[^/?#\s]+/gi, "$1[redacted]");
}

function requestLogger(req, res, next) {
  const startedAt = Date.now();

  res.on("finish", () => {
    logger.info("request", {
      rid: req.requestId || null,
      method: req.method,
      path: scrubPasswordResetPath(req.originalUrl || req.path || "").slice(0, 300),
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
      tenant_id: req.user?.tenant_id ?? null,
      username: req.user?.username ?? null,
      ip: req.ip || req.connection?.remoteAddress || null,
    });
  });

  next();
}

module.exports = { requestLogger, scrubPasswordResetPath };
