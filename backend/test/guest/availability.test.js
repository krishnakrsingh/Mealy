/**
 * Menu availability rules (time windows, weekdays, categories, menus).
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const pricing = require("../../src/services/pricing.service");

// 22 October 2026 is a Thursday (getDay() === 4).
const thursdayNoon = new Date(2026, 9, 22, 12, 0, 0);
const thursdayNight = new Date(2026, 9, 22, 23, 30, 0);
const fridayMorning = new Date(2026, 9, 23, 2, 0, 0);

test("a time window without bounds is always open", () => {
  assert.equal(pricing.withinTimeWindow(thursdayNoon, null, null), true);
});

test("a time window honours its lower bound", () => {
  assert.equal(pricing.withinTimeWindow(thursdayNoon, "11:00:00", null), true);
  assert.equal(pricing.withinTimeWindow(thursdayNoon, "13:00:00", null), false);
});

test("a time window honours its upper bound", () => {
  assert.equal(pricing.withinTimeWindow(thursdayNoon, null, "13:00:00"), true);
  assert.equal(pricing.withinTimeWindow(thursdayNoon, null, "11:00:00"), false);
});

test("a time window wraps around midnight", () => {
  assert.equal(pricing.withinTimeWindow(thursdayNight, "18:00:00", "02:00:00"), true);
  assert.equal(pricing.withinTimeWindow(fridayMorning, "18:00:00", "02:00:00"), true);
  assert.equal(pricing.withinTimeWindow(thursdayNoon, "18:00:00", "02:00:00"), false);
});

test("available days accept names, numbers and ranges", () => {
  assert.equal(pricing.withinAvailableDays(thursdayNoon, "mon,tue,wed,thu,fri"), true);
  assert.equal(pricing.withinAvailableDays(thursdayNoon, "4"), true);
  assert.equal(pricing.withinAvailableDays(thursdayNoon, "1-5"), true);
  assert.equal(pricing.withinAvailableDays(thursdayNoon, "sat,sun"), false);
  assert.equal(pricing.withinAvailableDays(thursdayNoon, null), true);
  assert.equal(pricing.withinAvailableDays(thursdayNoon, ""), true);
});

test("a disabled item is never available", () => {
  const base = { id: 1, is_enabled: 1, is_available: 1 };
  assert.equal(pricing.isItemAvailable(base, { now: thursdayNoon }), true);
  assert.equal(pricing.isItemAvailable({ ...base, is_enabled: 0 }, { now: thursdayNoon }), false);
  assert.equal(pricing.isItemAvailable({ ...base, is_available: 0 }, { now: thursdayNoon }), false);
  assert.equal(
    pricing.isItemAvailable({ ...base, archived_at: "2026-10-01 10:00:00" }, { now: thursdayNoon }),
    false
  );
});

test("a hidden or disabled category hides the item", () => {
  const item = {
    id: 1,
    is_enabled: 1,
    is_available: 1,
    category_info: { is_enabled: 1, is_guest_visible: 1 },
  };

  assert.equal(pricing.isItemAvailable(item, { now: thursdayNoon }), true);
  assert.equal(
    pricing.isItemAvailable(
      { ...item, category_info: { is_enabled: 1, is_guest_visible: 0 } },
      { now: thursdayNoon }
    ),
    false
  );
  assert.equal(
    pricing.isItemAvailable(
      { ...item, category_info: { is_enabled: 0, is_guest_visible: 1 } },
      { now: thursdayNoon }
    ),
    false
  );
});

test("an item outside its own time window is unavailable", () => {
  const item = {
    id: 1,
    is_enabled: 1,
    is_available: 1,
    available_from: "18:00:00",
    available_to: "23:00:00",
  };
  const insideWindow = new Date(2026, 9, 22, 22, 30, 0);

  assert.equal(pricing.isItemAvailable(item, { now: thursdayNoon }), false);
  assert.equal(pricing.isItemAvailable(item, { now: insideWindow }), true);
});

test("an item restricted to other weekdays is unavailable", () => {
  const item = { id: 1, is_enabled: 1, is_available: 1, available_days: "sat,sun" };
  assert.equal(pricing.isItemAvailable(item, { now: thursdayNoon }), false);
});

test("an item without a menu mapping is always served", () => {
  assert.equal(pricing.isItemInActiveMenu([], { now: thursdayNoon }), true);
});

test("an item is served while one of its menus is active", () => {
  const menus = [
    { id: 1, is_active: 1, available_from: "07:00:00", available_to: "11:00:00" },
    { id: 2, is_active: 1, available_from: "18:00:00", available_to: "23:00:00" },
  ];
  const insideDinner = new Date(2026, 9, 22, 22, 30, 0);

  assert.equal(pricing.isItemInActiveMenu(menus, { now: thursdayNoon }), false);
  assert.equal(pricing.isItemInActiveMenu(menus, { now: insideDinner }), true);
});

test("an inactive menu never serves its items", () => {
  const menus = [{ id: 1, is_active: 0, available_from: "07:00:00", available_to: "23:00:00" }];
  assert.equal(pricing.isItemInActiveMenu(menus, { now: thursdayNoon }), false);
});

test("parseAvailableDays ignores garbage", () => {
  assert.equal(pricing.parseAvailableDays("not-a-day"), null);
  assert.deepEqual([...pricing.parseAvailableDays("mon")], [1]);
  assert.deepEqual([...pricing.parseAvailableDays("mon,wed")].sort(), [1, 3]);
});
