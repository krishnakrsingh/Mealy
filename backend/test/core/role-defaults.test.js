/**
 * Unit tests for the RBAC v2 default roles and the pure helpers of the role
 * service. No database involved.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_ROLES,
  expandPermissionSelectors,
  isValidRoleSlug,
  slugify,
  mergeLegacyScopes,
} = require("../../src/services/role.service");
const { PERMISSION_CATALOGUE } = require("../../src/services/permission.service");

test("seven system roles are defined with unique slugs", () => {
  assert.equal(DEFAULT_ROLES.length, 7);

  const slugs = DEFAULT_ROLES.map((r) => r.slug);
  assert.deepEqual(slugs, [
    "owner",
    "manager",
    "cashier",
    "waiter",
    "chef",
    "accountant",
    "store_manager",
  ]);
  assert.equal(new Set(slugs).size, slugs.length);
});

test("every system role carries a sensible permission set", () => {
  for (const role of DEFAULT_ROLES) {
    const codes = expandPermissionSelectors(role.permissionSelectors);
    assert.ok(codes.length > 0, `${role.slug} must grant at least one permission`);
    assert.ok(role.name && role.description);
    assert.ok(Number.isInteger(role.level));
    assert.ok(Array.isArray(role.legacyScopes));
  }
});

test("the owner role receives the whole catalogue", () => {
  const codes = expandPermissionSelectors(
    DEFAULT_ROLES.find((r) => r.slug === "owner").permissionSelectors
  );
  assert.equal(codes.length, PERMISSION_CATALOGUE.length);
});

test("a module wildcard expands to every permission of that module", () => {
  const codes = expandPermissionSelectors(["orders.*"]);
  const expected = PERMISSION_CATALOGUE.filter((p) => p.module === "orders").map((p) => p.code);

  assert.deepEqual(codes.slice().sort(), expected.slice().sort());
  assert.ok(!codes.includes("pos.view"));
});

test("expandPermissionSelectors de-duplicates and sorts", () => {
  assert.deepEqual(expandPermissionSelectors(["a.b", "a.b", "a.c"]), ["a.b", "a.c"]);
  assert.deepEqual(expandPermissionSelectors([]), []);
  assert.deepEqual(expandPermissionSelectors(null), []);
});

test("slugify and isValidRoleSlug agree", () => {
  assert.equal(slugify("Store Manager"), "store-manager");
  assert.equal(slugify("  Cashier / Till  "), "cashier-till");
  assert.equal(slugify("---"), "");

  assert.equal(isValidRoleSlug("store-manager"), true);
  assert.equal(isValidRoleSlug("chef2"), true);
  assert.equal(isValidRoleSlug("a"), false);
  assert.equal(isValidRoleSlug("Store Manager"), false);
  assert.equal(isValidRoleSlug(""), false);
});

test("mergeLegacyScopes unions two scope lists without duplicates", () => {
  assert.equal(mergeLegacyScopes("POS,ORDERS", ["KITCHEN"]), "POS,ORDERS,KITCHEN");
  assert.equal(mergeLegacyScopes("POS,ORDERS", ["POS"]), "POS,ORDERS");
  assert.equal(mergeLegacyScopes(null, ["POS"]), "POS");
  assert.equal(mergeLegacyScopes("POS", null), "POS");
  assert.equal(mergeLegacyScopes("", []), "");
});
