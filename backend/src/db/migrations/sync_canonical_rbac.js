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
const roleService = require("../../services/role.service");
const logger = require("../../utils/logger");

async function migrate() {
  const conn = await getMySqlPromiseConnection();
  try {
    /*
     * Single source of truth: the canonical system-role definitions and their
     * exact permission sets live in role.service.js (DEFAULT_ROLES). Delegate
     * to its seeding routine instead of maintaining a second, hand-written RBAC
     * definition here. seedDefaultRoles() reconciles each system role to the
     * exact canonical set (DELETE + INSERT), so previously added divergent /
     * over-privileged permissions are revoked instead of being left in place.
     */
    const [tenantRows] = await conn.query(
      "SELECT id AS tenant_id FROM tenants UNION SELECT DISTINCT tenant_id FROM roles WHERE tenant_id IS NOT NULL"
    );
    const tenantIds = tenantRows
      .map((row) => row.tenant_id)
      .filter((id) => id !== null && id !== undefined)
      .map(Number)
      .filter(Number.isFinite);

    logger.info(`[RBAC Sync] Reconciling canonical roles for ${tenantIds.length} tenant(s)...`);
    for (const tenantId of tenantIds) {
      await roleService.seedDefaultRoles(tenantId);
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

    logger.info("[RBAC Sync] Successfully reconciled all canonical roles and permissions.");
  } finally {
    conn.release();
  }
}

if (require.main === module) {
  migrate()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error("[RBAC Sync Error]", { message: err.message, stack: err.stack });
      process.exit(1);
    });
}

module.exports = { migrate };
