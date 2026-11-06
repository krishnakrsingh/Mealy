/**
 * Audit trail.
 *
 * Records every privileged / financially significant action so an owner or auditor
 * can answer "who did what, when, from where, and what changed".
 *
 * Writing an audit row must never break the business operation it describes:
 * failures are logged, not thrown.
 */

const { query } = require("../db/pool");

const ACTIONS = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LOGIN: "login",
  LOGOUT: "logout",
  PAYMENT: "payment",
  REFUND: "refund",
  VOID: "void",
  DISCOUNT: "discount",
  APPROVAL: "approval",
  CASH_IN: "cash_in",
  CASH_OUT: "cash_out",
  PRINT: "print",
  EXPORT: "export",
  IMPORT: "import",
  ACCESS: "access",
  SECURITY: "security",
  /* A movement that was allowed to take stock below zero (MON-04). It is a
     distinct action so the owner can list every oversell without filtering
     the whole stock ledger. */
  NEGATIVE_STOCK: "negative_stock",
  /* A five-hundred happened. Recorded from the error handler so the audit
     trail joins the logs and the error report on the same request id. */
  ERROR: "error",
};

/**
 * @typedef {object} AuditEntry
 * @property {string} action one of ACTIONS
 * @property {string} entity e.g. "order", "invoice", "cash_session"
 * @property {number|string|null} entity_id
 * @property {string} [summary] short human-readable description
 * @property {object} [before]
 * @property {object} [after]
 * @property {object} [meta]
 */

/**
 * Write an audit row.
 * @param {AuditEntry} entry
 * @param {object} [ctx] request context: { tenant_id, username, role, ip, user_agent }
 * @param {object} [conn] optional transaction connection. When given, the
 *        audit row is written on the caller's transaction so a rolled-back
 *        business operation never leaves an audit row behind.
 * @returns {Promise<number|null>} audit id, or null if the write failed
 */
async function record(entry, ctx = {}, conn = null) {
  try {
    const sql = `INSERT INTO audit_logs
        (tenant_id, username, role, action, entity, entity_id, summary, before_data, after_data, meta, ip_address, user_agent, request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const params = [
        ctx.tenant_id ?? entry.tenant_id ?? null,
        ctx.username ?? null,
        ctx.role ?? null,
        entry.action,
        entry.entity,
        entry.entity_id === undefined || entry.entity_id === null ? null : String(entry.entity_id),
        entry.summary || null,
        entry.before ? JSON.stringify(entry.before) : null,
        entry.after ? JSON.stringify(entry.after) : null,
        entry.meta ? JSON.stringify(entry.meta) : null,
        ctx.ip || null,
        ctx.userAgent || null,
        ctx.request_id ?? entry.request_id ?? null,
      ];

    const rows = conn ? (await conn.query(sql, params))[0] : await query(sql, params);
    return rows?.insertId ?? null;
  } catch (error) {
    console.error("[audit] failed to record:", error.message);
    return null;
  }
}

/**
 * Read audit entries for a tenant.
 * @param {number} tenantId
 * @param {object} [filters] { action, entity, entity_id, from, to, limit, offset }
 */
async function list(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];
  if (filters.action) {
    where.push("action = ?");
    params.push(filters.action);
  }
  if (filters.entity) {
    where.push("entity = ?");
    params.push(filters.entity);
  }
  if (filters.entity_id) {
    where.push("entity_id = ?");
    params.push(String(filters.entity_id));
  }
  if (filters.username) {
    where.push("username = ?");
    params.push(filters.username);
  }
  if (filters.request_id) {
    where.push("request_id = ?");
    params.push(filters.request_id);
  }
  if (filters.from) {
    where.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("created_at <= ?");
    params.push(filters.to);
  }
  const limit = Math.min(Number(filters.limit) || 100, 500);
  const offset = Math.max(Number(filters.offset) || 0, 0);
  return query(
    `SELECT id, username, role, action, entity, entity_id, summary, before_data,
       after_data, meta, ip_address, user_agent, request_id, created_at
       FROM audit_logs
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );
}

/**
 * Convenience: build a request context from an Express request.
 * @param {import('express').Request} req
 */
function contextFromRequest(req) {
  return {
    tenant_id: req?.user?.tenant_id ?? null,
    username: req?.user?.username ?? null,
    role: req?.user?.role ?? null,
    ip: req?.ip || req?.connection?.remoteAddress || null,
    userAgent: req?.get?.("user-agent") || null,
    request_id: req?.requestId ?? null,
  };
}

module.exports = { ACTIONS, record, list, contextFromRequest };
