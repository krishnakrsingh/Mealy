const test = require("node:test");
const assert = require("node:assert/strict");

const kot = require("../../src/services/kot.service");

test("kot: allowed status transitions", () => {
  assert.equal(kot.canTransition("pending", "preparing"), true);
  assert.equal(kot.canTransition("pending", "ready"), true);
  assert.equal(kot.canTransition("preparing", "ready"), true);
  assert.equal(kot.canTransition("ready", "served"), true);
  assert.equal(kot.canTransition("served", "recalled"), true);
  assert.equal(kot.canTransition("cancelled", "recalled"), true);

  assert.equal(kot.canTransition("pending", "served"), false);
  assert.equal(kot.canTransition("served", "ready"), false);
  assert.equal(kot.canTransition("recalled", "ready"), false);
  assert.equal(kot.canTransition("pending", "unknown"), false);
});

test("kot: a status change stamps the lifecycle timestamps", () => {
  const now = new Date("2026-10-22T10:00:00.000Z");
  const next = kot.applyStatusChange({ status: "pending", sent_at: now }, "preparing", now);
  assert.equal(next.status, "preparing");
  assert.equal(next.started_at.toISOString(), "2026-10-22T10:00:00.000Z");
  assert.equal(next.ready_at, null);

  const ready = kot.applyStatusChange(next, "ready", now);
  assert.equal(ready.ready_at.toISOString(), "2026-10-22T10:00:00.000Z");

  const served = kot.applyStatusChange(ready, "served", now);
  assert.equal(served.served_at.toISOString(), "2026-10-22T10:00:00.000Z");

  const cancelled = kot.applyStatusChange(next, "cancelled", now);
  assert.equal(cancelled.cancelled_at.toISOString(), "2026-10-22T10:00:00.000Z");

  const recalled = kot.applyStatusChange(served, "recalled", now);
  assert.equal(recalled.recalled_at.toISOString(), "2026-10-22T10:00:00.000Z");
});

test("kot: an existing timestamp is never overwritten", () => {
  const sent = new Date("2026-10-22T09:00:00.000Z");
  const started = new Date("2026-10-22T09:05:00.000Z");
  const next = kot.applyStatusChange(
    { status: "preparing", sent_at: sent, started_at: started },
    "ready",
    new Date("2026-10-22T09:20:00.000Z")
  );
  assert.equal(next.started_at.toISOString(), "2026-10-22T09:05:00.000Z");
  assert.equal(next.ready_at.toISOString(), "2026-10-22T09:20:00.000Z");
});

test("kot: KOT numbers are per station and per business day", () => {
  assert.equal(kot.formatKotNumber("GRILL", "2026-10-22", 1), "GRILL-20261022-001");
  assert.equal(kot.formatKotNumber("grill", "2026-10-22", 42), "GRILL-20261022-042");
  assert.equal(kot.formatKotNumber("BAR-01", "2026-10-22", 7), "BAR01-20261022-007");
  assert.equal(kot.formatKotNumber("GRILL", new Date("2026-10-22T23:00:00.000Z"), 3), "GRILL-20261022-003");
});

test("kot: elapsed time and wait level", () => {
  const from = new Date("2026-10-22T10:00:00.000Z");
  const to = new Date("2026-10-22T10:12:30.000Z");
  assert.equal(kot.secondsBetween(from, to), 750);
  assert.equal(kot.secondsBetween(from, null), null);

  assert.equal(kot.waitLevel(60, 10, 20), "normal");
  assert.equal(kot.waitLevel(600, 10, 20), "warn");
  assert.equal(kot.waitLevel(1200, 10, 20), "critical");
  assert.equal(kot.waitLevel(null, 10, 20), "normal");
});

test("kot: addon ids are parsed defensively", () => {
  assert.deepEqual(kot.parseAddonIds("[1,2,3]"), [1, 2, 3]);
  assert.deepEqual(kot.parseAddonIds("not json"), []);
  assert.deepEqual(kot.parseAddonIds(null), []);
  assert.deepEqual(kot.parseAddonIds([4]), [4]);
});
