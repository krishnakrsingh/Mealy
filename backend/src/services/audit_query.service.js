/**
 * Audit trail queries.
 *
 * `audit.service.js` writes the rows; this module reads them back with the
 * filtering, searching and pagination the audit screen needs.
 *
 * Every query is tenant scoped — there is no global audit view.
 */

let poolModule = null;
function db() {
  if (!poolModule) poolModule = require("../db/pool");
  return poolModule;
}

/** Maximum page size. */
const MAX_PER_PAGE = 200;

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the pagination input.
 * @param {{page?: *, perPage?: *}} filters
 * @returns {{page: number, perPage: number, offset: number}}
 */
function normalizePagination(filters = {}) {
  const page = Math.max(Number(filters.page) || 1, 1);
  const perPage = Math.min(Math.max(Number(filters.perPage) || 25, 1), MAX_PER_PAGE);
  return { page, perPage, offset: (page - 1) * perPage };
}

/**
 * Build the WHERE clause of an audit query.
 * @param {number} tenantId
 * @param {object} filters
 * @returns {{sql: string, params: Array}}
 */
function buildAuditFilters(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.action) {
    where.push("action = ?");
    params.push(String(filters.action));
  }
  if (filters.entity) {
    where.push("entity = ?");
    params.push(String(filters.entity));
  }
  if (filters.entityId) {
    where.push("entity_id = ?");
    params.push(String(filters.entityId));
  }
  if (filters.username) {
    where.push("username = ?");
    params.push(String(filters.username));
  }
  if (filters.role) {
    where.push("role = ?");
    params.push(String(filters.role));
  }
  if (filters.from) {
    where.push("created_at >= ?");
    params.push(filters.from);
  }
  if (filters.to) {
    where.push("created_at <= ?");
    params.push(filters.to);
  }
  if (filters.search) {
    where.push("(summary LIKE ? OR entity_id LIKE ?)");
    const like = `%${String(filters.search)}%`;
    params.push(like, like);
  }

  return { sql: where.join(" AND "), params };
}

/** Columns the audit trail may be sorted by. */
const SORTABLE_COLUMNS = ["created_at", "action", "entity", "username", "role", "id"];

/**
 * Build the ORDER BY clause of an audit query. Only whitelisted columns and
 * directions are accepted — the values never reach the SQL unfiltered.
 *
 * @param {string} [sort]
 * @param {string} [order]
 * @returns {string}
 */
function buildAuditOrder(sort, order) {
  const column = SORTABLE_COLUMNS.includes(String(sort || "")) ? String(sort) : "id";
  const direction = String(order || "").toLowerCase() === "asc" ? "ASC" : "DESC";
  return `${column} ${direction}`;
}

/**
 * Parse a JSON column that the driver may return as a string.
 * @param {*} value
 */
function parseJsonColumn(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (e) {
    return null;
  }
}

/**
 * Shape an audit row for the API.
 * @param {object} row
 */
function shapeAuditRow(row) {
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    action: row.action,
    entity: row.entity,
    entity_id: row.entity_id,
    summary: row.summary,
    before: parseJsonColumn(row.before_data),
    after: parseJsonColumn(row.after_data),
    meta: parseJsonColumn(row.meta),
    ip_address: row.ip_address,
    user_agent: row.user_agent,
    created_at: row.created_at,
  };
}

/* -------------------------------------------------------------------------- */
/* Queries                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Read the audit trail of a tenant.
 *
 * @param {number} tenantId
 * @param {{action?: string, entity?: string, entityId?: string, username?: string, role?: string, from?: string, to?: string, search?: string, page?: number, perPage?: number}} [filters]
 * @returns {Promise<{rows: object[], pagination: object}>}
 */
async function queryAuditLogs(tenantId, filters = {}) {
  const { query, queryOne } = db();
  const { sql: whereSql, params } = buildAuditFilters(tenantId, filters);
  const { page, perPage, offset } = normalizePagination(filters);

  const rows = await query(
    `SELECT id, username, role, action, entity, entity_id, summary, before_data, after_data,
            meta, ip_address, user_agent, created_at
       FROM audit_logs
      WHERE ${whereSql}
      ORDER BY ${buildAuditOrder(filters.sort, filters.order)}
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const countRow = await queryOne(
    `SELECT COUNT(*) AS total FROM audit_logs WHERE ${whereSql}`,
    params
  );

  const total = Number(countRow?.total || 0);

  return {
    rows: rows.map(shapeAuditRow),
    pagination: {
      page,
      perPage,
      total,
      totalPages: Math.ceil(total / perPage),
    },
  };
}

/**
 * Fetch a single audit row of a tenant.
 * @param {number} tenantId
 * @param {number|string} id
 */
async function getAuditLog(tenantId, id) {
  const { queryOne } = db();
  const row = await queryOne(
    `SELECT id, username, role, action, entity, entity_id, summary, before_data, after_data,
            meta, ip_address, user_agent, created_at
       FROM audit_logs
      WHERE tenant_id = ? AND id = ?
      LIMIT 1`,
    [tenantId, id]
  );
  return row ? shapeAuditRow(row) : null;
}

/**
 * The distinct actions recorded for a tenant — used to fill the filter
 * dropdown of the audit screen.
 * @param {number} tenantId
 */
async function distinctAuditActions(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT action, COUNT(*) AS total
       FROM audit_logs
      WHERE tenant_id = ?
      GROUP BY action
      ORDER BY action ASC`,
    [tenantId]
  );
  return rows.map((r) => ({ action: r.action, total: Number(r.total) }));
}

/**
 * The distinct entities recorded for a tenant.
 * @param {number} tenantId
 */
async function distinctAuditEntities(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT entity, COUNT(*) AS total
       FROM audit_logs
      WHERE tenant_id = ?
      GROUP BY entity
      ORDER BY entity ASC`,
    [tenantId]
  );
  return rows.map((r) => ({ entity: r.entity, total: Number(r.total) }));
}

/**
 * The distinct usernames that produced audit rows for a tenant.
 * @param {number} tenantId
 */
async function distinctAuditUsernames(tenantId) {
  const { query } = db();
  const rows = await query(
    `SELECT DISTINCT username
       FROM audit_logs
      WHERE tenant_id = ? AND username IS NOT NULL
      ORDER BY username ASC`,
    [tenantId]
  );
  return rows.map((r) => r.username);
}

module.exports = {
  MAX_PER_PAGE,
  SORTABLE_COLUMNS,
  queryAuditLogs,
  getAuditLog,
  distinctAuditActions,
  distinctAuditEntities,
  distinctAuditUsernames,
  // pure helpers
  normalizePagination,
  buildAuditFilters,
  buildAuditOrder,
  parseJsonColumn,
  shapeAuditRow,
};
