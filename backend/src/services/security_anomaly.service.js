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

/** The rule codes this engine can emit. */
const RULES = {
  IMPOSSIBLE_TRAVEL: "impossible_travel",
  FAILED_LOGIN_BURST: "failed_login_burst",
  CONCURRENT_OUTLET_USE: "concurrent_outlet_use",
  LARGE_REFUND_JUNIOR_ROLE: "large_refund_junior_role",
  UNUSUAL_DISCOUNT_USAGE: "unusual_discount_usage",
  NEW_DEVICE_LOGIN: "new_device_login",
};

/** The default thresholds of every rule. */
const DEFAULT_THRESHOLDS = {
  /** A speed above this (km/h) is impossible for a human. */
  maxTravelSpeedKmh: 900,
  /** Consecutive logins closer than this (km) are impossible too. */
  minTravelDistanceKm: 50,
  /** Failures for one principal inside the window that trigger an alert. */
  failedLoginThreshold: 5,
  /** The window of the failed-login rule, in minutes. */
  failedLoginWindowMinutes: 15,
  /** A refund of at least this many minor units (paise) is "big". */
  largeRefundMinor: 500000,
  /** Roles that are NOT allowed to issue a large refund. */
  juniorRoles: ["waiter", "cashier", "staff", "user", "captain"],
  /** Roles that ARE allowed to issue a large refund. */
  seniorRoles: ["manager", "admin", "owner", "superadmin"],
  /** A discount above this percentage is unusual. */
  maxDiscountPercent: 25,
  /** More than this many unusual discounts in the window is an alert. */
  unusualDiscountCount: 3,
  /** The window of the discount rule, in days. */
  unusualDiscountWindowDays: 1,
  /** Two sessions closer than this (ms) count as "at the same time". */
  concurrentOverlapMs: 5 * 60 * 1000,
};

const SEVERITY = { LOW: "low", MEDIUM: "medium", HIGH: "high", CRITICAL: "critical" };

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Great-circle distance between two coordinates, in kilometres.
 * @param {{lat:number, lon:number}} a
 * @param {{lat:number, lon:number}} b
 * @returns {number}
 */
function haversineKm(a, b) {
  if (!a || !b) return 0;
  const toRad = (d) => (Number(d) * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(Number(b.lat) - Number(a.lat));
  const dLon = toRad(Number(b.lon) - Number(a.lon));
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A point has coordinates only when both are finite numbers.
 * @param {any} point
 */
function hasCoordinates(point) {
  return (
    !!point &&
    Number.isFinite(Number(point.lat)) &&
    Number.isFinite(Number(point.lon))
  );
}

/**
 * Build an alert object.
 * @param {object} spec
 */
function makeAlert({
  ruleCode,
  severity = SEVERITY.MEDIUM,
  username = null,
  entity = null,
  entityId = null,
  summary,
  evidence = null,
}) {
  return {
    ruleCode,
    severity,
    username,
    entity,
    entityId: entityId === null || entityId === undefined ? null : String(entityId),
    summary,
    evidence,
  };
}

/* -------------------------------------------------------------------------- */
/* Rules (pure)                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Two logins of the same principal that imply an impossible travel speed.
 *
 * @param {Array<{username:string, ip:string, lat?:number, lon?:number, at:number, deviceFingerprint?:string}>} logins
 * @param {object} [options]
 * @returns {Array<object>} alerts
 */
function detectImpossibleTravel(logins = [], options = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options };
  const byUser = new Map();

  for (const login of logins || []) {
    if (!login || !login.username) continue;
    if (login.outcome && login.outcome !== "success") continue;
    if (!hasCoordinates(login)) continue;
    const list = byUser.get(login.username) || [];
    list.push(login);
    byUser.set(login.username, list);
  }

  const alerts = [];
  for (const [username, list] of byUser.entries()) {
    const ordered = [...list].sort((a, b) => Number(a.at) - Number(b.at));
    for (let i = 1; i < ordered.length; i += 1) {
      const previous = ordered[i - 1];
      const current = ordered[i];
      const elapsedMs = Number(current.at) - Number(previous.at);
      if (elapsedMs <= 0) continue;

      const distanceKm = haversineKm(previous, current);
      if (distanceKm < thresholds.minTravelDistanceKm) continue;

      const hours = elapsedMs / 3_600_000;
      const speedKmh = distanceKm / hours;
      if (speedKmh <= thresholds.maxTravelSpeedKmh) continue;

      alerts.push(
        makeAlert({
          ruleCode: RULES.IMPOSSIBLE_TRAVEL,
          severity: speedKmh > 5000 ? SEVERITY.CRITICAL : SEVERITY.HIGH,
          username,
          entity: "login",
          entityId: current.id || null,
          summary: `Impossible travel for ${username}: ${Math.round(distanceKm)} km in ${Math.round(
            elapsedMs / 60000
          )} min (${Math.round(speedKmh)} km/h)`,
          evidence: {
            distanceKm: Math.round(distanceKm),
            elapsedMs,
            speedKmh: Math.round(speedKmh),
            from: { ip: previous.ip || null, lat: previous.lat, lon: previous.lon },
            to: { ip: current.ip || null, lat: current.lat, lon: current.lon },
          },
        })
      );
    }
  }
  return alerts;
}

/**
 * A burst of failed logins for the same principal (or the same IP).
 *
 * @param {Array<{username:string, ip:string, outcome:string, at:number}>} logins
 * @param {object} [options]
 * @returns {Array<object>} alerts
 */
function detectFailedLoginBurst(logins = [], options = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options };
  const windowMs = thresholds.failedLoginWindowMinutes * 60 * 1000;
  const groups = new Map();

  for (const login of logins || []) {
    if (!login || login.outcome !== "failure") continue;
    if (!login.username && !login.ip) continue;
    const key = login.username ? `u:${login.username}` : `ip:${login.ip}`;
    const list = groups.get(key) || [];
    list.push(login);
    groups.set(key, list);
  }

  const alerts = [];
  for (const [key, list] of groups.entries()) {
    const ordered = [...list].sort((a, b) => Number(a.at) - Number(b.at));
    let windowStart = 0;
    let count = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      const at = Number(ordered[i].at);
      if (i === 0 || at - Number(ordered[windowStart].at) > windowMs) {
        windowStart = i;
        count = 0;
      }
      count += 1;
      if (count >= thresholds.failedLoginThreshold) {
        const last = ordered[i];
        alerts.push(
          makeAlert({
            ruleCode: RULES.FAILED_LOGIN_BURST,
            severity: count >= thresholds.failedLoginThreshold * 2 ? SEVERITY.HIGH : SEVERITY.MEDIUM,
            username: last.username || null,
            entity: "login",
            entityId: last.id || null,
            summary: `${count} failed logins within ${thresholds.failedLoginWindowMinutes} minutes${
              last.username ? ` for ${last.username}` : ` from ${last.ip}`
            }`,
            evidence: {
              count,
              windowMinutes: thresholds.failedLoginWindowMinutes,
              ip: last.ip || null,
              firstAt: ordered[windowStart].at,
              lastAt: last.at,
            },
          })
        );
        // One alert per burst: skip to the end of the current window.
        break;
      }
    }
    void key;
  }
  return alerts;
}

/**
 * The same user active in two different outlets at the same time.
 *
 * @param {Array<{username:string, outletId:number|string, startedAt:number, endedAt?:number}>} sessions
 * @param {object} [options]
 * @returns {Array<object>} alerts
 */
function detectConcurrentOutletUse(sessions = [], options = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options };
  const byUser = new Map();

  for (const session of sessions || []) {
    if (!session || !session.username) continue;
    if (session.outletId === null || session.outletId === undefined) continue;
    const list = byUser.get(session.username) || [];
    list.push(session);
    byUser.set(session.username, list);
  }

  const alerts = [];
  for (const [username, list] of byUser.entries()) {
    const ordered = [...list].sort((a, b) => Number(a.startedAt) - Number(b.startedAt));
    for (let i = 0; i < ordered.length; i += 1) {
      for (let j = i + 1; j < ordered.length; j += 1) {
        const a = ordered[i];
        const b = ordered[j];
        if (String(a.outletId) === String(b.outletId)) continue;
        const aEnd = Number(a.endedAt || a.startedAt);
        const bStart = Number(b.startedAt);
        const overlapMs = aEnd - bStart;
        if (overlapMs < thresholds.concurrentOverlapMs) continue;
        alerts.push(
          makeAlert({
            ruleCode: RULES.CONCURRENT_OUTLET_USE,
            severity: SEVERITY.MEDIUM,
            username,
            entity: "outlet",
            entityId: b.outletId,
            summary: `${username} was active in outlets ${a.outletId} and ${b.outletId} at the same time`,
            evidence: {
              firstOutletId: a.outletId,
              secondOutletId: b.outletId,
              overlapMs,
              firstStartedAt: a.startedAt,
              secondStartedAt: b.startedAt,
            },
          })
        );
      }
    }
  }
  return alerts;
}

/**
 * A large refund issued by a role that is not allowed to issue one.
 *
 * @param {Array<{id?:number, username:string, role:string, amountMinor:number, at:number}>} refunds
 * @param {object} [options]
 * @returns {Array<object>} alerts
 */
function detectLargeRefundByJuniorRole(refunds = [], options = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options };
  const alerts = [];

  for (const refund of refunds || []) {
    if (!refund) continue;
    const amount = Number(refund.amountMinor || 0);
    if (amount < thresholds.largeRefundMinor) continue;
    const role = String(refund.role || "").toLowerCase();
    if (thresholds.seniorRoles.includes(role)) continue;
    if (!thresholds.juniorRoles.includes(role)) continue;
    alerts.push(
      makeAlert({
        ruleCode: RULES.LARGE_REFUND_JUNIOR_ROLE,
        severity: amount >= thresholds.largeRefundMinor * 5 ? SEVERITY.HIGH : SEVERITY.MEDIUM,
        username: refund.username || null,
        entity: "refund",
        entityId: refund.id || null,
        summary: `Refund of ${amount} minor units issued by ${refund.username} (role ${refund.role})`,
        evidence: { amountMinor: amount, role: refund.role, at: refund.at },
      })
    );
  }
  return alerts;
}

/**
 * Discounts that are unusual for the role, or too many of them.
 *
 * @param {Array<{id?:number, username:string, role:string, percent?:number, value?:number, at:number}>} discounts
 * @param {object} [options]
 * @returns {Array<object>} alerts
 */
function detectUnusualDiscountUsage(discounts = [], options = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options };
  const windowMs = thresholds.unusualDiscountWindowDays * 24 * 60 * 60 * 1000;
  const offending = [];

  for (const discount of discounts || []) {
    if (!discount) continue;
    const role = String(discount.role || "").toLowerCase();
    if (thresholds.seniorRoles.includes(role)) continue;
    const percent = Number(discount.percent || 0);
    if (percent <= thresholds.maxDiscountPercent) continue;
    offending.push(discount);
  }

  const alerts = [];
  const byUser = new Map();
  for (const discount of offending) {
    const list = byUser.get(discount.username) || [];
    list.push(discount);
    byUser.set(discount.username, list);
  }

  for (const [username, list] of byUser.entries()) {
    const ordered = [...list].sort((a, b) => Number(a.at) - Number(b.at));
    let windowStart = 0;
    let count = 0;
    for (let i = 0; i < ordered.length; i += 1) {
      const at = Number(ordered[i].at);
      if (i === 0 || at - Number(ordered[windowStart].at) > windowMs) {
        windowStart = i;
        count = 0;
      }
      count += 1;
      if (count >= thresholds.unusualDiscountCount) {
        const peak = ordered.reduce((max, d) =>
          Number(d.percent || 0) > Number(max.percent || 0) ? d : max
        , ordered[windowStart]);
        alerts.push(
          makeAlert({
            ruleCode: RULES.UNUSUAL_DISCOUNT_USAGE,
            severity: SEVERITY.MEDIUM,
            username,
            entity: "discount",
            entityId: peak.id || null,
            summary: `${count} discounts above ${thresholds.maxDiscountPercent}% by ${username} within ${
              thresholds.unusualDiscountWindowDays
            } day(s)`,
            evidence: {
              count,
              windowDays: thresholds.unusualDiscountWindowDays,
              maxPercent: Number(peak.percent || 0),
            },
          })
        );
        break;
      }
    }
  }
  return alerts;
}

/**
 * A login from a device fingerprint that was never seen for that principal.
 *
 * @param {Array<{username:string, deviceFingerprint:string, at:number, ip?:string}>} logins
 * @param {Set<string>|Array<string>|Map<string, Set<string>>} knownDevices
 * @param {object} [options]
 * @returns {Array<object>} alerts
 */
function detectNewDeviceLogin(logins = [], knownDevices = [], options = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...options };

  /** Normalise the many shapes of "known devices" into Map<username, Set<fingerprint>>. */
  const known = new Map();
  /** The fingerprints that are known for EVERY principal (a bare Set). */
  let globalFingerprints = new Set();

  const add = (username, fingerprint) => {
    if (!username || !fingerprint) return;
    const set = known.get(username) || new Set();
    set.add(String(fingerprint));
    known.set(username, set);
  };

  if (knownDevices instanceof Map) {
    for (const [username, value] of knownDevices.entries()) {
      if (value instanceof Set) {
        for (const fingerprint of value) add(username, fingerprint);
      } else if (Array.isArray(value)) {
        for (const fingerprint of value) add(username, fingerprint);
      }
    }
  } else if (Array.isArray(knownDevices)) {
    for (const entry of knownDevices) {
      if (!entry) continue;
      if (entry.username && entry.deviceFingerprint) {
        add(entry.username, entry.deviceFingerprint);
      }
    }
  } else if (knownDevices instanceof Set) {
    // A bare set of fingerprints is the set known for every principal.
    globalFingerprints = new Set([...knownDevices].map((value) => String(value)));
  }

  const alerts = [];
  const seen = new Set();
  for (const login of logins || []) {
    if (!login || !login.username || !login.deviceFingerprint) continue;
    if (login.outcome && login.outcome !== "success") continue;
    const fingerprint = String(login.deviceFingerprint);
    const set = known.get(login.username) || new Set();
    if (set.has(fingerprint) || globalFingerprints.has(fingerprint)) continue;
    const dedupeKey = `${login.username}:${fingerprint}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    alerts.push(
      makeAlert({
        ruleCode: RULES.NEW_DEVICE_LOGIN,
        severity: SEVERITY.LOW,
        username: login.username,
        entity: "login",
        entityId: login.id || null,
        summary: `New device ${fingerprint} used by ${login.username}`,
        evidence: { deviceFingerprint: fingerprint, ip: login.ip || null, at: login.at },
      })
    );
  }
  return alerts;
}

/**
 * Run every rule over a normalised event bundle.
 *
 * @param {object} events { logins, refunds, discounts, sessions }
 * @param {object} [options] threshold overrides
 * @returns {Array<object>} alerts
 */
function evaluateRules(events = {}, options = {}) {
  const {
    logins = [],
    refunds = [],
    discounts = [],
    sessions = [],
    knownDevices = [],
  } = events || {};

  return [
    ...detectImpossibleTravel(logins, options),
    ...detectFailedLoginBurst(logins, options),
    ...detectNewDeviceLogin(logins, knownDevices, options),
    ...detectConcurrentOutletUse(sessions, options),
    ...detectLargeRefundByJuniorRole(refunds, options),
    ...detectUnusualDiscountUsage(discounts, options),
  ];
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Record a login event (used by the auth flow and by the rules scanner).
 * @param {object} entry
 */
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
