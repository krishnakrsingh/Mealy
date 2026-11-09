#!/usr/bin/env node
"use strict";

const mysql = require("mysql2/promise");

const DB_URL = process.env.DATABASE_URL || "mysql://root:12345678@localhost:3309/restropro_saas";

async function seed() {
  console.log("Connecting to MySQL database...");
  const conn = await mysql.createConnection(DB_URL);

  try {
    const tenants = [1, 2, 3];

    for (const tId of tenants) {
      console.log(`Seeding operational test data for Tenant ${tId}...`);

      // 1. Payment Types
      const paymentTypes = [
        ['Cash', 1, tId, 'cash', 'cash', 'cash', 1, 1],
        ['Credit/Debit Card', 1, tId, 'card', 'card', 'card', 1, 2],
        ['UPI / Instant Transfer', 1, tId, 'upi', 'upi', 'upi', 1, 3],
        ['Online / Razorpay', 1, tId, 'online', 'online', 'online', 1, 4],
      ];
      for (const pt of paymentTypes) {
        await conn.query(
          `INSERT INTO payment_types (title, is_active, tenant_id, icon, code, method_type, is_refundable, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE is_active = 1`,
          pt
        );
      }

      // 2. Customers
      const customers = [
        ['9876543210', 'Rahul Sharma', 'rahul.sharma@example.com', '1990-05-15', 'male', 1, tId, 'Regular lunch guest', 1, 12, 4500.00],
        ['9876543211', 'Priya Patel', 'priya.patel@example.com', '1995-08-22', 'female', 1, tId, 'Prefers window seating', 1, 8, 3200.00],
        ['9876543212', 'Amit Verma', 'amit.verma@example.com', '1988-11-03', 'male', 0, tId, 'Corporate accounts', 0, 4, 1800.00],
        ['9876543213', 'Sneha Reddy', 'sneha.reddy@example.com', '1992-02-18', 'female', 1, tId, 'VIP member', 1, 15, 6800.00],
        ['9876543214', 'Vikram Malhotra', 'vikram.m@example.com', '1985-09-30', 'male', 0, tId, 'Weekend regular', 0, 5, 2100.00],
      ];
      for (const c of customers) {
        await conn.query(
          `INSERT INTO customers (phone, name, email, birth_date, gender, is_member, tenant_id, notes, marketing_opt_in, total_visits, total_spend)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), is_member = VALUES(is_member)`,
          c
        );
      }

      // 3. Tables
      const tables = [
        ['Table 01', 'Ground Floor', 4, tId, 'available', 'rect', 50, 50, 100, 100, 'Main Hall'],
        ['Table 02', 'Ground Floor', 2, tId, 'available', 'circle', 200, 50, 80, 80, 'Main Hall'],
        ['Table 03', 'Ground Floor', 6, tId, 'available', 'rect', 350, 50, 140, 100, 'Main Hall'],
        ['Table 04', 'Terrace', 4, tId, 'available', 'round', 50, 200, 100, 100, 'Outdoor Garden'],
        ['VIP Booth 01', 'First Floor', 8, tId, 'available', 'rect', 250, 200, 180, 120, 'VIP Lounge'],
      ];
      for (const tbl of tables) {
        await conn.query(
          `INSERT INTO store_tables (table_title, floor, seating_capacity, tenant_id, status, shape, pos_x, pos_y, width, height, section)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE is_active = 1`,
          tbl
        );
      }

      // 4. Inventory items
      const inventory = [
        ['Organic Pizza Flour', 85.5000, 'kg', 15.0000, 'in', tId, 45.00, 42.00, 'High grade wheat flour'],
        ['Italian Mozzarella Cheese', 24.0000, 'kg', 8.0000, 'in', tId, 450.00, 440.00, 'Fresh block mozzarella'],
        ['Canned Tomato Puree', 42.0000, 'kg', 10.0000, 'in', tId, 95.00, 90.00, 'San Marzano plum tomatoes'],
        ['Extra Virgin Olive Oil', 18.5000, 'l', 5.0000, 'in', tId, 850.00, 800.00, 'Cold pressed 5L tins'],
        ['Arabica Coffee Beans', 14.0000, 'kg', 4.0000, 'in', tId, 950.00, 900.00, 'Medium dark roast'],
      ];
      for (const item of inventory) {
        await conn.query(
          `INSERT INTO inventory_items (title, quantity, unit, min_quantity_threshold, status, tenant_id, cost_price, last_purchase_price, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE quantity = VALUES(quantity)`,
          item
        );
      }

      // 5. Reservations
      const todayStr = new Date().toISOString().split('T')[0];
      const resv = [
        ['9876543210', `${todayStr} 19:30:00`, 1, 'confirmed', 'Anniversary dinner table requested', 4, tId, 'Rahul Sharma', 'rahul.sharma@example.com', todayStr, '19:30:00', 'phone'],
        ['9876543211', `${todayStr} 20:30:00`, 2, 'confirmed', 'Quiet table near window', 2, tId, 'Priya Patel', 'priya.patel@example.com', todayStr, '20:30:00', 'staff'],
        ['9876543213', `${todayStr} 21:00:00`, 3, 'pending', 'VIP reservation', 6, tId, 'Sneha Reddy', 'sneha.reddy@example.com', todayStr, '21:00:00', 'website'],
      ];
      for (const r of resv) {
        await conn.query(
          `INSERT INTO reservations (customer_id, date, table_id, status, notes, people_count, tenant_id, guest_name, guest_email, booking_date, booking_time, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          r
        );
      }
    }

    console.log("Operational mock data seeded successfully!");
  } catch (err) {
    console.error("Error seeding mock data:", err);
  } finally {
    await conn.end();
  }
}

seed();

