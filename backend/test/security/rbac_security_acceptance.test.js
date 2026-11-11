"use strict";

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env") });

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  isAllowedByPermissions,
  hasPermission,
  createPermissionResolver,
  mergePermissionSets,
} = require("../../src/services/permission.service");
const { PERMISSIONS } = require("../../src/config/permissions.config");

test("RBAC Security Acceptance: Least-Privilege & Boundary Enforcement", async (t) => {
  await t.test("Case 1: billing.view CANNOT access user administration", () => {
    const userPerms = [PERMISSIONS.BILLING_VIEW];
    
    // User admin requires users.view or users.manage
    const canViewUsers = isAllowedByPermissions(userPerms, [PERMISSIONS.USERS_VIEW]);
    const canManageUsers = isAllowedByPermissions(userPerms, [PERMISSIONS.USERS_MANAGE]);

    assert.equal(canViewUsers, false, "billing.view must NOT grant users.view");
    assert.equal(canManageUsers, false, "billing.view must NOT grant users.manage");
  });

  await t.test("Case 2: staff.attendance.view CANNOT configure payment gateways", () => {
    const userPerms = [PERMISSIONS.STAFF_ATTENDANCE_VIEW];

    const canManageGateways = isAllowedByPermissions(userPerms, [PERMISSIONS.GATEWAYS_MANAGE]);
    const canRotateCreds = isAllowedByPermissions(userPerms, [PERMISSIONS.GATEWAYS_CREDENTIALS_ROTATE]);

    assert.equal(canManageGateways, false, "staff.attendance.view must NOT grant gateways.manage");
    assert.equal(canRotateCreds, false, "staff.attendance.view must NOT grant gateways.credentials.rotate");
  });

  await t.test("Case 3: pos.access CANNOT void orders or close cash sessions", () => {
    const userPerms = [PERMISSIONS.POS_ACCESS, PERMISSIONS.POS_ORDER_CREATE];

    const canVoidOrder = isAllowedByPermissions(userPerms, [PERMISSIONS.ORDERS_VOID]);
    const canCloseCash = isAllowedByPermissions(userPerms, [PERMISSIONS.FINANCE_CASH_SESSION_CLOSE]);

    assert.equal(canVoidOrder, false, "pos.access must NOT permit voiding orders");
    assert.equal(canCloseCash, false, "pos.access must NOT permit closing cash sessions without finance grant");
  });

  await t.test("Case 4: inventory.view CANNOT write off inventory / record wastage", () => {
    const userPerms = [PERMISSIONS.INVENTORY_VIEW];

    const canRecordWastage = isAllowedByPermissions(userPerms, [PERMISSIONS.INVENTORY_WASTAGE_RECORD]);
    const canAdjustStock = isAllowedByPermissions(userPerms, [PERMISSIONS.INVENTORY_STOCK_ADJUST]);

    assert.equal(canRecordWastage, false, "inventory.view must NOT allow recording inventory wastage");
    assert.equal(canAdjustStock, false, "inventory.view must NOT allow adjusting stock levels");
  });

  await t.test("Case 5: reports.sales CANNOT access payroll reports or staff financials", () => {
    const userPerms = [PERMISSIONS.REPORTS_SALES];

    const canViewStaffReports = isAllowedByPermissions(userPerms, [PERMISSIONS.REPORTS_STAFF]);
    const canViewFinanceReports = isAllowedByPermissions(userPerms, [PERMISSIONS.REPORTS_FINANCE]);

    assert.equal(canViewStaffReports, false, "reports.sales must NOT permit viewing staff payroll reports");
    assert.equal(canViewFinanceReports, false, "reports.sales must NOT permit viewing financial balance reports");
  });

  await t.test("Case 6: Read permissions NEVER imply write/delete permissions", () => {
    const readOnlyPerms = [
      PERMISSIONS.STAFF_VIEW,
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.INVENTORY_VIEW,
    ];

    assert.equal(isAllowedByPermissions(readOnlyPerms, [PERMISSIONS.STAFF_CREATE]), false);
    assert.equal(isAllowedByPermissions(readOnlyPerms, [PERMISSIONS.CUSTOMERS_DELETE]), false);
    assert.equal(isAllowedByPermissions(readOnlyPerms, [PERMISSIONS.ORDERS_CANCEL]), false);
    assert.equal(isAllowedByPermissions(readOnlyPerms, [PERMISSIONS.INVENTORY_ITEMS_MANAGE]), false);
  });

  await t.test("Case 7: Cross-tenant privilege escalation is strictly blocked", async () => {
    const tenant1Roles = { "admin@tenant1.test": ["*"] };
    const tenant2Roles = { "attacker@tenant2.test": ["pos.access"] };

    const resolver = createPermissionResolver({
      loadRolePermissions: async (username, tenantId) => {
        if (Number(tenantId) === 1) return tenant1Roles[username] || [];
        if (Number(tenantId) === 2) return tenant2Roles[username] || [];
        return [];
      },
      loadUserPermissions: async () => [],
    });

    const tenant1AdminPerms = await resolver.getEffectivePermissions("admin@tenant1.test", 1);
    const tenant2AttackerPerms = await resolver.getEffectivePermissions("attacker@tenant2.test", 2);
    // Attacker attempts to resolve privileges under Tenant 1 context
    const crossTenantAttempt = await resolver.getEffectivePermissions("attacker@tenant2.test", 1);

    assert.ok(tenant1AdminPerms.includes("*"), "Tenant 1 admin must have superadmin wildcard");
    assert.deepEqual(tenant2AttackerPerms, ["pos.access"], "Tenant 2 attacker only has pos.access");
    assert.deepEqual(crossTenantAttempt, [], "Cross-tenant context resolution yields zero permissions");
  });

  await t.test("Case 8: Immediate revocation & cache invalidation take effect instantly", async () => {
    let mockUserGrants = ["orders.view", "orders.cancel"];

    const resolver = createPermissionResolver({
      loadRolePermissions: async () => [],
      loadUserPermissions: async () => mockUserGrants,
      ttlMs: 60000,
    });

    // 1. Initial resolution (cached)
    let perms = await resolver.getEffectivePermissions("user1@demo.test", 100);
    assert.equal(isAllowedByPermissions(perms, ["orders.cancel"]), true);

    // 2. Revoke orders.cancel from user
    mockUserGrants = ["orders.view"];
    resolver.invalidate("user1@demo.test", 100);

    // 3. Next resolution must reflect revocation immediately
    perms = await resolver.getEffectivePermissions("user1@demo.test", 100);
    assert.equal(isAllowedByPermissions(perms, ["orders.cancel"]), false, "Revoked permission must immediately deny");
    assert.equal(isAllowedByPermissions(perms, ["orders.view"]), true, "Retained permission remains valid");
  });

  await t.test("Wildcard Security: Wildcards are never implicitly synthesized", () => {
    // Unrelated grants do not synthesize module wildcards
    const perms = ["pos.order.create", "kitchen.view", "inventory.view"];
    assert.equal(hasPermission(perms, "*"), false, "Root wildcard must never synthesize");
    assert.equal(hasPermission(perms, "pos.*"), false, "Module wildcard must never synthesize from leaf grant");
    assert.equal(isAllowedByPermissions(perms, ["pos.order.cancel"]), false, "Leaf grant must not satisfy sister action");
  });

  await t.test("AND / ALL Semantics: Evaluates strictly when mode is ALL", () => {
    const userPerms = ["reports.view", "reports.sales"];
    
    // Satisfies ANY mode
    assert.equal(
      isAllowedByPermissions(userPerms, ["reports.view", "reports.finance"], { mode: "ANY" }),
      true,
      "ANY mode passes if at least one permission matches"
    );

    // Fails ALL mode
    assert.equal(
      isAllowedByPermissions(userPerms, ["reports.view", "reports.finance"], { mode: "ALL" }),
      false,
      "ALL mode fails when any permission is missing"
    );
  });

  await t.test("Platform Security: Tenant administrators cannot escalate privileges or create global entities", async () => {
    const roleService = require("../../src/services/role.service");
    const permissionService = require("../../src/services/permission.service");

    // 1. Cannot create role without tenant_id (global role)
    await assert.rejects(
      async () => {
        await roleService.createRole(null, { name: "Global Admin", slug: "global_admin" });
      },
      (err) => err.code === "TENANT_REQUIRED",
      "Must reject role creation when tenant_id is NULL"
    );

    // 2. Cannot assign root '*' wildcard in role creation
    await assert.rejects(
      async () => {
        await roleService.createRole(1, {
          name: "Attacker Role",
          slug: "attacker_role",
          permissionCodes: ["*"],
        });
      },
      (err) => err.code === "ROOT_WILDCARD_PROHIBITED",
      "Must reject role creation containing root '*' wildcard"
    );

    // 3. Cannot assign root '*' wildcard in direct user permission grants
    await assert.rejects(
      async () => {
        await permissionService.grantUserPermissions(1, "user@tenant1.test", ["*"]);
      },
      (err) => err.code === "ROOT_WILDCARD_PROHIBITED",
      "Must reject direct user permission grants containing root '*' wildcard"
    );

    // 4. Cannot grant permissions with NULL tenant_id
    await assert.rejects(
      async () => {
        await permissionService.grantUserPermissions(null, "user@tenant1.test", ["pos.access"]);
      },
      (err) => err.code === "TENANT_REQUIRED",
      "Must reject user permission grants when tenant_id is NULL"
    );
  });
});
