/**
 * Server error reporting (OPS-06).
 *
 * A failed sale must leave the same evidence in three places — the logs, the
 * error report and the audit trail — all under one request id. The audit
 * trail is written by `errorHandler`; this module is the error report: it
 * persists a row in `client_errors` so the ops page can group failures by
 * fingerprint, and optionally forwards to Sentry when a DSN is configured.
 *
 * Writing a row must NEVER change the outcome of the request; failures are
 * logged and swallowed.
 */

"use strict";

const crypto = require("crypto");
const { query } = require("../db/pool");
const logger = require("../utils/logger");

/**
 * @param {object} input { req, err, status, code }
 */
async function captureServerError({ req, err, status, code } = {}) {
  const tenantId = req?.user?.tenant_id ?? null;
  const username = req?.user?.username ?? null;
  const rid = req?.requestId ?? null;
  const message = String(err?.message ?? "unknown error").slice(0, 1000);
  const stack = String(err?.stack ?? "").slice(0, 4000);
  const route = String(`${req?.baseUrl || ""}${req?.route?.path ?? req?.path ?? ""}`).slice(0, 255);

  /* per-tenant fingerprint so one restaurant's noise cannot mask another's */
  const fingerprint = crypto
    .createHash("sha256")
    .update(`${tenantId ?? ""}|${message}|${err?.code || ""}`)
    .digest("hex")
    .slice(0, 64);

  try {
    await query(
      `INSERT INTO client_errors
         (tenant_id, username, message, stack, route, component, level,
          fingerprint, request_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'api', 'error', ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         occurrence_count = occurrence_count + 1,
         last_seen_at = NOW(),
         request_id = VALUES(request_id),
         username = VALUES(username)`,
      [tenantId, username, message, stack || null, route || null, fingerprint, rid]
    );
  } catch (error) {
    logger.error("error-report capture failed", { rid, error: error.message });
    return null;
  }

  captureSentry(err, { rid, tenant_id: tenantId, username, route, code, status });
  return true;
}

let sentryInitAttempted = false;
let sentry = null;

/** Resolves the optional Sentry SDK; missing DSN or missing SDK both no-op. */
function resolveSentry() {
  if (sentryInitAttempted) return sentry;
  sentryInitAttempted = true;

  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return null;

  try {
    const sdk = require("@sentry/node");
    sdk.init({
      dsn,
      environment: process.env.NODE_ENV || "development",
      serverName: process.env.HOSTNAME || undefined,
      tracesSampleRate: 0,
      sendDefaultPii: false,
    });
    sentry = sdk;
    logger.info("sentry error forwarding enabled", { dsnConfigured: true });
  } catch {
    logger.warn(
      "SENTRY_DSN is set but @sentry/node is not installed; install it to forward errors. The built-in error report still works."
    );
    sentry = null;
  }

  return sentry;
}

function captureSentry(err, context) {
  const sdk = resolveSentry();
  if (!sdk || !err) return;
  try {
    sdk.captureException(err, { extra: context });
  } catch (error) {
    logger.warn("sentry capture failed", { error: error.message });
  }
}

module.exports = { captureServerError };
