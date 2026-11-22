/**
 * Security anomaly detection.
 *
 * The rules are PURE: they take a normalised list of events and return a list
 * of alerts. No database, no clock, no randomness — every input is explicit, so
 * the rules can be unit tested against fixtures (see test/platform/anomaly.test.js).
 *
 * The persistence layer (`scanTenant`, `recordAlerts`) is separate and only
 * feeds the rules with rows read from the database.
 *
 * Rules:
 *   - impossible_travel        two logins that imply a speed no human can travel
 *   - failed_login_burst       N failed logins for the same principal in a window
 *   - concurrent_outlet_use    one user active in two different outlets at once
 *   - large_refund_junior_role a big refund issued by a role below the threshold
 *   - unusual_discount_usage   a discount beyond the role limit, or too many of them
 *   - new_device_login         a login from a device that was never seen before
 */

const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const audit = require("./audit.service");
const {
  RULES,
  DEFAULT_THRESHOLDS,
  SEVERITY,
  haversineKm,
  detectImpossibleTravel,
  detectFailedLoginBurst,
  detectConcurrentOutletUse,
  detectLargeRefundByJuniorRole,
  detectUnusualDiscountUsage,
  detectNewDeviceLogin,
  evaluateRules,
} = require("./security_anomaly/pure");

/* Anomaly rules moved to ./security_anomaly/pure.js (facade split). */

async function recordLoginEvent(entry = {}) {
  try {
    await query(
      `INSERT INTO security_login_events
        (tenant_id, username, ip_address, user_agent, device_fingerprint, outcome, geo_country, geo_city)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.tenantId ?? null,
        entry.username ?? null,
        entry.ip ?? null,
        entry.userAgent ?? null,
        entry.deviceFingerprint ?? null,
        entry.outcome || "success",
        entry.geoCountry ?? null,
        entry.geoCity ?? null,
      ]
    );
    // security_login_events drives anomaly rules but is not read by the audit
    // UI. Mirror failed outcomes into the main audit trail as well.
    if (entry.outcome === "failure") {
      await audit.record(
        {
          action: audit.ACTIONS.SECURITY,
          entity: "user",
          entity_id: entry.username ?? null,
          summary: "Failed sign-in",
        },
        {
          tenant_id: entry.tenantId ?? null,
          username: entry.username ?? null,
          ip: entry.ip ?? null,
          userAgent: entry.userAgent ?? null,
        }
      );
    }
  } catch (error) {
    console.error("[security-anomaly] could not record login event:", error.message);
  }
}

/**
 * Persist a list of alerts, skipping the ones that already exist for the same
 * rule / principal within the last hour (so a rescan does not spam).
 *
 * @param {number|null} tenantId
 * @param {Array<object>} alerts
 * @returns {Promise<number>} the number of alerts written
 */
async function recordAlerts(tenantId, alerts = []) {
  if (!alerts.length) return 0;
  let written = 0;

  for (const alert of alerts) {
    try {
      const existing = await queryOne(
        `SELECT id FROM security_alerts
          WHERE rule_code = ?
            AND COALESCE(username, '') = COALESCE(?, '')
            AND tenant_id <=> ?
            AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)
          LIMIT 1`,
        [alert.ruleCode, alert.username, tenantId ?? null]
      );
      if (existing) continue;

      await query(
        `INSERT INTO security_alerts
          (tenant_id, rule_code, severity, username, entity, entity_id, summary, evidence)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tenantId ?? null,
          alert.ruleCode,
          alert.severity || SEVERITY.MEDIUM,
          alert.username ?? null,
          alert.entity ?? null,
          alert.entityId ?? null,
          alert.summary,
          alert.evidence ? JSON.stringify(alert.evidence) : null,
        ]
      );
      written += 1;
    } catch (error) {
      console.error("[security-anomaly] could not record alert:", error.message);
    }
  }
  return written;
}

/**
 * Read the events of a tenant and run the rules over them.
 *
 * @param {number|null} tenantId
 * @param {object} [options]
 * @returns {Promise<{alerts:Array<object>, scanned:number}>}
 */
async function scanTenant(tenantId, options = {}) {
  const sinceDays = Number(options.sinceDays || 1);
  const where = tenantId ? "AND tenant_id = ?" : "";
  const params = tenantId ? [sinceDays, tenantId] : [sinceDays];

  const logins = await query(
    `SELECT id, tenant_id, username, ip_address, user_agent, device_fingerprint, outcome, created_at
       FROM security_login_events
      WHERE created_at >= DATE_SUB(NOW(), INTERVAL ? DAY) ${where}
      ORDER BY created_at ASC`,
    params
  ).catch(() => []);

  const knownDevices = await query(
    `SELECT username, device_fingerprint
       FROM security_login_events
      WHERE device_fingerprint IS NOT NULL
        ${tenantId ? "AND tenant_id = ?" : ""}`,
    tenantId ? [tenantId] : []
  ).catch(() => []);

  const refunds = tenantId
    ? await query(
        `SELECT r.id, r.requested_by AS username, r.amount, r.created_at, u.role
           FROM payment_refunds r
           LEFT JOIN users u ON u.username = r.requested_by
          WHERE r.tenant_id = ?
            AND r.status IN ('approved','completed','processing')
            AND r.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [tenantId, sinceDays]
      ).catch(() => [])
    : [];

  const discounts = tenantId
    ? await query(
        `SELECT d.id, d.created_by AS username, d.value, d.type, d.created_at, u.role
           FROM order_discounts d
           LEFT JOIN users u ON u.username = d.created_by
          WHERE d.tenant_id = ?
            AND d.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [tenantId, sinceDays]
      ).catch(() => [])
    : [];

  // "One user in two outlets at once" is derived from the orders the user
  // created: two orders in different outlets within the overlap window.
  const sessions = tenantId
    ? await query(
        `SELECT o.created_by AS username, o.outlet_id AS outletId, o.created_at AS startedAt
           FROM orders o
          WHERE o.tenant_id = ?
            AND o.outlet_id IS NOT NULL
            AND o.created_by IS NOT NULL
            AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)`,
        [tenantId, sinceDays]
      ).catch(() => [])
    : [];

  const normalisedLogins = logins.map((row) => ({
    id: row.id,
    username: row.username,
    ip: row.ip_address,
    userAgent: row.user_agent,
    deviceFingerprint: row.device_fingerprint,
    outcome: row.outcome,
    at: new Date(row.created_at).getTime(),
  }));

  const normalisedRefunds = refunds.map((row) => ({
    id: row.id,
    username: row.username,
    role: row.role,
    amountMinor: Math.round(Number(row.amount || 0) * 100),
    at: new Date(row.created_at).getTime(),
  }));

  const normalisedDiscounts = discounts.map((row) => ({
    id: row.id,
    username: row.username,
    role: row.role,
    percent: row.type === "percentage" ? Number(row.value || 0) : 0,
    value: Number(row.value || 0),
    at: new Date(row.created_at).getTime(),
  }));

  const normalisedSessions = sessions.map((row) => ({
    username: row.username,
    outletId: row.outletId,
    startedAt: new Date(row.startedAt).getTime(),
  }));

  const alerts = evaluateRules(
    { logins: normalisedLogins, refunds: normalisedRefunds, discounts: normalisedDiscounts, sessions: normalisedSessions, knownDevices },
    options.thresholds
  );

  return { alerts, scanned: normalisedLogins.length };
}

/**
 * List the alerts of a tenant (or platform wide).
 * @param {number|null} tenantId
 * @param {object} [filters]
 */
async function listAlerts(tenantId, filters = {}) {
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
  if (filters.ruleCode) {
    where.push("rule_code = ?");
    params.push(filters.ruleCode);
  }
  if (filters.severity) {
    where.push("severity = ?");
    params.push(filters.severity);
  }

  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Number(filters.limit) || 50, 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  const rows = await query(
    `SELECT id, tenant_id, rule_code, severity, username, entity, entity_id, summary,
            evidence, status, resolved_by, resolved_at, created_at
       FROM security_alerts
       ${clause}
      ORDER BY id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );

  const total = await queryOne(
    `SELECT COUNT(*) AS total FROM security_alerts ${clause}`,
    params
  );

  return { rows, total: total ? Number(total.total || 0) : 0, limit, offset };
}

/**
 * Update the status of an alert.
 * @param {number} alertId
 * @param {string} status
 * @param {string} username
 */
async function setAlertStatus(alertId, status, username) {
  const allowed = ["open", "acknowledged", "resolved", "dismissed"];
  if (!allowed.includes(status)) {
    throw AppError.badRequest("INVALID_ALERT_STATUS", "Unknown alert status");
  }
  const resolved = status === "resolved" || status === "dismissed";
  const result = await query(
    `UPDATE security_alerts
        SET status = ?, resolved_by = ?, resolved_at = ${resolved ? "NOW()" : "NULL"}
      WHERE id = ?`,
    [status, resolved ? username || null : null, alertId]
  );
  return result;
}

/**
 * Run the scanner for every tenant and persist the alerts.
 * @param {object} [options]
 */
async function scanAllTenants(options = {}) {
  const tenants = await query("SELECT id FROM tenants WHERE is_active = 1");
  let total = 0;
  for (const tenant of tenants) {
    const { alerts } = await scanTenant(tenant.id, options);
    total += await recordAlerts(tenant.id, alerts);
  }
  return { tenants: tenants.length, alerts: total };
}

module.exports = {
  RULES,
  DEFAULT_THRESHOLDS,
  SEVERITY,
  haversineKm,
  detectImpossibleTravel,
  detectFailedLoginBurst,
  detectConcurrentOutletUse,
  detectLargeRefundByJuniorRole,
  detectUnusualDiscountUsage,
  detectNewDeviceLogin,
  evaluateRules,
  recordLoginEvent,
  recordAlerts,
  scanTenant,
  scanAllTenants,
  listAlerts,
  setAlertStatus,
  withTransaction,
};
