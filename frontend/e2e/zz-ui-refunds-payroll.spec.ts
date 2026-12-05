import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* True-UI refunds and payroll add-on workflows (clicks and typing only). */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-refunds-payroll");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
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

async function record(page: Page, role: string, workflow: string, step: string, result: string) {
  const filename = `${role.replace(/[^a-z0-9]/gi, "_")}_${workflow}_${step.replace(/[^a-z0-9]/gi, "_")}.png`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false }).catch(() => {});
  steps.push({ role, workflow, step, result, screenshot: `test-results/ui-refunds-payroll/${filename}` });
  process.stdout.write(`UI-REFUND-PAYROLL ${workflow}/${step}: ${result}\n`);
}

function saveResults(role: string) {
  const own = steps.slice(savedCount);
  savedCount = steps.length;
  fs.writeFileSync(path.join(OUT, `${role.replace(/[^a-z0-9]/gi, "_")}.json`), JSON.stringify(own, null, 2));
  process.stdout.write(`UI-REFUND-PAYROLL saved ${own.length} steps for ${role}\n`);
}

test("UI refunds: owner requests, approves and completes a refund through the forms", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "admin@demo.test";
  await signIn(page, role);

  // Produce a captured card payment through the POS UI.
  await page.goto("/dashboard/pos");
  await page.getByTestId("pos-item-add-1").click();
  await page.getByTestId("pos-delivery-type").selectOption("dinein");
  await page.getByTestId("pos-table").selectOption("1");
  await page.getByTestId("pos-pay").click();
  const checkout = page.waitForResponse(
    (response) => response.url().includes("/pos/checkout") && response.request().method() === "POST"
  );
  await page.getByTestId("pos-payment-2").click();
  await page.getByTestId("pos-confirm-payment").click();
  const response = await checkout;
  const body = await response.json();
  const paymentId = (body?.data?.payments || body?.payments || [])[0]?.id;
  expect(paymentId, "captured payment id").toBeTruthy();
  await record(page, role, "refunds", "sale-created", `card payment ${paymentId} created via POS UI`);

  await page.goto("/dashboard/billing/refunds");
  await page.getByLabel("Payment id").fill(String(paymentId));
  // A unique amount identifies our row even when other specs have already
  // refunded the same payment in this shared stub.
  const amountMinor = 10 + (Date.now() % 40);
  await page.getByLabel("Amount").fill(String(amountMinor));
  await page.getByRole("button", { name: "Request a refund" }).click();
  await expect(page.getByText("Refund requested.")).toBeVisible();
  await record(page, role, "refunds", "requested", `refund for payment ${paymentId} requested via form`);

  // Read our own id from the row identified by the unique amount; this avoids
  // both positional drift and racy POST responses from other specs.
  const amountLabel = (amountMinor / 100).toFixed(2);
  const newRow = () =>
    page
      .locator("tbody tr")
      .filter({ has: page.locator("td:nth-child(2)").getByText(String(paymentId), { exact: true }) })
      .filter({ hasText: amountLabel })
      .first();
  await page.goto("/dashboard/billing/refunds", { waitUntil: "networkidle" });
  const refundId = (await newRow().locator("td:first-child").innerText()).trim();
  expect(refundId, "refund id read from the new row").toBeTruthy();

  const refundRow = () =>
    page
      .locator("tbody tr")
      .filter({ has: page.locator("td:first-child").getByText(refundId, { exact: true }) })
      .first();
  await page.goto("/dashboard/billing/refunds", { waitUntil: "networkidle" });
  await expect(refundRow()).toContainText("Requested");
  const approve = page.waitForResponse(
    (r) => r.url().includes("/payments/refunds/") && r.request().method() === "POST",
    { timeout: 8000 }
  ).catch(() => null);
  await refundRow().getByRole("button", { name: "Approve" }).click();
  const approveResponse = await approve;
  process.stdout.write(
    `UI-REFUND approve response ${approveResponse?.url() ?? "none"} ${approveResponse?.status() ?? "none"} ${(await approveResponse?.text().catch(() => ""))?.slice(0, 300)}\n`
  );
  await record(page, role, "refunds", "approved", "own refund row approved via UI");
  await page.goto("/dashboard/billing/refunds", { waitUntil: "networkidle" });
  await expect(refundRow()).toContainText("Approved");
  await refundRow().getByRole("button", { name: "Complete" }).click();
  await record(page, role, "refunds", "completed", "own refund row completed via UI");
  saveResults(role);
});

test("UI payroll: accountant creates, processes, approves and pays a run", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "accountant@demo.test";
  await signIn(page, role);
  await page.goto("/dashboard/workforce/payroll");

  await page.getByRole("button", { name: "Create a payroll run" }).click();
  const periodStart = page.locator('input[type="date"]').first();
  await periodStart.fill("2026-01-01");
  await page.locator('input[type="date"]').nth(1).fill("2026-01-31");
  await page.getByRole("button", { name: "Save" }).last().click();
  await record(page, role, "payroll", "run-created", "payroll run created via modal");

  await page.goto("/dashboard/workforce/payroll", { waitUntil: "networkidle" });
  const probe = await page.evaluate(async () => {
    const response = await fetch("/api/v1/payroll/runs", { credentials: "include" });
    return { status: response.status, body: (await response.text()).slice(0, 400) };
  });
  process.stdout.write(`UI-PAYROLL probe ${JSON.stringify(probe)}\n`);
  await expect(page.getByRole("button", { name: "Actions" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Actions" }).last().click();
  await expect(page).toHaveURL(/\/dashboard\/workforce\/payroll\/\d+/);
  await record(page, role, "payroll", "detail-opened", "run detail opened via UI button");

  for (const [step, label] of [
    ["processed", "Process the run"],
    ["approved", "Approve the run"],
    ["paid", "Mark as paid"],
  ]) {
    await page.getByRole("button", { name: label }).first().click();
    await record(page, role, "payroll", step, `${label} clicked through UI`);
  }
  saveResults(role);
});
