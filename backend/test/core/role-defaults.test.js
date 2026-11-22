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

test("the owner role receives an explicit, reviewed catalogue snapshot", () => {
  const owner = DEFAULT_ROLES.find((r) => r.slug === "owner");
  const selectors = owner.permissionSelectors;
  const codes = expandPermissionSelectors(selectors);
  const catalogueCodes = PERMISSION_CATALOGUE.map((p) => p.code);

  // Seeding re-expands selectors on every boot. A wildcard would silently grant
  // every future catalogue code to every tenant's Owner, so the Owner must
  // enumerate its permissions explicitly (fail-closed).
  assert.ok(selectors.length > 0);
  assert.ok(
    selectors.every((s) => typeof s === "string" && s.length > 0 && !s.includes("*")),
    "the owner role must enumerate every permission code explicitly, never a wildcard"
  );

  // Every selector is one distinct, known catalogue code; expanding them
  // produces exactly that sorted snapshot.
  assert.equal(new Set(selectors).size, selectors.length);
  for (const code of selectors) {
    assert.ok(catalogueCodes.includes(code), `${code} must be a known catalogue code`);
  }
  assert.deepEqual(codes, selectors.slice().sort());

  // `kitchen.stage.skip` was added to the catalogue but has not been reviewed
  // for the Owner snapshot, so it is deliberately withheld.
  assert.ok(catalogueCodes.includes("kitchen.stage.skip"));
  assert.ok(!codes.includes("kitchen.stage.skip"));

  // The snapshot is the whole catalogue minus the withheld code(s).
  const withheld = catalogueCodes.filter((code) => !codes.includes(code));
  assert.deepEqual(withheld, ["kitchen.stage.skip"]);
  assert.equal(codes.length, PERMISSION_CATALOGUE.length - withheld.length);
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
