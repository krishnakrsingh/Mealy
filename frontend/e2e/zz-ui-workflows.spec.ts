import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

/*
 * True UI add-on workflow checklist: every step uses Playwright clicks and
 * typing against the real React forms. No fetch() is used in these flows.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-workflows");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

async function capture(page: Page, role: string, workflow: string, step: string, result: string) {
  const filename = `${role.replace(/[^a-z0-9]/gi, "_")}_${workflow}_${step.replace(/[^a-z0-9]/gi, "_")}.png`;
  const screenshot = `test-results/ui-workflows/${filename}`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false });
  steps.push({ role, workflow, step, result, screenshot });
}

let savedCount = 0;
function saveResults(role: string) {
  const ownSteps = steps.slice(savedCount);
  savedCount = steps.length;
  fs.writeFileSync(path.join(OUT, `${role.replace(/[^a-z0-9]/gi, "_")}.json`), JSON.stringify(ownSteps, null, 2));
  console.log(`UI WORKFLOW ${role}: ${ownSteps.length} steps recorded`);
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
  const value = ((digest[offset] & 0x7f) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(value % 1_000_000).padStart(6, "0");
}

test("UI workflow: owner creates a supplier and a discount through forms", async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const role = "admin@demo.test";
  await signIn(page, role);

  await page.goto("/dashboard/inventory/suppliers");
  await page.getByLabel("Name").fill(`UI Supplier ${Date.now()}`);
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Supplier created")).toBeVisible();
  await capture(page, role, "inventory", "supplier-created", "supplier created by clicking the form");

  await page.goto("/dashboard/billing/discounts");
  await page.getByLabel("Name").fill(`UI Discount ${Date.now()}`);
  await page.getByRole("spinbutton", { name: "Value", exact: true }).fill("10");
  await page.getByRole("button", { name: "Save" }).first().click();
  await capture(page, role, "billing", "discount-created", "discount created by clicking the form");
  saveResults(role);
});

test("UI workflow: cashier completes a card checkout through the POS dialogs", async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const role = "cashier@demo.test";
  await signIn(page, role);
  await page.goto("/dashboard/pos");
  await expect(page.getByTestId("pos-item-1")).toBeVisible();
  await page.getByTestId("pos-item-add-1").click();
  await page.getByTestId("pos-delivery-type").selectOption("dinein");
  await page.getByTestId("pos-table").selectOption("1");
  await capture(page, role, "pos", "cart-built", "item added and table selected through UI");
  await page.getByTestId("pos-pay").click();
  await expect(page.locator("#modal-pay-and-send-kitchen-summary")).toBeVisible();
  const checkout = page.waitForResponse((r) => r.url().includes("/pos/checkout") && r.request().method() === "POST");
  await page.getByTestId("pos-payment-2").click();
  await page.getByTestId("pos-confirm-payment").click();
  expect((await checkout).status()).toBeLessThan(400);
  await capture(page, role, "pos", "card-checkout", "card checkout confirmed through UI dialog");
  saveResults(role);
});

test("UI workflow: store manager adds stock through the inventory modal", async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const role = "storemanager@demo.test";
  await signIn(page, role);
  await page.goto("/dashboard/inventory");
  const row = page.locator("tr").filter({ hasText: "Tomatoes" }).first();
  await expect(row).toBeVisible();
  await row.locator('[role="button"]').click();
  await page.getByText("Add Stock Movement").first().click();
  const dialog = page.locator("#modal-add-inventory-stock-movement");
  await expect(dialog).toBeVisible();
  await dialog.locator('input[name="add_quantity"]').fill("1");
  await dialog.getByRole("button", { name: "Save" }).click();
  await capture(page, role, "inventory", "stock-movement-saved", "stock movement submitted through UI modal");
  saveResults(role);
});

test("UI workflow: chef saves KDS display settings", async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const role = "chef@demo.test";
  await signIn(page, role);
  await page.goto("/dashboard/kitchen/kds-settings");
  await expect(page.locator("#settingsStation")).toBeVisible();
  await page.locator("#warnMinutes").fill("12");
  await page.getByRole("button", { name: "Save" }).click();
  await capture(page, role, "kitchen", "kds-settings-saved", "KDS settings saved through UI form");
  saveResults(role);
});

test("UI workflow: superadmin adds a tenant through the modal", async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const role = "superadmin@restropro.example";
  await page.context().clearCookies();
  await page.goto("/superadmin/login");
  await page.locator("#username").fill(role);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await page.locator("#twoFactorCode").fill(totp("JBSWY3DPEHPK3PXP"));
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/superadmin\/dashboard\/home/);

  await page.goto("/superadmin/dashboard/tenants");
  await page.getByRole("button", { name: "Add Tenant" }).click();
  const dialog = page.locator("#modal-add");
  await expect(dialog).toBeVisible();
  const tenantName = `UI Tenant ${Date.now()}`;
  await dialog.locator('input[name="name"]').fill(tenantName);
  await dialog.locator('input[name="username"]').fill(`ui${Date.now()}@example.test`);
  await dialog.locator('input[name="password"]').fill("Admin@123");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(tenantName)).toBeVisible();
  await capture(page, role, "platform", "tenant-created", "tenant created through superadmin UI modal");
  saveResults(role);
});
