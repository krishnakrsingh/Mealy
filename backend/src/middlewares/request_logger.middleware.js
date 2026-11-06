/**
 * Request access-log middleware (OPS-06).
 *
 * One JSON line per completed request. The request id produced by
 * `requestContext` is carried through, so a single rid joins the access log,
 * the error report and the audit trail.
 */

"use strict";

const logger = require("../utils/logger");

function requestLogger(req, res, next) {
  const startedAt = Date.now();

  res.on("finish", () => {
    logger.info("request", {
      rid: req.requestId || null,
      method: req.method,
      path: String(req.originalUrl || req.path || "").slice(0, 300),
      status: res.statusCode,
      durationMs: Date.now() - startedAt,
      tenant_id: req.user?.tenant_id ?? null,
      username: req.user?.username ?? null,
      ip: req.ip || req.connection?.remoteAddress || null,
    });
  });

  next();
}

module.exports = { requestLogger };
