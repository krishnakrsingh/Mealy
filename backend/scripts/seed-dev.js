#!/usr/bin/env node
/**
 * Seed a development tenant.
 *
 * Before OPS-01 the demo data arrived by mounting `restropro_saas.sql` as the
 * MySQL init script. That dump also created the schema, so it could not be used
 * once `backend/migrations` became the only schema source. This script creates
 * the minimum an empty database needs to log in and take an order:
 *
 *   - one tenant + one admin user (admin / admin123 by default)
 *   - store_details, one outlet
 *   - three categories, one 5% GST row, six menu items
 *   - four tables
 *   - Cash / Card / UPI payment types
 *
 * It is idempotent: re-running resets the demo admin password and fills in
 * anything missing, without touching existing rows.
 *
 * Usage:
 *   node scripts/seed-dev.js
 *   node scripts/seed-dev.js --username owner --password 's3cret'
 *
 * The script refuses to run with NODE_ENV=production unless --force is passed,
 * so a known demo password cannot be planted in a real deployment by accident.
 */

"use strict";

const path = require("path");

// `src/config/index.js` snapshots process.env at require time.
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const bcrypt = require("bcryptjs");
const { withTransaction } = require("../src/db/pool");
const { CONFIG } = require("../src/config");
const { PLAN_FEATURES } = require("../src/services/permission.service");

const DEFAULTS = {
  tenantName: "Demo Restaurant",
  username: "admin",
  password: "admin123",
  adminName: "Demo Admin",
};

function parseArgs(argv) {
  const args = { ...DEFAULTS, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--tenant") { args.tenantName = value; i += 1; }
    else if (flag === "--username") { args.username = value; i += 1; }
    else if (flag === "--password") { args.password = value; i += 1; }
    else if (flag === "--name") { args.adminName = value; i += 1; }
    else if (flag === "--force") { args.force = true; }
    else throw new Error(`Unknown argument: ${flag}`);
  }
  return args;
}

async function ensureTenant(conn, name) {
  const [rows] = await conn.query("SELECT id FROM tenants WHERE name = ? LIMIT 1", [name]);
  if (rows.length) return rows[0].id;

  const [result] = await conn.query(
    "INSERT INTO tenants (name, is_active, hasTrial, isTrialPlan) VALUES (?, 1, 1, 1)",
    [name]
  );
  return result.insertId;
}

/**
 * The routes are plan-gated: a tenant without a plan that grants `POS` cannot
 * reach the register. Seed one all-features demo plan and point the tenant at
 * it so the demo environment behaves like a paid tenant.
 */
async function ensurePlan(conn, tenantId) {
  const productId = "demo-seed-full-access";
  const features = JSON.stringify(PLAN_FEATURES);

  const [rows] = await conn.query(
    "SELECT id FROM plans WHERE payment_gateway_product_id = ? LIMIT 1",
    [productId]
  );

  if (!rows.length) {
    await conn.query(
      `INSERT INTO plans
         (title, payment_gateway, payment_gateway_product_id, is_trial, trial_days, features, is_deleted)
       VALUES ('Demo Seed Full Access', 'demo', ?, 1, 36500, ?, 0)`,
      [productId, features]
    );
  }

  await conn.query(
    "UPDATE tenants SET payment_gateway_product_id = ? WHERE id = ? AND (payment_gateway_product_id IS NULL OR payment_gateway_product_id <> ?)",
    [productId, tenantId, productId]
  );
}

async function ensureAdmin(conn, tenantId, args) {
  const password = await bcrypt.hash(args.password, CONFIG.PASSWORD_SALT);
  await conn.query(
    `INSERT INTO users (username, password, name, role, tenant_id)
     VALUES (?, ?, ?, 'admin', ?)
     ON DUPLICATE KEY UPDATE password = VALUES(password), name = VALUES(name),
                             role = 'admin', tenant_id = VALUES(tenant_id)`,
    [args.username, password, args.adminName, tenantId]
  );
}

async function ensureStore(conn, tenantId, tenantName) {
  await conn.query(
    `INSERT INTO store_details (tenant_id, store_name, address, phone, email, currency)
     VALUES (?, ?, ?, ?, ?, 'INR')
     ON DUPLICATE KEY UPDATE store_name = VALUES(store_name)`,
    [tenantId, tenantName, "12 Demo Street", "9999999999", "demo@example.com"]
  );

  const [outlets] = await conn.query(
    "SELECT id FROM outlets WHERE tenant_id = ? LIMIT 1",
    [tenantId]
  );
  if (!outlets.length) {
    await conn.query(
      `INSERT INTO outlets (tenant_id, name, code, currency, timezone, is_default, is_active)
       VALUES (?, 'Main Outlet', 'MAIN', 'INR', 'Asia/Kolkata', 1, 1)`,
      [tenantId]
    );
  }
}

async function ensureMenu(conn, tenantId) {
  const [taxes] = await conn.query(
    "SELECT id FROM taxes WHERE tenant_id = ? LIMIT 1",
    [tenantId]
  );
  let taxId = taxes.length ? taxes[0].id : null;
  if (!taxId) {
    const [result] = await conn.query(
      "INSERT INTO taxes (title, rate, type, tenant_id) VALUES ('GST 5%', 5.00, 'exclusive', ?)",
      [tenantId]
    );
    taxId = result.insertId;
  }

  const menu = [
    ["Starters", [["Paneer Tikka", 260], ["Veg Spring Roll", 180]]],
    ["Mains", [["Dal Makhani", 280], ["Butter Chicken", 380]]],
    ["Drinks", [["Masala Chai", 60], ["Fresh Lime Soda", 90]]],
  ];

  for (const [categoryTitle, items] of menu) {
    let [categories] = await conn.query(
      "SELECT id FROM categories WHERE tenant_id = ? AND title = ? LIMIT 1",
      [tenantId, categoryTitle]
    );
    let categoryId;
    if (categories.length) {
      categoryId = categories[0].id;
    } else {
      const [result] = await conn.query(
        "INSERT INTO categories (title, tenant_id, is_enabled) VALUES (?, ?, 1)",
        [categoryTitle, tenantId]
      );
      categoryId = result.insertId;
    }

    for (const [title, price] of items) {
      const [existing] = await conn.query(
        "SELECT id FROM menu_items WHERE tenant_id = ? AND title = ? LIMIT 1",
        [tenantId, title]
      );
      if (!existing.length) {
        await conn.query(
          `INSERT INTO menu_items (title, price, net_price, tax_id, category, tenant_id, is_enabled, description)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
          [title, price, price, taxId, categoryId, tenantId, `${title} (demo)`]
        );
      }
    }
  }
}

async function ensureTables(conn, tenantId) {
  const [tables] = await conn.query(
    "SELECT id FROM store_tables WHERE tenant_id = ? LIMIT 1",
    [tenantId]
  );
  if (tables.length) return;

  for (let n = 1; n <= 4; n += 1) {
    await conn.query(
      "INSERT INTO store_tables (table_title, floor, seating_capacity, tenant_id) VALUES (?, 'Ground Floor', 4, ?)",
      [`T${n}`, tenantId]
    );
  }
}

async function ensurePaymentTypes(conn, tenantId) {
  /* The register reads `payment_types`; the authoritative checkout prices
     against `payment_methods`. Seed both and link them. */
  const types = [
    ["Cash", "cash"],
    ["Card", "card"],
    ["UPI", "upi"],
  ];

  for (const [title, methodType] of types) {
    let [existing] = await conn.query(
      "SELECT id FROM payment_types WHERE tenant_id = ? AND title = ? LIMIT 1",
      [tenantId, title]
    );
    let legacyId = existing[0]?.id;
    if (!legacyId) {
      const [result] = await conn.query(
        "INSERT INTO payment_types (title, is_active, tenant_id) VALUES (?, 1, ?)",
        [title, tenantId]
      );
      legacyId = result.insertId;
    }

    await conn.query(
      `INSERT INTO payment_methods
         (tenant_id, title, code, method_type, is_active, legacy_payment_type_id)
       VALUES (?, ?, ?, ?, 1, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), method_type = VALUES(method_type)`,
      [tenantId, title, `legacy-${legacyId}`, methodType, legacyId]
    );
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (process.env.NODE_ENV === "production" && !args.force) {
    throw new Error(
      "Refusing to seed demo credentials with NODE_ENV=production. Pass --force if this is really a demo database."
    );
  }

  const summary = await withTransaction(async (conn) => {
    const tenantId = await ensureTenant(conn, args.tenantName);
    await ensurePlan(conn, tenantId);
    await ensureAdmin(conn, tenantId, args);
    await ensureStore(conn, tenantId, args.tenantName);
    await ensureMenu(conn, tenantId);
    await ensureTables(conn, tenantId);
    await ensurePaymentTypes(conn, tenantId);
    return { tenantId };
  });

  // A staff user with no user_roles row resolves zero effective permissions
  // and lands on an empty dashboard. Seed the canonical roles and grant the
  // demo admin the owner role after the main transaction has committed
  // (role.service opens its own transaction).
  const { seedDefaultRoles } = require("../src/services/role.service");
  await seedDefaultRoles(summary.tenantId);
  await withTransaction(async (conn) => {
    const [ownerRole] = await conn.query(
      "SELECT id FROM roles WHERE tenant_id = ? AND slug = 'owner' LIMIT 1",
      [summary.tenantId]
    );
    if (!ownerRole[0]) {
      throw new Error("Owner role was not seeded for the development tenant");
    }
    await conn.query(
      `INSERT IGNORE INTO user_roles (username, role_id, tenant_id) VALUES (?, ?, ?)`,
      [args.username, ownerRole[0].id, summary.tenantId]
    );
  });

  console.log("Seeded development tenant.");
  console.log(`  tenant_id : ${summary.tenantId}`);
  console.log(`  username  : ${args.username}`);
  console.log(`  password  : ${args.password}`);
  console.log("");
  console.log("Change these credentials before exposing the environment.");
  process.exit(0);
}

main().catch((error) => {
  console.error(`Seed failed: ${error.message}`);
  process.exit(1);
});
