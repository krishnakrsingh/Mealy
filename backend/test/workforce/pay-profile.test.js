/**
 * Pay profiles (4.8): hourly / daily / weekly / monthly / per shift /
 * per cover / commission, tenant defaults and employee overrides.
 *
 * The slip computation itself is covered by payroll_compute.test.js; this file
 * covers the profile layer (validation, shaping and the effective profile).
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const payProfile = require("../../src/services/pay_profile.service");
const { toMinor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* Payload validation                                                         */
/* -------------------------------------------------------------------------- */

test("the supported pay types are the documented ones", () => {
  assert.deepEqual([...payProfile.PAY_TYPES].sort(), [
    "commission",
    "daily",
    "hourly",
    "monthly",
    "per_cover",
    "per_shift",
    "weekly",
  ]);
});

test("only known, writable profile fields survive the payload", () => {
  const fields = payProfile.pickPayProfileFields({
    name: "Floor staff",
    pay_type: "hourly",
    rate: 150,
    overtime_multiplier: 1.5,
    admin_field: "nope",
  });

  assert.equal(fields.name, "Floor staff");
  assert.equal(fields.pay_type, "hourly");
  assert.equal(fields.rate, 150);
  assert.equal("admin_field" in fields, false);
});

test("an unknown pay type is rejected", () => {
  assert.throws(
    () => payProfile.pickPayProfileFields({ pay_type: "hourdays" }),
    (error) => error.status === 400 && error.code === "INVALID_PAY_TYPE"
  );
});

test("the rate must be a positive number", () => {
  assert.throws(
    () => payProfile.pickPayProfileFields({ rate: -5 }),
    (error) => error.code === "INVALID_AMOUNT"
  );
});

test("the overtime multiplier must be at least 1", () => {
  assert.throws(
    () => payProfile.pickPayProfileFields({ overtime_multiplier: 0.5 }),
    (error) => error.code === "INVALID_MULTIPLIER"
  );
});

test("the working days and hours stay inside a sane calendar", () => {
  assert.throws(
    () => payProfile.pickPayProfileFields({ working_days_per_month: 32 }),
    (error) => error.code === "INVALID_WORKING_DAYS"
  );
  assert.throws(
    () => payProfile.pickPayProfileFields({ working_hours_per_day: 25 }),
    (error) => error.code === "INVALID_WORKING_HOURS"
  );
  assert.equal(payProfile.pickPayProfileFields({ working_days_per_month: 26 }).working_days_per_month, 26);
  assert.equal(payProfile.pickPayProfileFields({ working_hours_per_day: 8 }).working_hours_per_day, 8);
});

test("the employee reference is a positive integer or null", () => {
  assert.equal(payProfile.pickPayProfileFields({ employee_id: 7 }).employee_id, 7);
  assert.equal(payProfile.pickPayProfileFields({ employee_id: "" }).employee_id, null);
  assert.throws(
    () => payProfile.pickPayProfileFields({ employee_id: -1 }),
    (error) => error.code === "INVALID_EMPLOYEE"
  );
});

/* -------------------------------------------------------------------------- */
/* Shaping (money)                                                            */
/* -------------------------------------------------------------------------- */

test("an hourly rate is exposed in minor units through the money helpers", () => {
  const shaped = payProfile.shapePayProfile({ pay_type: "hourly", rate: "150.50" });
  assert.equal(toMinor(shaped.rate), 15050);
  assert.equal(shaped.rate_minor, 15050);
  assert.equal(shaped.is_commission, false);
  assert.equal(shaped.is_active, false);
});

test("a commission rate is a percentage, not an amount", () => {
  const shaped = payProfile.shapePayProfile({ pay_type: "commission", rate: 5 });
  assert.equal(shaped.is_commission, true);
  assert.equal(shaped.rate_formatted, "5%");
  assert.equal(shaped.rate_minor, 500, "5% stored as 5.00");
});

test("a missing row shapes to null", () => {
  assert.equal(payProfile.shapePayProfile(null), null);
});

/* -------------------------------------------------------------------------- */
/* Effective profile (stubbed pool)                                           */
/* -------------------------------------------------------------------------- */

test("the employee's own profile wins over the tenant default", async () => {
  pool.setPool({
    query: async (sql) => {
      if (sql.includes("employee_id = ?")) {
        return [{ id: 2, pay_type: "daily", rate: 700, employee_id: 11, is_active: 1 }];
      }
      return [{ id: 1, pay_type: "monthly", rate: 30000, employee_id: null, is_active: 1 }];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  try {
    const effective = await payProfile.getEffectiveProfile(1, 11);
    assert.equal(effective.id, 2);
    assert.equal(effective.pay_type, "daily");
  } finally {
    pool.setPool(null);
  }
});

test("an employee without a profile falls back to the tenant default", async () => {
  pool.setPool({
    query: async (sql) => {
      if (sql.includes("employee_id = ?") && sql.includes("IS NULL")) {
        return [{ id: 1, pay_type: "monthly", rate: 30000, employee_id: null, is_active: 1 }];
      }
      if (sql.includes("employee_id = ?")) return [];
      return [{ id: 1, pay_type: "monthly", rate: 30000, employee_id: null, is_active: 1 }];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  try {
    const effective = await payProfile.getEffectiveProfile(1, 99);
    assert.equal(effective.id, 1);
    assert.equal(effective.pay_type, "monthly");
  } finally {
    pool.setPool(null);
  }
});

test("no profile anywhere is null (payroll then skips the employee)", async () => {
  pool.setPool({ query: async () => [] });
  try {
    assert.equal(await payProfile.getEffectiveProfile(1, 5), null);
  } finally {
    pool.setPool(null);
  }
});
