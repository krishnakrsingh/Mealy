/**
 * MySQL-backed workflow assertions for POS modules that the in-memory stub
 * cannot persist: discounts, refunds, supplier purchasing and payroll.
 *
 * Opt-in (PARITY_TEST_DATABASE_URL). Creates and drops its OWN scratch
 * database; no existing data is touched. Runs the REAL services.
 */

"use strict";

const test = require("node:test");
const path = require("path");
const { spawnSync } = require("child_process");
const mysql = require("mysql2/promise");
const { URL } = require("url");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const DB_URL = process.env.PARITY_TEST_DATABASE_URL || null;

if (!DB_URL) {
  test("pos module transitions skipped (set PARITY_TEST_DATABASE_URL)", { skip: true }, () => {});
} else {
  test("discounts, refunds, purchasing and payroll persist correct state", async () => {
    const url = new URL(DB_URL);
    const DB_NAME = `restropro_modules_${process.pid}`;
    const scratchUrl = `mysql://${url.username}:${url.password}@${url.hostname}:${url.port || 3306}/${DB_NAME}`;
    process.env.DATABASE_URL = scratchUrl;
    process.env.DB_SSL_MODE = "require";

    const root = () =>
      mysql.createConnection({
        host: url.hostname,
        port: Number(url.port || 3306),
        user: url.username,
        password: url.password,
        multipleStatements: true,
      });

    async function sql(query, params = []) {
      const conn = await root();
      try {
        await conn.query(`USE \`${DB_NAME}\``);
        const [rows] = await conn.query(query, params);
        return rows;
      } finally {
        await conn.end();
      }
    }

    function run(script, args = []) {
      const result = spawnSync(process.execPath, [path.join(BACKEND_ROOT, script), ...args], {
        cwd: BACKEND_ROOT,
        env: { ...process.env, DATABASE_URL: scratchUrl },
        encoding: "utf8",
        timeout: 300_000,
      });
      if (result.status !== 0) throw new Error(`${script} failed: ${result.stdout}\n${result.stderr}`);
    }

    const log = (message) => console.log("MODULES PARITY:", message);
    let created = false;
    try {
      const conn = await root();
      try {
        await conn.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
        await conn.query(`CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
        created = true;
      } finally {
        await conn.end();
      }
      run("src/db/migrate.js");
      run("scripts/seed-dev.js", ["--tenant", `Modules ${Date.now()}`]);

      const [tenant] = await sql("SELECT id FROM tenants ORDER BY id DESC LIMIT 1");
      const tenantId = tenant.id;
      const [paymentMethod] = await sql(
        "SELECT id FROM payment_methods WHERE tenant_id = ? AND method_type = 'card' LIMIT 1",
        [tenantId]
      );
      const [menuItem] = await sql("SELECT id FROM menu_items WHERE tenant_id = ? ORDER BY id LIMIT 1", [tenantId]);
      const inventory = require(path.join(BACKEND_ROOT, "src/services/inventory.service.js"));
      const inventoryItemId = await inventory.addInventoryItemDB(
        "Parity Purchase Item",
        0,
        "pc",
        0,
        tenantId,
        "admin",
        { cost_price: 1 }
      );
      const ctx = { username: "admin", role: "admin" };

      const pos = require(path.join(BACKEND_ROOT, "src/services/pos.service.js"));
      const discounts = require(path.join(BACKEND_ROOT, "src/services/discount.service.js"));
      const refunds = require(path.join(BACKEND_ROOT, "src/services/refund.service.js"));
      const vendors = require(path.join(BACKEND_ROOT, "src/services/vendor.service.js"));
      const purchases = require(path.join(BACKEND_ROOT, "src/services/purchase.service.js"));
      const payroll = require(path.join(BACKEND_ROOT, "src/services/payroll.service.js"));

      // --- checkout: one real sale used by discount + refund assertions ---
      const checkout = await pos.createPosCheckoutDB(tenantId, {
        cart: [{ id: menuItem.id, quantity: 2 }],
        payments: [{ payment_method_id: paymentMethod.id }],
        order_type: "dine_in",
        source: "pos",
        username: "admin",
        client_request_id: `modules-parity-${process.pid}`,
      });
      if (!checkout.orderId) throw new Error(`checkout failed: ${JSON.stringify(checkout)}`);
      log(`checkout order ${checkout.orderId}, invoice ${checkout.invoiceId}`);

      // --- discounts: create -> apply -> remove restores the money ---
      const discount = await discounts.saveDiscountDB(
        tenantId,
        {
          name: "Parity 10 percent",
          type: "percentage",
          value: 10,
          scope: "order",
          application: "manual",
          stacking_mode: "allow",
          requires_approval: false,
          is_active: true,
        },
        "admin"
      );
      const discountId = discount?.id || (await sql("SELECT id FROM discounts WHERE tenant_id = ? ORDER BY id DESC LIMIT 1", [tenantId]))[0].id;
      const beforeDiscount = (await sql("SELECT discount_total FROM orders WHERE id = ?", [checkout.orderId]))[0];
      const applied = await discounts.applyDiscountsToOrderDB(tenantId, checkout.orderId, {
        discount_ids: [Number(discountId)],
        is_manager: true,
        username: "admin",
      });
      if (!applied.persisted.length) throw new Error(`discount not applied: ${JSON.stringify(applied.evaluation)}`);
      const afterApply = (await sql("SELECT discount_total FROM orders WHERE id = ?", [checkout.orderId]))[0];
      if (Number(afterApply.discount_total) <= Number(beforeDiscount.discount_total || 0)) {
        throw new Error("applied discount did not increase orders.discount_total");
      }
      const appliedRow = await sql("SELECT id FROM order_discounts WHERE order_id = ? ORDER BY id DESC LIMIT 1", [checkout.orderId]);
      await discounts.removeOrderDiscountDB(tenantId, appliedRow[0].id, "admin");
      const afterRemove = (await sql("SELECT discount_total FROM orders WHERE id = ?", [checkout.orderId]))[0];
      if (Number(afterRemove.discount_total) !== Number(beforeDiscount.discount_total || 0)) {
        throw new Error("removing the discount did not restore orders.discount_total");
      }
      log("discount apply/remove round trip PASS");

      // --- refunds: request -> approve -> complete ---
      const [payment] = await sql(
        "SELECT id, amount FROM payments WHERE tenant_id = ? AND invoice_id = ? ORDER BY id DESC LIMIT 1",
        [tenantId, checkout.invoiceId]
      );
      if (!payment) throw new Error("checkout payment row missing");
      const refundAmount = Math.min(100, Math.round(Number(payment.amount) * 100));
      const requested = await refunds.requestRefundDB(tenantId, payment.id, {
        amount_minor: refundAmount,
        reason: "parity refund",
        username: "admin",
        client_request_id: `refund-parity-${process.pid}`,
      });
      const refundId = requested.refund.id;
      await refunds.approveRefundDB(tenantId, refundId, { username: "admin" });
      await refunds.completeRefundDB(tenantId, refundId, { username: "admin" });

      const [refunded] = await sql("SELECT status FROM payment_refunds WHERE id = ?", [refundId]);
      const [paymentAfter] = await sql("SELECT refunded_amount, status FROM payments WHERE id = ?", [payment.id]);
      if (refunded.status !== "completed") throw new Error(`refund status is ${refunded.status}`);
      if (Number(paymentAfter.refunded_amount) * 100 !== refundAmount) {
        throw new Error(`payment refunded_amount mismatch: ${paymentAfter.refunded_amount}`);
      }
      const [creditNote] = await sql(
        "SELECT id, is_credit_note, total FROM invoices WHERE tenant_id = ? AND parent_invoice_id = ? LIMIT 1",
        [tenantId, checkout.invoiceId]
      );
      if (!creditNote || Number(creditNote.is_credit_note) !== 1) {
        throw new Error("credit note invoice missing after refund");
      }
      log("refund request/approve/complete + credit note PASS");

      // --- supplier purchasing: supplier -> PO -> receive raises stock ---
      const supplierId = await vendors.addVendorDB({ name: "Parity Supplier" }, tenantId, "admin");
      const stockBefore = Number((await sql("SELECT quantity FROM inventory_items WHERE id = ?", [inventoryItemId]))[0].quantity);
      const po = await purchases.createPurchaseOrderDB(
        {
          supplier_id: supplierId,
          items: [{ inventory_item_id: inventoryItemId, quantity: 5, unit_price: 2, tax_rate: 0 }],
        },
        tenantId,
        "admin"
      );
      await purchases.transitionPurchaseOrderDB(tenantId, po.id, "pending_approval", ctx);
      await purchases.transitionPurchaseOrderDB(tenantId, po.id, "approved", ctx);
      await purchases.transitionPurchaseOrderDB(tenantId, po.id, "ordered", ctx);
      const [poItem] = await sql("SELECT id FROM purchase_order_items WHERE purchase_order_id = ?", [po.id]);
      await purchases.receivePurchaseOrderDB(
        tenantId,
        po.id,
        {
          items: [
            {
              purchase_order_item_id: poItem.id,
              inventory_item_id: inventoryItemId,
              quantity: 5,
              unit_price: 2,
              tax_rate: 0,
            },
          ],
        },
        "admin"
      );
      const stockAfter = Number((await sql("SELECT quantity FROM inventory_items WHERE id = ?", [inventoryItemId]))[0].quantity);
      if (stockAfter !== stockBefore + 5) {
        throw new Error(`goods receipt did not raise stock: ${stockBefore} -> ${stockAfter}`);
      }
      const [poAfter] = await sql("SELECT status FROM purchase_orders WHERE id = ?", [po.id]);
      log(`purchase order received (${poAfter.status}), stock ${stockBefore} -> ${stockAfter}`);

      // --- payroll: run lifecycle with one paid employee ---
      const employeeId = (
        await sql(
          `INSERT INTO employees (tenant_id, full_name, employment_type, status, monthly_salary)
           VALUES (?, 'Parity Employee', 'full_time', 'active', 30000)`,
          [tenantId]
        )
      ).insertId;
      await sql(
        `INSERT INTO pay_profiles (tenant_id, employee_id, name, pay_type, rate, is_active)
         VALUES (?, ?, 'Parity Monthly', 'monthly', 30000, 1)`,
        [tenantId, employeeId]
      );
      for (const day of ["2026-01-05", "2026-01-06"]) {
        await sql(
          `INSERT INTO attendance_entries
             (tenant_id, employee_id, attendance_date, worked_minutes, status)
           VALUES (?, ?, ?, 480, 'present')`,
          [tenantId, employeeId, day]
        );
      }

      const payrollRun = await payroll.createPayrollRun(
        tenantId,
        { period_start: "2026-01-01", period_end: "2026-01-31" },
        ctx
      );
      await payroll.processPayrollRun(tenantId, payrollRun.id, ctx);
      await payroll.approvePayrollRun(tenantId, payrollRun.id, ctx);
      await payroll.markPayrollRunPaid(tenantId, payrollRun.id, ctx);
      const [payrollAfter] = await sql("SELECT status FROM payroll_runs WHERE id = ?", [payrollRun.id]);
      // RUN_STATUSES intentionally ends at "completed"; slip statuses carry
      // the approve/pay progression.
      if (payrollAfter.status !== "completed") throw new Error(`payroll run status is ${payrollAfter.status}`);
      const [slip] = await sql(
        "SELECT status, net_amount FROM payroll_slips WHERE payroll_run_id = ? LIMIT 1",
        [payrollRun.id]
      );
      if (!slip || slip.status !== "paid") throw new Error("payroll slip was not marked paid");
      if (!(Number(slip.net_amount) > 0)) throw new Error("payroll slip net_amount is not positive");
      log(`payroll run completed, slip paid (${slip.net_amount})`);

      log("ALL MODULE TRANSITIONS PASSED");
    } catch (error) {
      console.error("MODULES PARITY FAILED:", error && error.stack ? error.stack : error);
      process.exitCode = 1;
    } finally {
      if (created) {
        const conn = await root();
        try {
          await conn.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
        } finally {
          await conn.end();
        }
      }
      process.exit(process.exitCode || 0);
    }
  });
}
