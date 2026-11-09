/**
 * Application error type + centralised error handler.
 * Services throw AppError; controllers may let it bubble to the handler.
 */

const logger = require("./logger");

class AppError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code machine-readable code
   * @param {string} message human-readable message (already localised or English)
   * @param {object} [meta] extra fields to expose to the client
   */
  constructor(status, code, message, meta = {}) {
    super(message || code);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.meta = meta;
    this.expose = true;
    Error.captureStackTrace?.(this, AppError);
  }

  static badRequest(code, message, meta) {
    return new AppError(400, code, message, meta);
  }
  static unauthorized(code, message, meta) {
    return new AppError(401, code, message, meta);
  }
  static forbidden(code, message, meta) {
    return new AppError(403, code, message, meta);
  }
  static notFound(code, message, meta) {
    return new AppError(404, code, message, meta);
  }
  static conflict(code, message, meta) {
    return new AppError(409, code, message, meta);
  }
  static unprocessable(code, message, meta) {
    return new AppError(422, code, message, meta);
  }
  static tooManyRequests(code, message, meta) {
    return new AppError(429, code, message, meta);
  }
  static internal(code, message, meta) {
    return new AppError(500, code, message, meta);
  }
  static paymentRequired(code, message, meta) {
    return new AppError(402, code, message, meta);
  }
}

/**
 * Remove the reset-password token from a URL path before it is logged.
 * The token is a credential: POST /auth/reset-password/:token carries it in
 * the path, so a raw access/error log would otherwise persist it verbatim.
 * @param {string} rawPath
 * @returns {string}
 */
function scrubPasswordResetPath(rawPath) {
  return String(rawPath || "").replace(/(\/reset-password\/)[^/?#\s]+/gi, "$1[redacted]");
}

/** MySQL driver error codes we translate into friendly AppErrors. */
const MYSQL_ERROR_MAP = {
  ER_DUP_ENTRY: () => AppError.conflict("DUPLICATE", "A record with these details already exists"),
  ER_NO_REFERENCED_ROW: () => AppError.badRequest("INVALID_REFERENCE", "Referenced record does not exist"),
  ER_ROW_IS_REFERENCED: () => AppError.conflict("RECORD_IN_USE", "This record is referenced elsewhere"),
  ER_DATA_TOO_LONG: () => AppError.badRequest("VALUE_TOO_LONG", "A submitted value is too long"),
  ER_LOCK_WAIT_TIMEOUT: () => AppError.conflict("LOCK_TIMEOUT", "The record is busy, please retry"),
  ER_LOCK_DEADLOCK: () => AppError.conflict("DEADLOCK", "Concurrent update conflict, please retry"),
};

/**
 * Express error handler. Mount last.
 * @param {object} [overrideLogger] test hook; defaults to the structured logger
 */
function errorHandler(overrideLogger) {
  const logError =
    overrideLogger && typeof overrideLogger.error === "function"
      ? overrideLogger.error.bind(overrideLogger)
      : (msg, meta) => logger.error(msg, meta);
  // eslint-disable-next-line no-unused-vars
  return function handleError(err, req, res, next) {
    let status = err.status || 500;
    let code = err.code || "INTERNAL_ERROR";
    let message = err.message || "Something went wrong";
    let meta = err.meta || {};

    if (!err.status && err.sqlMessage) {
      const mapper = MYSQL_ERROR_MAP[err.code];
      if (mapper) {
        const mapped = mapper();
        status = mapped.status;
        code = mapped.code;
        message = mapped.message;
      }
    }

    if (status >= 500) {
      const rid = req.requestId || null;
      logError("request failed", {
        rid,
        method: req.method,
        path: scrubPasswordResetPath(req.originalUrl || req.path || "").slice(0, 300),
        status,
        code,
        tenant_id: req.user?.tenant_id ?? null,
        user: req.user?.username,
        message: err.message,
        stack: err.stack,
        sqlMessage: err.sqlMessage,
      });

      /* One request id, three trails: the log line above, the error
         report, and the audit trail. Both writes are fire-and-forget â€”
         they must never turn a 500 into a different failure. */
      const audit = require("../services/audit.service");
      const errorReport = require("../services/error_report.service");
      audit
        .record(
          {
            action: audit.ACTIONS.ERROR,
            entity: "request",
            entity_id: rid,
            summary: `${req.method} ${scrubPasswordResetPath(req.originalUrl || req.path).slice(0, 200)} -> ${status}`,
            meta: { rid, code, message: String(err.message).slice(0, 500) },
          },
          audit.contextFromRequest(req)
        )
        .catch(() => {});
      errorReport.captureServerError({ req, err, status, code }).catch(() => {});
    }

    // Localise known error codes when the request carries an i18n context.
    // Never localise 5xx: the client message must stay generic.
    if (status < 500 && req.__ && !err.expose) {
      const translated = req.__(code);
      if (translated && translated !== code) message = translated;
    }

    // Unexpected (non-AppError) 5xx are sanitized: the client only gets a
    // generic message (code/requestId only) so internal messages, stack
    // traces and SQL fragments never leak. Intentional AppError 5xx (e.g.
    // 501/503 "not configured" service errors) carry controlled messages
    // and are exposed verbatim â€” checked via err instanceof AppError.
    if (status >= 500 && !(err instanceof AppError)) {
      const rid = req.requestId || null;
      return res.status(status).json({
        success: false,
        code,
        message: "Internal server error",
        ...(rid ? { requestId: rid } : {}),
      });
    }
    res.status(status).json({
      success: false,
      code,
      message,
      ...(Object.keys(meta).length ? { meta } : {}),
    });
  };
}

/**
 * Wrap an async route handler so rejections reach the error handler.
 * @param {Function} fn
 */
function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = { AppError, errorHandler, asyncHandler, MYSQL_ERROR_MAP, scrubPasswordResetPath };
