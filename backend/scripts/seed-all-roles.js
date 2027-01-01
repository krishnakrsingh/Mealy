#!/usr/bin/env node
"use strict";

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const bcrypt = require("bcryptjs");
const mysql = require("mysql2/promise");
const { DEFAULT_ROLES, seedDefaultRoles } = require("../src/services/role.service");
const { PLAN_FEATURES } = require("../src/services/permission.service");

const DB_URL =
  process.env.DATABASE_URL ||
  "mysql://root:12345678@localhost:3309/mealy";

// Plan entitlements are the canonical feature names, not the removed legacy
// `SCOPES` export from user.config.js. Permission codes are seeded separately
// by seedDefaultRoles() below.
const ALL_PLAN_FEATURES = PLAN_FEATURES.slice();
const ALL_SCOPES_STR = ALL_PLAN_FEATURES.join(",");

const DEMO_PASSWORD = "Admin@123";

const FORCE = process.argv.includes("--force");

async function main() {
  if (process.env.NODE_ENV === "production" && !FORCE) {
    throw new Error(
      "Refusing to seed demo credentials with NODE_ENV=production. " +
      "Pass --force if this is really a disposable demo database."
    );
  }
  console.log("Connecting to database at:", DB_URL.replace(/:[^:@]+@/, ":****@"));
  const conn = await mysql.createConnection(DB_URL);

  try {
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

    // 1. Ensure Tenant 1
    const [tenants] = await conn.query("SELECT id FROM tenants WHERE id = 1 LIMIT 1");
    let tenantId = 1;
    if (!tenants.length) {
      const [res] = await conn.query(
        "INSERT INTO tenants (id, name, is_active, hasTrial, isTrialPlan) VALUES (1, 'Demo Restaurant', 1, 0, 0) ON DUPLICATE KEY UPDATE name = VALUES(name)"
      );
      tenantId = 1;
    }

    // 2. Ensure Plan & Tenant Association
    const productId = "demo-seed-full-access";
    await conn.query(
      `INSERT INTO plans (id, title, payment_gateway, payment_gateway_product_id, is_trial, trial_days, features, is_deleted)
       VALUES (1, 'Demo Enterprise Full Access', 'demo', ?, 0, 0, ?, 0)
       ON DUPLICATE KEY UPDATE features = VALUES(features)`,
      [productId, JSON.stringify(ALL_PLAN_FEATURES)]
    );
    await conn.query(
      "UPDATE tenants SET payment_gateway_product_id = ? WHERE id = ?",
      [productId, tenantId]
    );

    // 3. Ensure Store Details & Outlet
    await conn.query(
      `INSERT INTO store_details (tenant_id, store_name, address, phone, email, currency)
       VALUES (?, 'Demo Bistro', '12 Demo Street', '9999999999', 'hello@demo.test', 'INR')
       ON DUPLICATE KEY UPDATE store_name = VALUES(store_name)`,
      [tenantId]
    );

    const [outlets] = await conn.query("SELECT id FROM outlets WHERE tenant_id = ? LIMIT 1", [tenantId]);
    if (!outlets.length) {
      await conn.query(
        `INSERT INTO outlets (tenant_id, name, code, currency, timezone, is_default, is_active)
         VALUES (?, 'Main Outlet', 'MAIN', 'INR', 'Asia/Kolkata', 1, 1)`,
        [tenantId]
      );
    }

    // 4. Seed SuperAdmin into superadmins table
    await conn.query(
      `INSERT INTO superadmins (email, password, name)
       VALUES ('superadmin@mealy.example', ?, 'Platform Super Admin')
       ON DUPLICATE KEY UPDATE password = VALUES(password), name = VALUES(name)`,
      [passwordHash]
    );
    console.log("Seeded SuperAdmin: superadmin@mealy.example / " + DEMO_PASSWORD);

    // 5. Seed Roles in roles table & get their IDs
    const roleIdMap = {};
    for (const def of DEFAULT_ROLES) {
      const [existing] = await conn.query(
        "SELECT id FROM roles WHERE tenant_id = ? AND slug = ? LIMIT 1",
        [tenantId, def.slug]
      );
      let roleId;
      if (existing.length) {
        roleId = existing[0].id;
        await conn.query(
          "UPDATE roles SET name = ?, description = ?, level = ?, is_system = 1, is_active = 1 WHERE id = ?",
          [def.name, def.description, def.level, roleId]
        );
      } else {
        const [res] = await conn.query(
          "INSERT INTO roles (tenant_id, name, slug, description, level, is_system, is_active) VALUES (?, ?, ?, ?, ?, 1, 1)",
          [tenantId, def.name, def.slug, def.description, def.level]
        );
        roleId = res.insertId;
      }
      roleIdMap[def.slug] = roleId;
    }
    console.log("System roles verified:", Object.keys(roleIdMap).join(", "));

    // 6. Define Demo Users for all roles
    const usersToSeed = [
      {
        username: "admin",
        email: "admin@demo.test",
        name: "Demo Admin",
        role: "admin",
        roleSlug: "owner",
        scope: ALL_SCOPES_STR,
        designation: "Restaurant Owner",
      },
      {
        username: "owner@demo.test",
        email: "owner@demo.test",
        name: "Demo Owner",
        role: "admin",
        roleSlug: "owner",
        scope: ALL_SCOPES_STR,
        designation: "Restaurant Owner",
      },
      {
        username: "admin@demo.test",
        email: "admin@demo.test",
        name: "Demo Admin",
        role: "admin",
        roleSlug: "owner",
        scope: ALL_SCOPES_STR,
        designation: "Restaurant Owner",
      },
      {
        username: "manager@demo.test",
        email: "manager@demo.test",
        name: "Demo Manager",
        role: "user",
        roleSlug: "manager",
        scope: DEFAULT_ROLES.find(r => r.slug === "manager").legacyScopes.join(","),
        designation: "Operations Manager",
      },
      {
        username: "cashier@demo.test",
        email: "cashier@demo.test",
        name: "Demo Cashier",
        role: "user",
        roleSlug: "cashier",
        scope: DEFAULT_ROLES.find(r => r.slug === "cashier").legacyScopes.join(","),
        designation: "Cashier",
      },
      {
        username: "waiter@demo.test",
        email: "waiter@demo.test",
        name: "Demo Waiter",
        role: "user",
        roleSlug: "waiter",
        scope: DEFAULT_ROLES.find(r => r.slug === "waiter").legacyScopes.join(","),
        designation: "Floor Waiter",
      },
      {
        username: "chef@demo.test",
        email: "chef@demo.test",
        name: "Demo Chef",
        role: "user",
        roleSlug: "chef",
        scope: DEFAULT_ROLES.find(r => r.slug === "chef").legacyScopes.join(","),
        designation: "Head Chef",
      },
      {
        username: "accountant@demo.test",
        email: "accountant@demo.test",
        name: "Demo Accountant",
        role: "user",
        roleSlug: "accountant",
        scope: DEFAULT_ROLES.find(r => r.slug === "accountant").legacyScopes.join(","),
        designation: "Finance Accountant",
      },
      {
        username: "storemanager@demo.test",
        email: "storemanager@demo.test",
        name: "Demo Store Manager",
        role: "user",
        roleSlug: "store_manager",
        scope: DEFAULT_ROLES.find(r => r.slug === "store_manager").legacyScopes.join(","),
        designation: "Store Manager",
      },
    ];

    for (const u of usersToSeed) {
      await conn.query(
        `INSERT INTO users (username, password, name, role, photo, designation, phone, email, tenant_id)
         VALUES (?, ?, ?, ?, NULL, ?, '9999999999', ?, ?)
         ON DUPLICATE KEY UPDATE password = VALUES(password), name = VALUES(name), role = VALUES(role),
                                 designation = VALUES(designation), email = VALUES(email),
                                 tenant_id = VALUES(tenant_id)`,
        [u.username, passwordHash, u.name, u.role, u.designation, u.email, tenantId]
      );

      const roleId = roleIdMap[u.roleSlug];
      if (roleId) {
        await conn.query(
          `INSERT INTO user_roles (username, role_id, tenant_id)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE tenant_id = VALUES(tenant_id)`,
          [u.username, roleId, tenantId]
        );
      }
      console.log(`Seeded user: ${u.username} (${u.designation}) / ${DEMO_PASSWORD}`);
    }

    // 6b. A role assignment without role_permissions resolves to ZERO
    // effective permissions: every demo user then lands on an empty profile
    // page and every API call 403s. Reconcile the canonical permission sets
    // for all system roles (idempotent, transactional inside role.service).
    await seedDefaultRoles(tenantId);
    console.log("System roles reconciled with canonical permissions");

    // 7. Ensure Tax & Menu Categories & Dishes
    const [taxes] = await conn.query("SELECT id FROM taxes WHERE tenant_id = ? LIMIT 1", [tenantId]);
    let taxId = taxes.length ? taxes[0].id : null;
    if (!taxId) {
      const [res] = await conn.query(
        "INSERT INTO taxes (title, rate, type, tenant_id) VALUES ('GST 5%', 5.00, 'exclusive', ?)",
        [tenantId]
      );
      taxId = res.insertId;
    }

    const categories = [
      ["Starters", [["Paneer Tikka", 260], ["Garlic Bread", 180], ["Veg Spring Roll", 190]]],
      ["Mains", [["Dal Makhani", 280], ["Butter Chicken", 380], ["Margherita Pizza", 320]]],
      ["Drinks", [["Masala Chai", 60], ["Fresh Lime Soda", 90], ["Cold Coffee", 140]]],
      ["Desserts", [["Gulab Jamun", 110], ["Chocolate Brownie", 160]]],
    ];

    for (const [catName, items] of categories) {
      let [catRows] = await conn.query("SELECT id FROM categories WHERE tenant_id = ? AND title = ? LIMIT 1", [tenantId, catName]);
      let catId;
      if (catRows.length) {
        catId = catRows[0].id;
      } else {
        const [res] = await conn.query("INSERT INTO categories (title, tenant_id, is_enabled) VALUES (?, ?, 1)", [catName, tenantId]);
        catId = res.insertId;
      }

      for (const [title, price] of items) {
        const [itemRows] = await conn.query("SELECT id FROM menu_items WHERE tenant_id = ? AND title = ? LIMIT 1", [tenantId, title]);
        if (!itemRows.length) {
          await conn.query(
            "INSERT INTO menu_items (title, price, net_price, tax_id, category, tenant_id, is_enabled, description) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
            [title, price, price, taxId, catId, tenantId, `${title} - Fresh & Delicious`]
          );
        }
      }
    }

    // 8. Ensure Tables
    const [tables] = await conn.query("SELECT id FROM store_tables WHERE tenant_id = ? LIMIT 1", [tenantId]);
    if (!tables.length) {
      const demoTables = [
        ["T1", "Ground Floor", 2],
        ["T2", "Ground Floor", 4],
        ["T3", "Ground Floor", 4],
        ["T4", "First Floor", 6],
        ["T5", "Rooftop Lounge", 8],
      ];
      for (const [title, floor, cap] of demoTables) {
        await conn.query(
          "INSERT INTO store_tables (table_title, floor, seating_capacity, tenant_id) VALUES (?, ?, ?, ?)",
          [title, floor, cap, tenantId]
        );
      }
    }

    // 9. Payment types
    const [pt] = await conn.query("SELECT id FROM payment_types WHERE tenant_id = ? LIMIT 1", [tenantId]);
    if (!pt.length) {
      await conn.query("INSERT INTO payment_types (title, is_active, tenant_id) VALUES ('Cash', 1, ?)", [tenantId]);
      await conn.query("INSERT INTO payment_types (title, is_active, tenant_id) VALUES ('Card', 1, ?)", [tenantId]);
      await conn.query("INSERT INTO payment_types (title, is_active, tenant_id) VALUES ('UPI', 1, ?)", [tenantId]);
    }

    console.log("\nAll roles, menus, tables, and credentials successfully seeded!");
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error("Seeding failed:", err);
  process.exit(1);
});

