/**
 * Database Migration: Sync Canonical RBAC Permissions & Roles.
 *
 * 1. Seeds all canonical permissions from PERMISSION_CATALOGUE into `permissions`.
 * 2. Ensures the `Owner` role across all tenants has all permissions.
 * 3. Ensures all tenant `admin` users have their `user_roles` mapped to the `Owner` role.
 * 4. Ensures `Manager`, `Cashier`, `Waiter`, `Chef`, `Accountant`, and `Store Manager`
 *    roles are updated with their canonical permissions.
 */

"use strict";

require("dotenv").config({ path: require("path").join(__dirname, "../../../.env") });
const { getMySqlPromiseConnection } = require("../../config/mysql.db");
const { PERMISSION_CATALOGUE } = require("../../config/permissions.config");

async function migrate() {
  const conn = await getMySqlPromiseConnection();
  try {
    console.log(`[RBAC Sync] Seeding ${PERMISSION_CATALOGUE.length} canonical permissions...`);

    for (const p of PERMISSION_CATALOGUE) {
      await conn.query(
        `INSERT INTO permissions (code, module, description, is_active)
         VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE module = VALUES(module), description = VALUES(description), is_active = 1`,
        [p.code, p.module, p.description]
      );
    }

    const [allPerms] = await conn.query("SELECT id, code FROM permissions");
    const permMap = new Map(allPerms.map((p) => [p.code, p.id]));
    console.log(`[RBAC Sync] Total canonical permissions in DB: ${allPerms.length}`);

    // Map system roles and their canonical permission selectors
    const [roles] = await conn.query("SELECT id, slug, tenant_id FROM roles");
    console.log(`[RBAC Sync] Found ${roles.length} total roles across all tenants.`);

    for (const role of roles) {
      let roleCodes = [];
      switch (role.slug) {
        case "owner":
          // Owner holds all canonical permissions
          roleCodes = allPerms.map((p) => p.code);
          break;
        case "manager":
          roleCodes = allPerms
            .map((p) => p.code)
            .filter((c) =>
              c.startsWith("pos.") ||
              c.startsWith("orders.") ||
              c.startsWith("kitchen.") ||
              c.startsWith("inventory.") ||
              c.startsWith("reports.") ||
              c.startsWith("customers.") ||
              c.startsWith("reservations.") ||
              c.startsWith("feedback.") ||
              c.startsWith("notifications.") ||
              c === "dashboard.view" ||
              c === "billing.view" ||
              c === "billing.discounts.manage" ||
              c === "billing.day_close.execute" ||
              c.startsWith("staff.") ||
              c === "finance.view" ||
              c === "finance.payments.view" ||
              c === "finance.cash_session.view" ||
              c.startsWith("settings.")
            );
          break;
        case "cashier":
          roleCodes = [
            "pos.access",
            "pos.order.create",
            "pos.discount.apply",
            "pos.table.manage",
            "pos.held_orders.manage",
            "pos.cash_session.manage",
            "orders.view",
            "orders.create",
            "orders.update",
            "orders.reprint",
            "orders.hold",
            "orders.split_bill",
            "customers.view",
            "customers.create",
            "finance.payments.view",
            "dashboard.view",
            "notifications.view",
          ];
          break;
        case "waiter":
          roleCodes = [
            "pos.access",
            "pos.order.create",
            "pos.table.manage",
            "orders.view",
            "orders.create",
            "orders.update",
            "orders.hold",
            "orders.transfer",
            "customers.view",
            "customers.create",
            "kitchen.kot.view",
            "reservations.view",
            "reservations.manage",
            "notifications.view",
          ];
          break;
        case "chef":
          roleCodes = allPerms
            .map((p) => p.code)
            .filter((c) => c.startsWith("kitchen.") || c === "orders.view" || c === "inventory.view" || c === "notifications.view");
          break;
        case "accountant":
          roleCodes = allPerms
            .map((p) => p.code)
            .filter(
              (c) =>
                c.startsWith("finance.") ||
                c.startsWith("accounting.") ||
                c.startsWith("reports.") ||
                c === "orders.view" ||
                c === "orders.view_all" ||
                c === "inventory.view" ||
                c === "customers.view" ||
                c === "dashboard.view" ||
                c === "staff.payroll.view" ||
                c === "staff.payroll.manage" ||
                c === "notifications.view"
            );
          break;
        case "store_manager":
          roleCodes = allPerms
            .map((p) => p.code)
            .filter(
              (c) =>
                c.startsWith("inventory.") ||
                c === "pos.access" ||
                c === "pos.order.create" ||
                c === "pos.table.manage" ||
                c === "orders.view" ||
                c === "orders.create" ||
                c === "kitchen.kot.view" ||
                c === "customers.view" ||
                c === "customers.create" ||
                c === "reports.inventory" ||
                c === "reports.sales" ||
                c === "staff.view" ||
                c === "staff.attendance.view" ||
                c === "staff.attendance.manage" ||
                c === "staff.shifts.manage" ||
                c === "reservations.view" ||
                c === "reservations.manage" ||
                c === "dashboard.view" ||
                c === "notifications.view"
            );
          break;
        default:
          break;
      }

      if (roleCodes.length > 0) {
        for (const code of roleCodes) {
          const permId = permMap.get(code);
          if (permId) {
            await conn.query(
              "INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)",
              [role.id, permId]
            );
          }
        }
      }
    }

    // Ensure all users with role 'admin' in `users` are assigned to the tenant's 'owner' role
    const [adminUsers] = await conn.query("SELECT username, tenant_id FROM users WHERE role = 'admin'");
    for (const u of adminUsers) {
      const [ownerRole] = await conn.query(
        "SELECT id FROM roles WHERE tenant_id = ? AND slug = 'owner' LIMIT 1",
        [u.tenant_id]
      );
      if (ownerRole && ownerRole[0]) {
        await conn.query(
          "INSERT IGNORE INTO user_roles (username, role_id, tenant_id) VALUES (?, ?, ?)",
          [u.username, ownerRole[0].id, u.tenant_id]
        );
      }
    }

    console.log("[RBAC Sync] Successfully synchronized all canonical roles and permissions.");
  } finally {
    conn.release();
  }
}

if (require.main === module) {
  migrate()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[RBAC Sync Error]", err);
      process.exit(1);
    });
}

module.exports = { migrate };
