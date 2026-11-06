/**
 * The security anomaly rules are PURE: they take events and return alerts.
 * No database, no clock, no randomness.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const anomaly = require("../../src/services/security_anomaly.service");

const { RULES } = anomaly;

test("the haversine distance between two points is correct", () => {
  // Delhi to Mumbai is roughly 1150 km.
  const delhi = { lat: 28.6139, lon: 77.209 };
  const mumbai = { lat: 19.076, lon: 72.8777 };
  const km = anomaly.haversineKm(delhi, mumbai);
  assert.ok(km > 1100 && km < 1250, `unexpected distance: ${km}`);

  assert.equal(anomaly.haversineKm(delhi, delhi), 0);
  assert.equal(anomaly.haversineKm(null, delhi), 0);
});

test("impossible travel is detected between two distant logins", () => {
  const alerts = anomaly.detectImpossibleTravel([
    {
      id: 1,
      username: "manager@example.com",
      ip: "1.1.1.1",
      lat: 28.6139,
      lon: 77.209,
      at: Date.parse("2026-10-22T08:00:00Z"),
      outcome: "success",
    },
    {
      id: 2,
      username: "manager@example.com",
      ip: "2.2.2.2",
      lat: 19.076,
      lon: 72.8777,
      at: Date.parse("2026-10-22T09:00:00Z"),
      outcome: "success",
    },
  ]);

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ruleCode, RULES.IMPOSSIBLE_TRAVEL);
  assert.equal(alerts[0].username, "manager@example.com");
  assert.equal(alerts[0].severity, "high");
  assert.ok(alerts[0].evidence.speedKmh > 900);
});

test("a plausible journey is not an alert", () => {
  const alerts = anomaly.detectImpossibleTravel([
    {
      username: "manager@example.com",
      lat: 28.6139,
      lon: 77.209,
      at: Date.parse("2026-10-22T08:00:00Z"),
    },
    {
      username: "manager@example.com",
      lat: 28.62,
      lon: 77.21,
      at: Date.parse("2026-10-22T09:00:00Z"),
    },
  ]);
  assert.equal(alerts.length, 0);
});

test("a burst of failed logins is detected", () => {
  const logins = [];
  const start = Date.parse("2026-10-22T08:00:00Z");
  for (let i = 0; i < 6; i += 1) {
    logins.push({
      username: "attacker@example.com",
      ip: "9.9.9.9",
      outcome: "failure",
      at: start + i * 60 * 1000,
    });
  }

  const alerts = anomaly.detectFailedLoginBurst(logins);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ruleCode, RULES.FAILED_LOGIN_BURST);
  // The alert fires as soon as the threshold (5) is reached.
  assert.equal(alerts[0].evidence.count, 5);
  assert.equal(alerts[0].evidence.windowMinutes, 15);
});

test("failures spread over time are not a burst", () => {
  const logins = [];
  const start = Date.parse("2026-10-22T08:00:00Z");
  for (let i = 0; i < 6; i += 1) {
    logins.push({
      username: "attacker@example.com",
      ip: "9.9.9.9",
      outcome: "failure",
      at: start + i * 60 * 60 * 1000,
    });
  }
  assert.equal(anomaly.detectFailedLoginBurst(logins).length, 0);
});

test("a successful login is not a failure", () => {
  const logins = [];
  const start = Date.parse("2026-10-22T08:00:00Z");
  for (let i = 0; i < 10; i += 1) {
    logins.push({ username: "a@b.c", ip: "1.1.1.1", outcome: "success", at: start + i * 1000 });
  }
  assert.equal(anomaly.detectFailedLoginBurst(logins).length, 0);
});

test("working in two outlets at once is detected", () => {
  const alerts = anomaly.detectConcurrentOutletUse([
    {
      username: "waiter@example.com",
      outletId: 1,
      startedAt: Date.parse("2026-10-22T08:00:00Z"),
      endedAt: Date.parse("2026-10-22T09:00:00Z"),
    },
    {
      username: "waiter@example.com",
      outletId: 2,
      startedAt: Date.parse("2026-10-22T08:30:00Z"),
      endedAt: Date.parse("2026-10-22T09:30:00Z"),
    },
  ]);

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ruleCode, RULES.CONCURRENT_OUTLET_USE);
  assert.equal(alerts[0].evidence.firstOutletId, 1);
  assert.equal(alerts[0].evidence.secondOutletId, 2);
});

test("two sequential shifts in different outlets are fine", () => {
  const alerts = anomaly.detectConcurrentOutletUse([
    {
      username: "waiter@example.com",
      outletId: 1,
      startedAt: Date.parse("2026-10-22T08:00:00Z"),
      endedAt: Date.parse("2026-10-22T09:00:00Z"),
    },
    {
      username: "waiter@example.com",
      outletId: 2,
      startedAt: Date.parse("2026-10-22T12:00:00Z"),
      endedAt: Date.parse("2026-10-22T13:00:00Z"),
    },
  ]);
  assert.equal(alerts.length, 0);
});

test("a big refund by a junior role is an alert", () => {
  const alerts = anomaly.detectLargeRefundByJuniorRole([
    {
      id: 11,
      username: "waiter@example.com",
      role: "waiter",
      amountMinor: 900000,
      at: Date.parse("2026-10-22T08:00:00Z"),
    },
  ]);

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ruleCode, RULES.LARGE_REFUND_JUNIOR_ROLE);
  assert.equal(alerts[0].evidence.amountMinor, 900000);
});

test("a big refund by a manager is not an alert", () => {
  const alerts = anomaly.detectLargeRefundByJuniorRole([
    {
      id: 12,
      username: "manager@example.com",
      role: "manager",
      amountMinor: 900000,
      at: Date.parse("2026-10-22T08:00:00Z"),
    },
  ]);
  assert.equal(alerts.length, 0);
});

test("a small refund by a junior role is not an alert", () => {
  const alerts = anomaly.detectLargeRefundByJuniorRole([
    { id: 13, username: "waiter@example.com", role: "waiter", amountMinor: 100 },
  ]);
  assert.equal(alerts.length, 0);
});

test("unusual discount usage is detected when it repeats", () => {
  const discounts = [];
  const start = Date.parse("2026-10-22T08:00:00Z");
  for (let i = 0; i < 4; i += 1) {
    discounts.push({
      id: 20 + i,
      username: "waiter@example.com",
      role: "waiter",
      percent: 40,
      at: start + i * 10 * 60 * 1000,
    });
  }

  const alerts = anomaly.detectUnusualDiscountUsage(discounts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ruleCode, RULES.UNUSUAL_DISCOUNT_USAGE);
  // The alert fires as soon as the threshold (3) is reached.
  assert.equal(alerts[0].evidence.count, 3);
  assert.equal(alerts[0].evidence.maxPercent, 40);
});

test("a discount within the limit is not an alert", () => {
  const discounts = [];
  const start = Date.parse("2026-10-22T08:00:00Z");
  for (let i = 0; i < 10; i += 1) {
    discounts.push({
      username: "waiter@example.com",
      role: "waiter",
      percent: 10,
      at: start + i * 10 * 60 * 1000,
    });
  }
  assert.equal(anomaly.detectUnusualDiscountUsage(discounts).length, 0);
});

test("a login from a new device is detected once", () => {
  const known = new Set(["DEVICE-1"]);
  const alerts = anomaly.detectNewDeviceLogin(
    [
      {
        id: 30,
        username: "owner@example.com",
        deviceFingerprint: "DEVICE-2",
        ip: "1.1.1.1",
        at: Date.parse("2026-10-22T08:00:00Z"),
      },
      {
        id: 31,
        username: "owner@example.com",
        deviceFingerprint: "DEVICE-2",
        ip: "1.1.1.1",
        at: Date.parse("2026-10-22T08:05:00Z"),
      },
      {
        id: 32,
        username: "owner@example.com",
        deviceFingerprint: "DEVICE-1",
        ip: "1.1.1.1",
        at: Date.parse("2026-10-22T08:10:00Z"),
      },
    ],
    known
  );

  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].ruleCode, RULES.NEW_DEVICE_LOGIN);
  assert.equal(alerts[0].evidence.deviceFingerprint, "DEVICE-2");
});

test("evaluateRules runs every rule at once", () => {
  const logins = [];
  const start = Date.parse("2026-10-22T08:00:00Z");
  for (let i = 0; i < 5; i += 1) {
    logins.push({
      id: 100 + i,
      username: "waiter@example.com",
      outcome: "failure",
      at: start + i * 60 * 1000,
    });
  }

  const alerts = anomaly.evaluateRules({
    logins,
    refunds: [
      {
        id: 2,
        username: "waiter@example.com",
        role: "waiter",
        amountMinor: 900000,
        at: Date.parse("2026-10-22T08:00:00Z"),
      },
    ],
    discounts: [],
    sessions: [],
  });

  const codes = alerts.map((alert) => alert.ruleCode);
  assert.ok(codes.includes(RULES.FAILED_LOGIN_BURST));
  assert.ok(codes.includes(RULES.LARGE_REFUND_JUNIOR_ROLE));
});

test("every alert carries the fields the console needs", () => {
  const alerts = anomaly.detectLargeRefundByJuniorRole([
    {
      id: 5,
      username: "waiter@example.com",
      role: "waiter",
      amountMinor: 900000,
      at: Date.parse("2026-10-22T08:00:00Z"),
    },
  ]);
  const alert = alerts[0];
  assert.equal(typeof alert.ruleCode, "string");
  assert.ok(["low", "medium", "high", "critical"].includes(alert.severity));
  assert.equal(typeof alert.summary, "string");
  assert.ok(alert.summary.length > 0);
  assert.equal(alert.entity, "refund");
  assert.equal(alert.entityId, "5");
});
