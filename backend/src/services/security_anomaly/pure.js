/**
 * Pure security-anomaly rules (no DB access).
 * Extracted from ../security_anomaly.service.js (facade): the detection rules
 * are pure by design and stay unit-testable against fixtures without MySQL.
 * The facade keeps every DB query; the export surface stays identical.
 */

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
};
