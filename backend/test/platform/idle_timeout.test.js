/**
 * The idle timeout is enforced SERVER SIDE: an expired session cannot be
 * refreshed. The decision logic is pure, so it is tested with a fixed clock.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const idleTimeout = require("../../src/services/idle_timeout.service");

const NOW = Date.parse("2026-10-22T12:00:00Z");

test("the per-user setting wins over the tenant setting and the default", () => {
  assert.equal(
    idleTimeout.resolveIdleTimeoutMinutes({ userMinutes: 5, tenantMinutes: 20, globalMinutes: 60 }),
    5
  );
  assert.equal(
    idleTimeout.resolveIdleTimeoutMinutes({ userMinutes: null, tenantMinutes: 20, globalMinutes: 60 }),
    20
  );
  assert.equal(
    idleTimeout.resolveIdleTimeoutMinutes({ userMinutes: null, tenantMinutes: null, globalMinutes: 60 }),
    60
  );
});

test("a timeout of zero disables the timeout", () => {
  assert.equal(
    idleTimeout.resolveIdleTimeoutMinutes({ userMinutes: 0, tenantMinutes: 20, globalMinutes: 60 }),
    0
  );
  assert.equal(idleTimeout.getIdleDeadline({ lastSeenAt: NOW, timeoutMinutes: 0 }), null);
  assert.equal(
    idleTimeout.isIdleSessionExpired({ lastSeenAt: NOW - 10 * 60 * 60 * 1000, timeoutMinutes: 0, now: NOW }),
    false
  );
});

test("a session that has been idle for longer than the timeout is expired", () => {
  const lastSeenAt = NOW - 31 * 60 * 1000; // 31 minutes ago
  assert.equal(
    idleTimeout.isIdleSessionExpired({ lastSeenAt, timeoutMinutes: 30, now: NOW }),
    true
  );
});

test("a session that was recently active is alive", () => {
  const lastSeenAt = NOW - 5 * 60 * 1000; // 5 minutes ago
  assert.equal(
    idleTimeout.isIdleSessionExpired({ lastSeenAt, timeoutMinutes: 30, now: NOW }),
    false
  );
});

test("the idle deadline is the last activity plus the timeout", () => {
  const lastSeenAt = Date.parse("2026-10-22T11:00:00Z");
  assert.equal(
    idleTimeout.getIdleDeadline({ lastSeenAt, timeoutMinutes: 30 }),
    Date.parse("2026-10-22T11:30:00Z")
  );
});

test("assertSessionActive throws a 401 for an expired session", () => {
  assert.throws(
    () =>
      idleTimeout.assertSessionActive({
        lastSeenAt: NOW - 60 * 60 * 1000,
        timeoutMinutes: 30,
        now: NOW,
      }),
    (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.code, "SESSION_IDLE_TIMEOUT");
      return true;
    }
  );

  assert.doesNotThrow(() =>
    idleTimeout.assertSessionActive({
      lastSeenAt: NOW - 60 * 1000,
      timeoutMinutes: 30,
      now: NOW,
    })
  );
});

test("the refresh token expiry is capped by the idle timeout", () => {
  const absolute = new Date(NOW + 30 * 24 * 60 * 60 * 1000); // 30 days
  const capped = idleTimeout.capSessionExpiry(absolute, 15, NOW);
  assert.equal(capped.getTime() - NOW, 15 * 60 * 1000);

  // A shorter absolute expiry wins.
  const short = new Date(NOW + 60 * 1000);
  assert.equal(idleTimeout.capSessionExpiry(short, 15, NOW).getTime(), short.getTime());

  // No timeout: the absolute expiry is kept.
  assert.equal(idleTimeout.capSessionExpiry(absolute, 0, NOW).getTime(), absolute.getTime());
});

test("the effective session expiry is the earliest of the two", () => {
  const absolute = new Date(NOW + 10 * 60 * 1000);
  const expiry = idleTimeout.getSessionExpiry({
    lastSeenAt: new Date(NOW),
    timeoutMinutes: 5,
    absoluteExpiry: absolute,
  });
  assert.equal(expiry.getTime(), NOW + 5 * 60 * 1000);
});

test("a session without a last activity is never idle-expired", () => {
  assert.equal(
    idleTimeout.isIdleSessionExpired({ lastSeenAt: null, timeoutMinutes: 30, now: NOW }),
    false
  );
});
