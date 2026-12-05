import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * True-UI POS discount application:
 * a manager/owner creates the discount through the billing form, then each
 * permitted role selects it in the POS checkout dialog and confirms payment.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-discount");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];
let savedCount = 0;

async function signIn(page: Page, username: string) {
  page.setDefaultTimeout(10000);
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

async function record(page: Page, role: string, step: string, result: string) {
  const filename = `${role.replace(/[^a-z0-9]/gi, "_")}_${step.replace(/[^a-z0-9]/gi, "_")}.png`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false }).catch(() => {});
  steps.push({ role, step, result, screenshot: `test-results/ui-discount/${filename}` });
  process.stdout.write(`UI-DISCOUNT ${role}/${step}: ${result}\n`);
}

function saveResults(role: string) {
  const own = steps.slice(savedCount);
  savedCount = steps.length;
  fs.writeFileSync(path.join(OUT, `${role.replace(/[^a-z0-9]/gi, "_")}.json`), JSON.stringify(own, null, 2));
  process.stdout.write(`UI-DISCOUNT saved ${own.length} steps for ${role}\n`);
}

const DISCOUNT_NAME = `POS UI Discount ${new Date().toISOString().slice(0, 10)}`;

test("UI discount: owner creates the discount through the billing form", async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const role = "admin@demo.test";
  await signIn(page, role);
  await page.goto("/dashboard/billing/discounts");
  await page.getByLabel("Name").fill(DISCOUNT_NAME);
  // 5% stays under the cashier cap enforced by the backend.
  await page.getByRole("spinbutton", { name: "Value", exact: true }).fill("5");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText(DISCOUNT_NAME)).toBeVisible();
  await record(page, role, "discount-created", "5% manual discount created via form (under cashier cap)");
  saveResults(role);
});

for (const username of ["manager@demo.test", "cashier@demo.test"]) {
  test(`UI discount: ${username} applies it in the POS checkout dialog`, async ({ page }) => {
    test.setTimeout(3 * 60 * 1000);
    await signIn(page, username);
    await page.goto("/dashboard/pos");
    await expect(page.getByTestId("pos-item-1")).toBeVisible();
    await page.getByTestId("pos-item-add-1").click();
    await page.getByTestId("pos-delivery-type").selectOption("dinein");
    await page.getByTestId("pos-table").selectOption("1");
    await page.getByTestId("pos-pay").click();

    const selector = page.getByTestId("pos-discount");
    await expect(selector).toBeVisible();
    await selector.selectOption({ label: DISCOUNT_NAME });
    await record(page, username, "discount-selected", `${DISCOUNT_NAME} chosen in checkout dialog`);

    const checkout = page.waitForResponse(
      (response) => response.url().includes("/pos/checkout") && response.request().method() === "POST"
    );
    await page.getByTestId("pos-payment-1").click();
    await page.getByTestId("pos-confirm-payment").click();
    const response = await checkout;
    const body = await response.json();
    const totals = body?.data?.totals || body?.totals || {};
    if (response.status() >= 400) process.stdout.write(`UI-DISCOUNT cashier response ${response.status()}: ${JSON.stringify(body).slice(0, 500)}\n`);
    expect(response.status()).toBeLessThan(400);
    expect(Number(totals.discount_minor || 0)).toBeGreaterThan(0);
    await record(page, username, "checkout-with-discount", `checkout ${response.status()}, discount_minor=${totals.discount_minor}`);

    // A manual discount belongs to one order only: re-open checkout for a new
    // order and confirm the selector no longer carries the old discount.
    // Checkout leaves the print-token dialog open; dismiss it first.
    const printToken = page.locator("#modal-print-token");
    if (await printToken.isVisible()) {
      await printToken.getByRole("button", { name: "Close" }).click();
    }
    await page.getByTestId("pos-item-add-1").click();
    const delivery = page.getByTestId("pos-delivery-type");
    if (await delivery.isVisible()) await delivery.selectOption("dinein");
    const table = page.getByTestId("pos-table");
    if (await table.isVisible()) await table.selectOption("1");
    await page.getByTestId("pos-pay").click();
    await expect(page.getByTestId("pos-discount")).toHaveValue("");
    await record(page, username, "discount-reset", "selector cleared for the next order");

    saveResults(username);
  });
}
