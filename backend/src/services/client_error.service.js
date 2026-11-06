/**
 * Client error telemetry + in-app bug reporting.
 *
 * The front-end error boundary posts every unhandled error here (message,
 * stack, route, the user and the tenant). Identical errors are collapsed into
 * one row through a fingerprint, so a render loop cannot flood the table.
 *
 * The bug report form lets the user describe the issue and attach a
 * screenshot. When the AI provider is configured the description is rewritten
 * into a clear, reproducible report; otherwise the raw text is stored.
 */

const crypto = require("crypto");
const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const events = require("./events.service");

/** The levels a client error can have. */
const LEVELS = ["error", "warning"];

/** The status of a bug report. */
const BUG_STATUSES = ["new", "triaged", "in_progress", "resolved", "closed"];

/**
 * A stable fingerprint of an error.
 *
 * Only the message and the first line of the stack are used, so the same
 * error in the same place always produces the same fingerprint. The tenant is
 * part of the hash as well: `client_errors.fingerprint` is a globally unique
 * key, and without the tenant two restaurants that hit the same frontend bug
 * would share one row — one tenant's occurrence count (and first reporter)
 * would then absorb the other's.
 *
 * @param {object} error { tenantId, message, stack }
 * @returns {string} 64 hex characters
 */
function fingerprint(error = {}) {
  const tenant = error.tenantId === undefined || error.tenantId === null ? "" : String(error.tenantId);
  const message = String(error.message || "").slice(0, 500);
  const stack = String(error.stack || "")
    .split("\n")
    .slice(0, 2)
    .join("|")
    .slice(0, 300);
  return crypto
    .createHash("sha256")
    .update(`${tenant}::${message}::${stack}`)
    .digest("hex");
}

/**
 * Record a client error.
 *
 * @param {object} entry { tenantId, username, message, stack, route, component, level, userAgent }
 * @returns {Promise<object>} the stored error
 */
async function recordError(entry = {}) {
  const {
    tenantId = null,
    username = null,
    message,
    stack = null,
    route = null,
    component = null,
    level = "error",
    userAgent = null,
  } = entry;

  if (!message || !String(message).trim()) {
    throw AppError.badRequest("MISSING_MESSAGE", "An error message is required");
  }
  if (!LEVELS.includes(level)) {
    throw AppError.badRequest("INVALID_LEVEL", `The level must be one of ${LEVELS.join(", ")}`);
  }

  const hash = fingerprint({ tenantId, message, stack });

  const existing = await queryOne(
    "SELECT id, occurrence_count FROM client_errors WHERE fingerprint = ? LIMIT 1",
    [hash]
  );

  if (existing) {
    await query(
      `UPDATE client_errors
          SET occurrence_count = occurrence_count + 1, last_seen_at = NOW(), tenant_id = COALESCE(?, tenant_id)
        WHERE id = ?`,
      [tenantId, existing.id]
    );
    return { id: existing.id, fingerprint: hash, occurrenceCount: Number(existing.occurrence_count || 0) + 1, duplicate: true };
  }

  const result = await query(
    `INSERT INTO client_errors
      (tenant_id, username, message, stack, route, component, level, user_agent, fingerprint)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      username,
      String(message).slice(0, 1000),
      stack ? String(stack).slice(0, 8000) : null,
      route,
      component,
      level,
      userAgent,
      hash,
    ]
  );

  events.emit("platform.client_error", { tenantId, errorId: result.insertId, message });
  return { id: result.insertId, fingerprint: hash, occurrenceCount: 1, duplicate: false };
}

/**
 * The client errors (of a tenant, or platform wide).
 * @param {number|null} tenantId
 * @param {object} [filters]
 */
async function listErrors(tenantId, filters = {}) {
  const where = [];
  const params = [];
  if (tenantId) {
    where.push("tenant_id = ?");
    params.push(tenantId);
  }
  if (filters.level) {
    where.push("level = ?");
    params.push(filters.level);
  }
  if (filters.route) {
    where.push("route = ?");
    params.push(filters.route);
  }
  if (filters.username) {
    where.push("username = ?");
    params.push(filters.username);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, username, message, route, component, level, user_agent, fingerprint,
            occurrence_count, first_seen_at, last_seen_at, created_at
       FROM client_errors ${clause}
      ORDER BY occurrence_count DESC, id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  const total = await queryOne(`SELECT COUNT(*) AS total FROM client_errors ${clause}`, params);

  return { rows, total: total ? Number(total.total || 0) : 0, limit, offset };
}

/**
 * The distinct routes that produced errors.
 * @param {number|null} tenantId
 */
async function listErrorRoutes(tenantId) {
  return query(
    `SELECT route, COUNT(*) AS errors, SUM(occurrence_count) AS occurrences
       FROM client_errors
      WHERE route IS NOT NULL ${tenantId ? "AND tenant_id = ?" : ""}
      GROUP BY route
      ORDER BY errors DESC`,
    tenantId ? [tenantId] : []
  );
}

/**
 * Rewrite a bug description with the AI provider.
 *
 * Returns `null` when the AI provider is not configured or fails, so the
 * caller can store the raw text.
 *
 * @param {string} description
 * @param {object} [options] { tenantId, username }
 * @returns {Promise<string|null>}
 */
async function rewriteWithAI(description, options = {}) {
  const text = String(description || "").trim();
  if (!text) return null;

  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const ai = require("./ai_provider.service");
    if (!ai || typeof ai.chat !== "function") return null;
    if (typeof ai.isConfigured === "function" && !(await ai.isConfigured(options.tenantId))) {
      return null;
    }

    const response = await ai.chat({
      tenantId: options.tenantId,
      username: options.username,
      temperature: 0.2,
      maxTokens: 400,
      messages: [
        {
          role: "system",
          content:
            "You turn a user's bug description into a clear, reproducible support report. " +
            "Answer with the report only, no preamble. Include: what happened, what was expected, " +
            "and the steps to reproduce.",
        },
        { role: "user", content: text },
      ],
    });

    const content = response && typeof response.content === "string" ? response.content.trim() : "";
    return content || null;
  } catch (error) {
    console.warn("[client-error] AI rewrite unavailable:", error.message);
    return null;
  }
}

/**
 * Create a bug report.
 *
 * @param {object} params { tenantId, username, title, description, screenshotPath, route, useAI }
 * @returns {Promise<object>}
 */
async function createBugReport(params = {}) {
  const {
    tenantId = null,
    username = null,
    title,
    description,
    screenshotPath = null,
    route = null,
    useAI = false,
  } = params;

  if (!title || !String(title).trim()) {
    throw AppError.badRequest("MISSING_TITLE", "A title is required");
  }
  if (!description || !String(description).trim()) {
    throw AppError.badRequest("MISSING_DESCRIPTION", "A description is required");
  }

  let aiDescription = null;
  if (useAI) {
    aiDescription = await rewriteWithAI(description, { tenantId, username });
  }

  const result = await query(
    `INSERT INTO bug_reports (tenant_id, username, title, description, ai_description, screenshot_path, route)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      username,
      String(title).trim().slice(0, 255),
      String(description).trim(),
      aiDescription,
      screenshotPath,
      route,
    ]
  );

  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "bug_report",
      entity_id: result.insertId,
      summary: `Bug report filed: ${title}`,
    },
    { tenant_id: tenantId, username }
  );

  events.emit("platform.bug_report_created", { tenantId, bugReportId: result.insertId });

  return getBugReport(result.insertId);
}

/**
 * One bug report.
 * @param {number} id
 */
async function getBugReport(id) {
  const row = await queryOne(
    `SELECT id, tenant_id, username, title, description, ai_description, screenshot_path, route, status, created_at, updated_at
       FROM bug_reports WHERE id = ? LIMIT 1`,
    [id]
  );
  if (!row) throw AppError.notFound("BUG_REPORT_NOT_FOUND", "The bug report was not found");
  return row;
}

/**
 * The bug reports (of a tenant, or platform wide).
 * @param {number|null} tenantId
 * @param {object} [filters]
 */
async function listBugReports(tenantId, filters = {}) {
  const where = [];
  const params = [];
  if (tenantId) {
    where.push("tenant_id = ?");
    params.push(tenantId);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(filters.status);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, username, title, description, ai_description, route, status, created_at, updated_at
       FROM bug_reports ${clause}
      ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  const total = await queryOne(`SELECT COUNT(*) AS total FROM bug_reports ${clause}`, params);

  return { rows, total: total ? Number(total.total || 0) : 0, limit, offset };
}

/**
 * Update the status of a bug report.
 * @param {object} params { id, status, actor }
 */
async function setBugReportStatus(params = {}) {
  const { id, status, actor = null } = params;
  if (!BUG_STATUSES.includes(status)) {
    throw AppError.badRequest("INVALID_STATUS", `The status must be one of ${BUG_STATUSES.join(", ")}`);
  }
  const report = await queryOne("SELECT id, tenant_id FROM bug_reports WHERE id = ? LIMIT 1", [id]);
  if (!report) throw AppError.notFound("BUG_REPORT_NOT_FOUND", "The bug report was not found");

  await query("UPDATE bug_reports SET status = ? WHERE id = ? AND tenant_id <=> ?", [
    status,
    id,
    report.tenant_id ?? null,
  ]);

  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "bug_report",
      entity_id: id,
      summary: `Bug report status set to ${status}`,
    },
    { tenant_id: report.tenant_id, username: actor }
  );

  return getBugReport(id);
}

module.exports = {
  LEVELS,
  BUG_STATUSES,
  fingerprint,
  recordError,
  listErrors,
  listErrorRoutes,
  rewriteWithAI,
  createBugReport,
  getBugReport,
  listBugReports,
  setBugReportStatus,
};
