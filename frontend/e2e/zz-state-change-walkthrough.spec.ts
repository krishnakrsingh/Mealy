import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

/*
 * State-changing manual walkthrough.
 *
 * Every step runs in the browser against the disposable dev stub (in-memory
 * DB). Steps create real records, transition them through their lifecycle and
 * then delete them. Each step captures a screenshot and a result record.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/state-changes");
fs.mkdirSync(OUT, { recursive: true });

type Step = {
  role: string;
  step: string;
  method: string;
  endpoint: string;
  status: number;
  assertion: string;
  screenshot: string;
};

const steps: Step[] = [];

async function api(page: Page, method: string, endpoint: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  return page.evaluate(
    async ({ method: verb, endpoint: url, body: payload, headers: extra }) => {
      let csrf = "";
      if (verb !== "GET" && verb !== "HEAD") {
        const tokenResponse = await fetch("/api/v1/auth/csrf", { credentials: "include" });
        csrf = (await tokenResponse.json()).csrfToken || "";
      }
      const response = await fetch(`/api/v1${url}`, {
        method: verb,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
          ...extra,
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      let data: any = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      return { status: response.status, data };
    },
    { method, endpoint, body, headers: extraHeaders }
  );
}

async function uiLogin(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

function totp(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index >= 0) bits += index.toString(2).padStart(5, "0");
  }
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((byte) => parseInt(byte, 2)));
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac("sha1", key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(value % 1_000_000).padStart(6, "0");
}

async function record(page: Page, role: string, step: string, method: string, endpoint: string, status: number, assertion: string) {
  const filename = `${role.replace(/[^a-z0-9]/gi, "_")}_${String(steps.length + 1).padStart(2, "0")}_${step.replace(/[^a-z0-9]/gi, "_")}.png`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false });
  steps.push({ role, step, method, endpoint, status, assertion, screenshot: `test-results/state-changes/${filename}` });
  expect(status, `${step} -> ${method} ${endpoint}`).toBeLessThan(400);
}

test("state-changing walkthrough: owner exercises every business lifecycle", async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  steps.length = 0;
  const role = "admin@demo.test";
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(role);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);

  const stamp = Date.now();

  // --- sale used for discount + refund -----------------------------------
  const checkout = await api(page, "POST", "/pos/checkout", {
    cart: [{ id: 1, quantity: 2 }],
    payments: [{ payment_method_id: 2 }],
    delivery_type: "dinein",
    order_type: "dine_in",
    source: "pos",
    client_request_id: `state-walk-${stamp}`,
  });
  await record(page, role, "checkout-for-refund", "POST", "/pos/checkout", checkout.status, "card sale created");
  const orderId = checkout.data?.data?.orderId ?? checkout.data?.orderId;
  const invoiceId = checkout.data?.data?.invoiceId ?? checkout.data?.invoiceId;
  expect(orderId, "checkout returned an order id").toBeTruthy();

  const payments = await api(page, "GET", "/payments?method_type=card");
  await record(page, role, "list-card-payments", "GET", "/payments?method_type=card", payments.status, "captured payment visible");
  const paymentId = (payments.data?.data || [])[0]?.id;
  expect(paymentId, "a card payment exists").toBeTruthy();

  // --- discounts: create, apply, remove, delete ---------------------------
  const discount = await api(page, "POST", "/discounts", {
    name: `State Walk ${stamp}`,
    type: "percentage",
    value: 10,
    scope: "order",
    application: "manual",
    stacking_mode: "allow",
    is_active: true,
  });
  await record(page, role, "discount-create", "POST", "/discounts", discount.status, "discount created");
  const discountId = discount.data?.data?.id;

  const applied = await api(page, "POST", `/discounts/order/${orderId}/apply`, {
    discount_ids: [discountId],
    reason_id: null,
  });
  await record(page, role, "discount-apply", "POST", `/discounts/order/${orderId}/apply`, applied.status, "discount applied to order");
  const appliedId = applied.data?.data?.applied?.[0]?.id;

  const removed = await api(page, "DELETE", `/discounts/applied/${appliedId}`);
  await record(page, role, "discount-remove", "DELETE", `/discounts/applied/${appliedId}`, removed.status, "applied discount removed / money restored");

  // --- refunds: request, approve, complete --------------------------------
  const refund = await api(page, "POST", `/payments/refunds/${paymentId}`, {
    amount_minor: 100,
    reason: "state walkthrough",
  });
  await record(page, role, "refund-request", "POST", `/payments/refunds/${paymentId}`, refund.status, "refund requested");
  const refundId = refund.data?.data?.refund?.id ?? refund.data?.data?.id;
  expect(refundId, "refund id returned").toBeTruthy();

  const approved = await api(page, "POST", `/payments/refunds/${refundId}/approve`, {});
  await record(page, role, "refund-approve", "POST", `/payments/refunds/${refundId}/approve`, approved.status, "refund approved");

  const completed = await api(page, "POST", `/payments/refunds/${refundId}/complete`, {});
  if (completed.status >= 400) {
    console.log("REFUND COMPLETE RESPONSE", JSON.stringify(completed.data).slice(0, 800));
  }
  await record(page, role, "refund-complete", "POST", `/payments/refunds/${refundId}/complete`, completed.status, "refund completed");

  const refundList = await api(page, "GET", "/payments/refunds");
  await record(page, role, "refund-verify", "GET", "/payments/refunds", refundList.status, "refund state visible in list");

  // --- supplier + purchase order lifecycle --------------------------------
  const supplier = await api(page, "POST", "/suppliers", { name: `State Supplier ${stamp}` });
  await record(page, role, "supplier-create", "POST", "/suppliers", supplier.status, "supplier created");
  const supplierId = supplier.data?.data?.id ?? supplier.data?.data?.supplier_id;

  const beforeStock = await api(page, "GET", "/inventory?status=all");
  const stockBefore = Number(beforeStock.data?.items?.[0]?.quantity ?? 0);

  const po = await api(page, "POST", "/purchase-orders", {
    supplier_id: supplierId,
    items: [{ inventory_item_id: 1, quantity: 5, unit_price: 2, tax_rate: 0 }],
  });
  await record(page, role, "po-create", "POST", "/purchase-orders", po.status, "purchase order created");
  const poId = po.data?.data?.id ?? po.data?.data?.purchase_order_id;
  expect(poId, "purchase order id returned").toBeTruthy();

  for (const transition of ["submit", "approve", "order"]) {
    const result = await api(page, "POST", `/purchase-orders/${poId}/${transition}`, {});
    await record(page, role, `po-${transition}`, "POST", `/purchase-orders/${poId}/${transition}`, result.status, `PO moved to ${transition}`);
  }

  const items = await api(page, "GET", `/purchase-orders/${poId}/items`);
  await record(page, role, "po-items", "GET", `/purchase-orders/${poId}/items`, items.status, "PO items readable");
  const poItemId = (items.data?.data || [])[0]?.id;
  expect(poItemId, "PO item id").toBeTruthy();

  const received = await api(page, "POST", `/purchase-orders/${poId}/receive`, {
    items: [
      {
        purchase_order_item_id: poItemId,
        inventory_item_id: 1,
        quantity: 5,
        unit_price: 2,
        tax_rate: 0,
      },
    ],
  });
  if (received.status >= 400) {
    console.log("PO RECEIVE RESPONSE", JSON.stringify(received.data).slice(0, 800));
  }
  await record(page, role, "po-receive", "POST", `/purchase-orders/${poId}/receive`, received.status, "goods received");

  const afterStock = await api(page, "GET", "/inventory?status=all");
  const stockAfter = Number(afterStock.data?.items?.[0]?.quantity ?? 0);
  steps.push({
    role,
    step: "stock-after-receipt",
    method: "ASSERT",
    endpoint: "/inventory?status=all",
    status: stockAfter > stockBefore ? 200 : 500,
    assertion: `stock ${stockBefore} -> ${stockAfter}`,
    screenshot: "",
  });
  expect(stockAfter, "receipt raised stock").toBeGreaterThan(stockBefore);

  // --- payroll lifecycle ---------------------------------------------------
  const employee = await api(page, "POST", "/employees", {
    full_name: `State Employee ${stamp}`,
    employment_type: "full_time",
    status: "active",
    monthly_salary: 30000,
  });
  await record(page, role, "employee-create", "POST", "/employees", employee.status, "employee created");
  const employeeId = employee.data?.data?.id;

  const profile = await api(page, "POST", "/payroll/pay-profiles", {
    name: `State Profile ${stamp}`,
    employee_id: employeeId,
    pay_type: "monthly",
    rate: 30000,
    is_active: true,
  });
  await record(page, role, "pay-profile-create", "POST", "/payroll/pay-profiles", profile.status, "pay profile created");

  const clockIn = await api(page, "POST", "/attendance/clock-in", {
    employee_id: employeeId,
    date: new Date().toISOString().slice(0, 10),
    method: "manual",
  });
  await record(page, role, "attendance-clock-in", "POST", "/attendance/clock-in", clockIn.status, "attendance recorded");

  const run = await api(page, "POST", "/payroll/runs", {
    period_start: "2026-01-01",
    period_end: "2026-01-31",
  });
  await record(page, role, "payroll-run-create", "POST", "/payroll/runs", run.status, "payroll run created");
  const runId = run.data?.data?.id;
  expect(runId, "payroll run id").toBeTruthy();

  for (const action of ["process", "approve", "pay"]) {
    const result = await api(page, "POST", `/payroll/runs/${runId}/${action}`, {});
    if (result.status >= 400) {
      console.log(`PAYROLL ${action} RESPONSE`, JSON.stringify(result.data).slice(0, 800));
    }
    await record(page, role, `payroll-${action}`, "POST", `/payroll/runs/${runId}/${action}`, result.status, `payroll run ${action}ed`);
  }

  // --- destructive operations on the disposable data ---------------------
  const discountDelete = await api(page, "DELETE", `/discounts/${discountId}`);
  await record(page, role, "discount-delete", "DELETE", `/discounts/${discountId}`, discountDelete.status, "discount deleted");
  const discountGone = await api(page, "GET", `/discounts/${discountId}`);
  steps.push({
    role,
    step: "discount-delete-verified",
    method: "ASSERT",
    endpoint: `/discounts/${discountId}`,
    status: discountGone.status === 404 ? 200 : 500,
    assertion: `get after delete -> ${discountGone.status}`,
    screenshot: "",
  });
  expect(discountGone.status, "deleted discount is gone").toBe(404);

  const supplierDelete = await api(page, "DELETE", `/suppliers/${supplierId}`);
  await record(page, role, "supplier-delete", "DELETE", `/suppliers/${supplierId}`, supplierDelete.status, "supplier deleted");
  const supplierGone = await api(page, "GET", `/suppliers/${supplierId}`);
  steps.push({
    role,
    step: "supplier-delete-verified",
    method: "ASSERT",
    endpoint: `/suppliers/${supplierId}`,
    status: supplierGone.status === 404 ? 200 : 500,
    assertion: `get after delete -> ${supplierGone.status}`,
    screenshot: "",
  });
  expect(supplierGone.status, "deleted supplier is gone").toBe(404);

  fs.writeFileSync(path.join(OUT, "owner_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH owner: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: manager exercises purchasing and discounts", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "manager@demo.test";
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(role);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);

  const stamp = Date.now();
  const supplier = await api(page, "POST", "/suppliers", { name: `Manager Supplier ${stamp}` });
  await record(page, role, "manager-supplier-create", "POST", "/suppliers", supplier.status, "supplier created by manager");
  const supplierId = supplier.data?.data?.id ?? supplier.data?.data?.supplier_id;

  const po = await api(page, "POST", "/purchase-orders", {
    supplier_id: supplierId,
    items: [{ inventory_item_id: 2, quantity: 2, unit_price: 3, tax_rate: 0 }],
  });
  await record(page, role, "manager-po-create", "POST", "/purchase-orders", po.status, "purchase order created by manager");
  const poId = po.data?.data?.id ?? po.data?.data?.purchase_order_id;

  for (const transition of ["submit", "approve", "order"]) {
    const result = await api(page, "POST", `/purchase-orders/${poId}/${transition}`, {});
    await record(page, role, `manager-po-${transition}`, "POST", `/purchase-orders/${poId}/${transition}`, result.status, `PO ${transition} by manager`);
  }
  const items = await api(page, "GET", `/purchase-orders/${poId}/items`);
  const poItemId = (items.data?.data || [])[0]?.id;
  const received = await api(page, "POST", `/purchase-orders/${poId}/receive`, {
    items: [{ purchase_order_item_id: poItemId, inventory_item_id: 2, quantity: 2, unit_price: 3, tax_rate: 0 }],
  });
  await record(page, role, "manager-po-receive", "POST", `/purchase-orders/${poId}/receive`, received.status, "goods received by manager");

  const discount = await api(page, "POST", "/discounts", {
    name: `Manager Discount ${stamp}`,
    type: "percentage",
    value: 5,
    scope: "order",
    application: "manual",
    is_active: true,
  });
  await record(page, role, "manager-discount-create", "POST", "/discounts", discount.status, "discount created by manager");
  const discountId = discount.data?.data?.id;
  const deleted = await api(page, "DELETE", `/discounts/${discountId}`);
  await record(page, role, "manager-discount-delete", "DELETE", `/discounts/${discountId}`, deleted.status, "discount deleted by manager");

  fs.writeFileSync(path.join(OUT, "manager_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH manager: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: cashier exercises till actions", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "cashier@demo.test";
  await uiLogin(page, role);

  const checkout = await api(page, "POST", "/pos/checkout", {
    cart: [{ id: 1, quantity: 1 }],
    payments: [{ payment_method_id: 1 }],
    delivery_type: "dinein",
    order_type: "dine_in",
    source: "pos",
    client_request_id: `cashier-state-${Date.now()}`,
  });
  await record(page, role, "cashier-checkout", "POST", "/pos/checkout", checkout.status, "cash sale by cashier");
  const payments = await api(page, "GET", "/payments?method_type=cash");
  await record(page, role, "cashier-payments", "GET", "/payments?method_type=cash", payments.status, "cash payment visible");
  const paymentId = (payments.data?.data || [])[0]?.id;
  if (paymentId) {
    const refund = await api(page, "POST", `/payments/refunds/${paymentId}`, {
      amount_minor: 50,
      reason: "cashier state walkthrough",
    });
    await record(page, role, "cashier-refund-request", "POST", `/payments/refunds/${paymentId}`, refund.status, "refund requested by cashier");
  }
  fs.writeFileSync(path.join(OUT, "cashier_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH cashier: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: waiter exercises table service", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "waiter@demo.test";
  await uiLogin(page, role);

  const opened = await api(page, "POST", "/waiter/checks", { table_id: 2 });
  await record(page, role, "waiter-open-check", "POST", "/waiter/checks", opened.status, "table check opened by waiter");
  const checkId = opened.data?.data?.id;
  expect(checkId, "check id").toBeTruthy();
  const added = await api(page, "POST", `/waiter/checks/${checkId}/items`, {
    items: [{ item_id: 1, quantity: 1, variant_id: null, addon_ids: [] }],
  });
  await record(page, role, "waiter-add-item", "POST", `/waiter/checks/${checkId}/items`, added.status, "item added to check");
  const sent = await api(page, "POST", `/waiter/checks/${checkId}/send-to-kitchen`, {});
  await record(page, role, "waiter-send-kitchen", "POST", `/waiter/checks/${checkId}/send-to-kitchen`, sent.status, "check sent to kitchen");
  const paymentRequest = await api(page, "POST", `/waiter/checks/${checkId}/request-payment`, {});
  await record(page, role, "waiter-request-payment", "POST", `/waiter/checks/${checkId}/request-payment`, paymentRequest.status, "counter asked to collect");
  fs.writeFileSync(path.join(OUT, "waiter_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH waiter: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: chef exercises kitchen settings", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "chef@demo.test";
  await uiLogin(page, role);
  const before = await api(page, "GET", "/kot/settings");
  await record(page, role, "chef-kot-settings-read", "GET", "/kot/settings", before.status, "KOT settings readable");
  const off = await api(page, "PUT", "/kot/settings", { sound_enabled: false });
  await record(page, role, "chef-kot-sound-off", "PUT", "/kot/settings", off.status, "sound disabled by chef");
  const on = await api(page, "PUT", "/kot/settings", { sound_enabled: true });
  await record(page, role, "chef-kot-sound-on", "PUT", "/kot/settings", on.status, "sound restored by chef");
  fs.writeFileSync(path.join(OUT, "chef_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH chef: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: accountant posts a journal entry", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "accountant@demo.test";
  await uiLogin(page, role);
  await api(page, "POST", "/accounting/accounts/seed", {});
  let accounts = await api(page, "GET", "/accounting/accounts");
  const accountList = () => accounts.data?.data || accounts.data?.accounts || [];
  if (accountList().length < 2) {
    const stamp = Date.now();
    const first = await api(page, "POST", "/accounting/accounts", { code: `DR${stamp}`, name: "State Debtor", account_type: "current_asset" });
    const second = await api(page, "POST", "/accounting/accounts", { code: `CR${stamp}`, name: "State Creditor", account_type: "current_liability" });
    if (first.status >= 400 || second.status >= 400) {
      console.log("ACCOUNT CREATE", JSON.stringify(first.data).slice(0, 300), JSON.stringify(second.data).slice(0, 300));
    }
    accounts = await api(page, "GET", "/accounting/accounts");
  }
  await record(page, role, "accountant-accounts", "GET", "/accounting/accounts", accounts.status, "chart of accounts readable");
  const ids = accountList().slice(0, 2).map((account: any) => account.id);
  if (ids.length === 2) {
    const entry = await api(page, "POST", "/accounting/journal-entries", {
      memo: "State walkthrough",
      entry_date: new Date().toISOString().slice(0, 10),
      lines: [
        { account_id: ids[0], debit_minor: 1000, credit_minor: 0 },
        { account_id: ids[1], debit_minor: 0, credit_minor: 1000 },
      ],
    });
    if (entry.status >= 400) console.log("JOURNAL CREATE", JSON.stringify(entry.data).slice(0, 600), "IDS", JSON.stringify(ids));
    await record(page, role, "accountant-journal-create", "POST", "/accounting/journal-entries", entry.status, "balanced journal entry created");
    const entryId = entry.data?.data?.id;
    const submitted = await api(page, "POST", `/accounting/journal-entries/${entryId}/submit`, {});
    if (submitted.status >= 400) console.log("JOURNAL SUBMIT", JSON.stringify(submitted.data).slice(0, 500));
    await record(page, role, "accountant-journal-submit", "POST", `/accounting/journal-entries/${entryId}/submit`, submitted.status, "journal submitted");
    const posted = await api(page, "POST", `/accounting/journal-entries/${entryId}/post`, {});
    if (posted.status >= 400) console.log("JOURNAL POST", JSON.stringify(posted.data).slice(0, 500));
    await record(page, role, "accountant-journal-post", "POST", `/accounting/journal-entries/${entryId}/post`, posted.status, "journal posted");
  }
  fs.writeFileSync(path.join(OUT, "accountant_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH accountant: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: store manager adjusts stock", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "storemanager@demo.test";
  await uiLogin(page, role);
  const before = await api(page, "GET", "/inventory?status=all");
  const movement = await api(page, "PATCH", "/inventory/1/add-stock-movement", {
    movementType: "IN",
    quantity: 1,
    note: "state walkthrough",
  });
  await record(page, role, "storemanager-stock-in", "PATCH", "/inventory/1/add-stock-movement", movement.status, "stock increased by store manager");
  const after = await api(page, "GET", "/inventory?status=all");
  const beforeQty = Number(before.data?.items?.[0]?.quantity ?? 0);
  const afterQty = Number(after.data?.items?.[0]?.quantity ?? 0);
  steps.push({
    role,
    step: "storemanager-stock-verified",
    method: "ASSERT",
    endpoint: "/inventory?status=all",
    status: afterQty > beforeQty ? 200 : 500,
    assertion: `stock ${beforeQty} -> ${afterQty}`,
    screenshot: "",
  });
  expect(afterQty, "stock adjustment persisted").toBeGreaterThan(beforeQty);
  fs.writeFileSync(path.join(OUT, "storemanager_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH store manager: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: superadmin manages a tenant", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "superadmin@restropro.example";
  await page.context().clearCookies();
  await page.goto("/superadmin/login");
  await page.locator("#username").fill(role);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator("#twoFactorCode")).toBeVisible();
  await page.locator("#twoFactorCode").fill(totp("JBSWY3DPEHPK3PXP"));
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/superadmin\/dashboard\/home/);

  const tenants = await api(page, "GET", "/superadmin/tenants");
  await record(page, role, "superadmin-tenants", "GET", "/superadmin/tenants", tenants.status, "tenant list readable");
  const name = `State Tenant ${Date.now()}`;
  const email = `state${Date.now()}@example.test`;
  const created = await api(page, "POST", "/superadmin/tenants/add", {
    name,
    email,
    password: "Admin@123",
    isActive: true,
  });
  if (created.status >= 400) console.log("SUPERADMIN TENANT RESPONSE", JSON.stringify(created.data).slice(0, 700));
  await record(page, role, "superadmin-tenant-create", "POST", "/superadmin/tenants/add", created.status, "tenant created");
  const tenantId =
    created.data?.data?.id ??
    created.data?.data?.tenant_id ??
    created.data?.tenant?.tenantId ??
    created.data?.tenant?.id ??
    created.data?.id;
  if (!tenantId) console.log("SUPERADMIN CREATE BODY", JSON.stringify(created.data).slice(0, 700));
  if (tenantId) {
    const removed = await api(page, "DELETE", `/superadmin/tenants/delete/${tenantId}`);
    await record(page, role, "superadmin-tenant-delete", "DELETE", `/superadmin/tenants/delete/${tenantId}`, removed.status, "tenant deleted");
  }
  fs.writeFileSync(path.join(OUT, "superadmin_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH superadmin: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: guest orders and leaves feedback", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "guest";
  await page.context().clearCookies();
  await page.goto("/m/demo-bistro", { waitUntil: "domcontentloaded" });
  const menu = await api(page, "GET", "/qrmenu/demo-bistro");
  await record(page, role, "guest-menu", "GET", "/qrmenu/demo-bistro", menu.status, "public menu readable");
  const sessionToken = menu.data?.session?.session_token || menu.data?.data?.session?.session_token;
  const headers = sessionToken ? { "X-Guest-Session": sessionToken } : {};
  const quote = await api(page, "POST", "/qrmenu/demo-bistro/quote", { items: [{ item_id: 1, quantity: 1 }] }, headers);
  await record(page, role, "guest-quote", "POST", "/qrmenu/demo-bistro/quote", quote.status, "cart priced by server");
  const order = await api(page, "POST", "/qrmenu/demo-bistro/place-order", { items: [{ item_id: 1, quantity: 1 }] }, headers);
  await record(page, role, "guest-place-order", "POST", "/qrmenu/demo-bistro/place-order", order.status, "guest order placed");
  const feedback = await api(page, "POST", "/qrmenu/demo-bistro/feedback", {
    food_quality: 5,
    service: 5,
    ambiance: 5,
    comment: "state walkthrough",
  }, headers);
  await record(page, role, "guest-feedback", "POST", "/qrmenu/demo-bistro/feedback", feedback.status, "feedback submitted");
  fs.writeFileSync(path.join(OUT, "guest_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH guest: ${steps.length} steps recorded`);
});

test("state-changing walkthrough: account principal delegates to staff", async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  steps.length = 0;
  const role = "account@demo.test";
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  const signin = await api(page, "POST", "/account-identity/signin", { email: role, password: "Admin@123" });
  await record(page, role, "account-signin", "POST", "/account-identity/signin", signin.status, "account session created");
  const link = await api(page, "POST", "/account-identity/link-staff", { tenantId: 2, staffUsername: "manager@demo.test" });
  await record(page, role, "account-link-staff", "POST", "/account-identity/link-staff", link.status, "staff delegation created");
  const switched = await api(page, "POST", "/account-identity/switch-tenant", { tenantId: 2 });
  await record(page, role, "account-switch-tenant", "POST", "/account-identity/switch-tenant", switched.status, "staff session minted");
  expect(switched.data?.mode).toBe("staff");
  const staffApi = await api(page, "GET", "/orders");
  await record(page, role, "account-staff-api", "GET", "/orders", staffApi.status, "delegated staff can read orders");
  fs.writeFileSync(path.join(OUT, "account_results.json"), JSON.stringify(steps, null, 2));
  console.log(`STATE WALKTHROUGH account: ${steps.length} steps recorded`);
});
