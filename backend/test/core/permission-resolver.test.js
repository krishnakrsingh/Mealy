/**
 * Unit tests for the RBAC v2 permission resolver.
 *
 * Pure logic only — the two data loaders are doubles, no database involved.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPermissionResolver,
  mergePermissionSets,
  hasPermission,
  findUnknownPermissions,
  PERMISSION_CATALOGUE,
  PERMISSION_MODULES,
  PERMISSION_CODE_SET,
} = require("../../src/services/permission.service");

/** A resolver over in-memory loaders with a controllable clock. */
function makeResolver(options = {}) {
  let clock = options.clock ?? 1_700_000_000_000;
  const rolePermissions = options.rolePermissions || [];
  const userPermissions = options.userPermissions || [];
  let roleCalls = 0;
  let userCalls = 0;

  const resolver = createPermissionResolver({
    loadRolePermissions: async () => {
      roleCalls += 1;
      return rolePermissions;
    },
    loadUserPermissions: async () => {
      userCalls += 1;
      return userPermissions;
    },
    ttlMs: options.ttlMs ?? 1000,
    now: () => clock,
  });

  return {
    resolver,
    counts: () => ({ roleCalls, userCalls }),
    advance: (ms) => {
      clock += ms;
    },
  };
}

test("mergePermissionSets returns the sorted, de-duplicated union", () => {
  assert.deepEqual(mergePermissionSets(["b", "a"], ["c", "a"]), ["a", "b", "c"]);
  assert.deepEqual(mergePermissionSets([], []), []);
  assert.deepEqual(mergePermissionSets(null, undefined), []);
  assert.deepEqual(mergePermissionSets(["  a  ", "", null, "a"], []), ["a"]);
});

test("the effective permission set is the union of role and direct permissions", async () => {
  const { resolver } = makeResolver({
    rolePermissions: ["orders.view", "orders.create"],
    userPermissions: ["orders.refund"],
  });

  const permissions = await resolver.getEffectivePermissions("kitchen", 42);
  assert.deepEqual(permissions, ["orders.create", "orders.refund", "orders.view"]);
});

test("the resolver caches the result for the TTL", async () => {
  const { resolver, counts } = makeResolver({ rolePermissions: ["orders.view"] });

  await resolver.getEffectivePermissions("cashier", 1);
  await resolver.getEffectivePermissions("cashier", 1);
  await resolver.getEffectivePermissions("cashier", 1);

  const countsAfter = counts();
  assert.equal(countsAfter.roleCalls, 1);
  assert.equal(countsAfter.userCalls, 1);
});

test("the cache entry expires after the TTL", async () => {
  const { resolver, counts, advance } = makeResolver({
    rolePermissions: ["orders.view"],
    ttlMs: 1000,
  });

  await resolver.getEffectivePermissions("cashier", 1);
  advance(2000);
  await resolver.getEffectivePermissions("cashier", 1);

  assert.equal(counts().roleCalls, 2);
});

test("invalidate drops the cached entry of one user only", async () => {
  const { resolver, counts } = makeResolver({ rolePermissions: ["orders.view"] });

  await resolver.getEffectivePermissions("a", 1);
  await resolver.getEffectivePermissions("b", 1);
  resolver.invalidate("a", 1);
  await resolver.getEffectivePermissions("a", 1);
  await resolver.getEffectivePermissions("b", 1);

  assert.equal(counts().roleCalls, 3);
});

test("a missing username or tenant resolves to an empty permission set", async () => {
  const { resolver, counts } = makeResolver({ rolePermissions: ["orders.view"] });

  assert.deepEqual(await resolver.getEffectivePermissions("", 1), []);
  assert.deepEqual(await resolver.getEffectivePermissions("a", null), []);
  assert.equal(counts().roleCalls, 0);
});

test("hasPermission understands exact codes and module wildcards", () => {
  const permissions = ["orders.view", "pos.*", "staff.invite"];

  assert.equal(hasPermission(permissions, "orders.view"), true);
  assert.equal(hasPermission(permissions, "orders.create"), false);
  assert.equal(hasPermission(permissions, "pos.access"), true);
  assert.equal(hasPermission(permissions, "staff.invite"), true);
  assert.equal(hasPermission(permissions, "staff.delete"), false);

  // Root wildcard is deliberately NOT honored (fail-closed); legacy `*` rows grant nothing.
  assert.equal(hasPermission(["*"], "anything.at.all"), false);
  assert.equal(hasPermission([], "orders.view"), false);
  assert.equal(hasPermission(null, "orders.view"), false);
});

test("findUnknownPermissions reports codes outside the catalogue", () => {
  assert.deepEqual(findUnknownPermissions(["orders.view"]), []);
  assert.deepEqual(findUnknownPermissions(["orders.view", "nope.bad"]), ["nope.bad"]);
  assert.deepEqual(findUnknownPermissions(null), []);
});

test("the catalogue is well formed", () => {
  assert.ok(PERMISSION_CATALOGUE.length >= 60, "expected at least 60 permission codes");

  const codes = PERMISSION_CATALOGUE.map((p) => p.code);
  assert.equal(new Set(codes).size, codes.length, "permission codes must be unique");

  for (const permission of PERMISSION_CATALOGUE) {
    assert.ok(permission.code.includes("."), `${permission.code} must be namespaced`);
    assert.ok(
      PERMISSION_MODULES.includes(permission.module),
      `${permission.code} has an unknown module`
    );
    assert.ok(permission.description && permission.description.length > 3);
  }

  for (const module of PERMISSION_MODULES) {
    const count = PERMISSION_CATALOGUE.filter((p) => p.module === module).length;
    assert.ok(count >= 5, `module ${module} should expose at least 5 permissions`);
  }

  assert.equal(PERMISSION_CODE_SET.size, PERMISSION_CATALOGUE.length);
});
