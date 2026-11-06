/**
 * Departments / positions / cost centres (4.12).
 *
 * The payload normalisation is pure; the list reads run against a stubbed
 * pool. Positions carry the default hourly rate that payroll and labour
 * reports fall back to.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const department = require("../../src/services/department.service");
const { toMinor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* Department payloads                                                        */
/* -------------------------------------------------------------------------- */

test("a department name is required and trimmed", () => {
  const fields = department.pickDepartmentFields({ name: "  Kitchen  " });
  assert.equal(fields.name, "Kitchen");
  assert.throws(
    () => department.pickDepartmentFields({ name: "   " }),
    (error) => error.status === 400 && error.code === "NAME_REQUIRED"
  );
});

test("an empty department description or cost centre clears the column", () => {
  const fields = department.pickDepartmentFields({ description: "", cost_center: "" });
  assert.equal(fields.description, null);
  assert.equal(fields.cost_center, null);
});

test("is_active is stored as a 0/1 flag", () => {
  assert.equal(department.pickDepartmentFields({ is_active: true }).is_active, 1);
  assert.equal(department.pickDepartmentFields({ is_active: false }).is_active, 0);
  assert.equal(department.pickDepartmentFields({}).is_active, undefined);
});

/* -------------------------------------------------------------------------- */
/* Position payloads                                                          */
/* -------------------------------------------------------------------------- */

test("a position references a department by positive integer or not at all", () => {
  assert.equal(department.pickPositionFields({ department_id: 3 }).department_id, 3);
  assert.equal(department.pickPositionFields({ department_id: null }).department_id, null);
  assert.equal(department.pickPositionFields({ department_id: "" }).department_id, null);
  assert.throws(
    () => department.pickPositionFields({ department_id: -2 }),
    (error) => error.code === "INVALID_REFERENCE"
  );
});

test("a position's default hourly rate must be a positive number", () => {
  assert.equal(department.pickPositionFields({ default_hourly_rate: 120 }).default_hourly_rate, 120);
  assert.throws(
    () => department.pickPositionFields({ default_hourly_rate: -1 }),
    (error) => error.code === "INVALID_AMOUNT"
  );
});

test("the position shape exposes the default hourly rate in minor units", () => {
  const shaped = department.shapePosition({
    name: "Server",
    default_hourly_rate: "120.25",
    is_active: 1,
  });
  assert.equal(toMinor(shaped.default_hourly_rate), 12025);
  assert.equal(shaped.default_hourly_rate_minor, 12025);
  assert.equal(shaped.is_active, true);
});

test("a position without a rate shapes to zero minor units", () => {
  const shaped = department.shapePosition({ name: "Server", default_hourly_rate: null });
  assert.equal(shaped.default_hourly_rate_minor, 0);
  assert.equal(department.shapePosition(null), null);
});

/* -------------------------------------------------------------------------- */
/* Cost centre payloads                                                       */
/* -------------------------------------------------------------------------- */

test("a cost centre carries a name and an optional code", () => {
  const fields = department.pickCostCenterFields({ name: "Downtown", code: " DT-01 " });
  assert.equal(fields.name, "Downtown");
  assert.equal(fields.code, "DT-01");
  assert.equal(department.pickCostCenterFields({ code: "" }).code, null);
});

/* -------------------------------------------------------------------------- */
/* List reads (stubbed pool)                                                  */
/* -------------------------------------------------------------------------- */

test("the department list is tenant scoped and inactive rows are hidden", async () => {
  const queries = [];
  pool.setPool({
    query: async (sql, params) => {
      queries.push({ sql, params });
      return [
        { id: 1, name: "Kitchen", is_active: 1 },
        { id: 2, name: "Storage", is_active: 0 },
      ];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  try {
    const rows = await department.listDepartments(1, {});
    assert.equal(queries[0].params[0], 1, "the tenant id is always bound first");
    assert.ok(queries[0].sql.includes("is_active = 1"), "inactive departments are filtered out");
    assert.equal(rows.length, 2);

    await department.listDepartments(1, { includeInactive: true });
    assert.equal(queries[1].sql.includes("is_active = 1"), false);
  } finally {
    pool.setPool(null);
  }
});
