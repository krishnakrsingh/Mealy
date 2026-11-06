const crypto = require("crypto");
const logger = require("./logger");

/**
 * Request correlation id.
 *
 * Attaches a unique id to every request so a single user action can be traced
 * across the API, the audit log, the event bus and the scheduler.
 */
function requestContext(req, res, next) {
  const incoming = req.get("x-request-id");
  const requestId =
    incoming && /^[A-Za-z0-9._-]{8,128}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();

  req.requestId = requestId;
  req.startedAt = Date.now();
  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const durationMs = Date.now() - req.startedAt;
    if (durationMs > 2000) {
      logger.warn("slow request", {
        rid: requestId,
        method: req.method,
        path: String(req.originalUrl || req.path || "").slice(0, 300),
        status: res.statusCode,
        durationMs,
      });
    }
  });

  next();
}

module.exports = { requestContext };
