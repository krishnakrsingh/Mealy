/**
 * The menu resolver — the menus that are served right now.
 *
 * The interesting case is a window that crosses midnight (22:00 → 02:00):
 * the menu is served in the evening AND in the after-midnight tail, and the
 * tail still belongs to the day the window started on.
 */

const { test } = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const menuChannel = require("../../src/services/menu_channel.service");

/**
 * A moment in October 2026 with a given weekday (0 = Sunday) and time.
 *
 * @param {number} weekday
 * @param {number} hour
 * @param {number} [minute]
 * @returns {Date}
 */
function at(weekday, hour, minute = 0) {
  const date = new Date(2026, 9, 1, hour, minute, 0);
  const delta = (weekday - date.getDay() + 7) % 7;
  date.setDate(date.getDate() + delta);
  return date;
}

const FRIDAY = 5;
const SATURDAY = 6;

const nightMenu = {
  id: 1,
  name: "Late night",
  is_active: 1,
  available_from: "22:00:00",
  available_to: "02:00:00",
  available_days: "5",
  ends_on_next_day: 1,
};

test("a window that crosses midnight is active in the evening", () => {
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(FRIDAY, 23)), true);
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(FRIDAY, 22)), true);
});

test("a window that crosses midnight is active after midnight", () => {
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(SATURDAY, 1)), true);
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(SATURDAY, 0, 30)), true);
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(SATURDAY, 2)), true);
});

test("a window that crosses midnight is closed in the middle of the day", () => {
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(FRIDAY, 12)), false);
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(SATURDAY, 12)), false);
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(SATURDAY, 3)), false);
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(FRIDAY, 21)), false);
});

test("the after-midnight tail belongs to the day the window started on", () => {
  // The menu is a Friday menu: at 01:00 on Saturday it is still served,
  // because the window started on Friday.
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(SATURDAY, 1)), true);

  // The same menu on a Thursday evening is not served.
  assert.equal(menuChannel.isMenuActiveAt(nightMenu, at(4, 23)), false);

  // Saturday 01:00 is inside the tail of a Friday window, but when the menu
  // is only served on Saturdays the tail of a Saturday window would belong to
  // Friday — which is not a Saturday menu.
  const saturdayOnly = { ...nightMenu, available_days: "6" };
  assert.equal(menuChannel.isMenuActiveAt(saturdayOnly, at(SATURDAY, 23)), true);
  assert.equal(menuChannel.isMenuActiveAt(saturdayOnly, at(SATURDAY, 1)), false);
});

test("a window without a window is always served", () => {
  const always = { id: 2, name: "All day", is_active: 1 };
  assert.equal(menuChannel.isMenuActiveAt(always, at(FRIDAY, 3)), true);
  assert.equal(menuChannel.isMenuActiveAt(always, at(SATURDAY, 23)), true);
});

test("an inactive menu is never served", () => {
  const inactive = { ...nightMenu, is_active: 0 };
  assert.equal(menuChannel.isMenuActiveAt(inactive, at(FRIDAY, 23)), false);
});

test("a window that crosses midnight is detected", () => {
  assert.equal(menuChannel.crossesMidnight(nightMenu), true);
  assert.equal(
    menuChannel.crossesMidnight({
      available_from: "07:00:00",
      available_to: "10:00:00",
      ends_on_next_day: 0,
    }),
    false
  );
});

test("the weekday of a window is the one it started on", () => {
  assert.equal(menuChannel.menuDayIndex(at(SATURDAY, 1), true, true), FRIDAY);
  assert.equal(menuChannel.menuDayIndex(at(SATURDAY, 23), true, false), SATURDAY);
});

test("only the served menus survive the filter", () => {
  const menus = [
    nightMenu,
    { id: 2, name: "Breakfast", is_active: 1, available_from: "07:00:00", available_to: "10:00:00" },
    { id: 3, name: "Closed", is_active: 0 },
  ];

  const active = menuChannel.filterActiveMenus(menus, at(FRIDAY, 23));
  assert.deepEqual(active.map((menu) => menu.id), [1]);

  const breakfast = menuChannel.filterActiveMenus(menus, at(FRIDAY, 8));
  assert.deepEqual(breakfast.map((menu) => menu.id), [2]);
});

test("the weekday list accepts numbers and names", () => {
  assert.equal(menuChannel.dayMatches("5", FRIDAY), true);
  assert.equal(menuChannel.dayMatches("fri", FRIDAY), true);
  assert.equal(menuChannel.dayMatches("1-5", FRIDAY), true);
  assert.equal(menuChannel.dayMatches("1-5", SATURDAY), false);
  assert.equal(menuChannel.dayMatches(null, SATURDAY), true);
});

test("the availability window of a dish is normalised", () => {
  assert.equal(menuChannel.normalizeTime("25:00"), null);
  assert.equal(menuChannel.normalizeTime("07:05"), "07:05:00");
  assert.equal(menuChannel.normalizeTime("07:05:30"), "07:05:30");
  assert.equal(menuChannel.normalizeTime(null), null);
  assert.equal(menuChannel.normalizeDays([5, "sat", 5]), "5,6");
  assert.equal(menuChannel.normalizeDays(""), null);
});
