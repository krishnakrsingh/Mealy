/**
 * Unit tests for the typed tenant settings and the outlet field helpers.
 * Pure logic only — no database involved.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SETTING_TYPES,
  inferSettingType,
  serializeSetting,
  parseSetting,
  isValidSettingKey,
} = require("../../src/services/tenant_settings.service");
const { pickOutletFields, shapeOutlet } = require("../../src/services/outlet.service");

test("the setting type is inferred from the value", () => {
  assert.equal(inferSettingType("hello"), SETTING_TYPES.STRING);
  assert.equal(inferSettingType(42), SETTING_TYPES.NUMBER);
  assert.equal(inferSettingType(true), SETTING_TYPES.BOOLEAN);
  assert.equal(inferSettingType({ a: 1 }), SETTING_TYPES.JSON);
  assert.equal(inferSettingType(null), SETTING_TYPES.STRING);
});

test("settings round-trip through storage", () => {
  const cases = [
    ["hello", SETTING_TYPES.STRING],
    [42, SETTING_TYPES.NUMBER],
    [3.5, SETTING_TYPES.NUMBER],
    [true, SETTING_TYPES.BOOLEAN],
    [false, SETTING_TYPES.BOOLEAN],
    [{ a: 1, b: ["x"] }, SETTING_TYPES.JSON],
  ];

  for (const [value, type] of cases) {
    const { type: resolvedType, stored } = serializeSetting(value);
    assert.equal(resolvedType, type);
    assert.deepEqual(parseSetting(stored, resolvedType), value);
  }
});

test("an explicit type wins over the inferred one", () => {
  const { type, stored } = serializeSetting(42, SETTING_TYPES.STRING);
  assert.equal(type, SETTING_TYPES.STRING);
  assert.equal(stored, "42");
  assert.equal(parseSetting(stored, SETTING_TYPES.STRING), "42");
});

test("null settings are stored as null", () => {
  const { stored } = serializeSetting(null);
  assert.equal(stored, null);
  assert.equal(parseSetting(null, SETTING_TYPES.STRING), null);
});

test("a broken JSON payload does not throw", () => {
  assert.equal(parseSetting("{not json", SETTING_TYPES.JSON), null);
});

test("setting keys are validated", () => {
  assert.equal(isValidSettingKey("currency"), true);
  assert.equal(isValidSettingKey("business_day_start_hour"), true);
  assert.equal(isValidSettingKey("a.b-c"), true);
  assert.equal(isValidSettingKey(""), false);
  assert.equal(isValidSettingKey("bad key"), false);
  assert.equal(isValidSettingKey("../etc/passwd"), false);
  assert.equal(isValidSettingKey("x".repeat(200)), false);
});

test("outlet fields keep only the writable columns", () => {
  const fields = pickOutletFields({
    name: "Main Outlet",
    code: "MAIN",
    currency: "INR",
    business_day_start_hour: 6,
    tenant_id: 99,
    id: 5,
    is_active: false,
  });

  assert.deepEqual(Object.keys(fields).sort(), [
    "business_day_start_hour",
    "code",
    "currency",
    "name",
  ]);
  assert.equal(fields.tenant_id, undefined);
  assert.equal(fields.id, undefined);
  assert.equal(fields.is_active, undefined);
});

test("an invalid business day start hour is rejected", () => {
  assert.throws(
    () => pickOutletFields({ business_day_start_hour: 24 }),
    /business_day_start_hour/
  );
  assert.throws(
    () => pickOutletFields({ business_day_start_hour: "abc" }),
    /business_day_start_hour/
  );
});

test("shapeOutlet converts the revenue into minor units", () => {
  const shaped = shapeOutlet({
    id: 1,
    name: "Main Outlet",
    currency: "INR",
    is_active: 1,
    is_default: 0,
    today_orders: 3,
    today_revenue: "1234.56",
  });

  assert.equal(shaped.today_revenue_minor, 123456);
  assert.equal(typeof shaped.today_revenue_formatted, "string");
  assert.equal(shaped.today_orders, 3);
  assert.equal(shaped.is_active, true);
  assert.equal(shaped.is_default, false);
  assert.equal(shaped.today_revenue, undefined);
});
