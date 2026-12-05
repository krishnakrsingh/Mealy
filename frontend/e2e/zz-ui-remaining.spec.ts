import { test, expect, type Page, type Locator } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Remaining true-UI workflows with hard-bounded locators.
 * Each step logs immediately and records a screenshot; a failing step is
 * recorded, not silently waited on.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-remaining");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];
let savedCount = 0;

function log(message: string) {
  process.stdout.write(`UI-REMAINING ${message}\n`);
}

async function signIn(page: Page, username: string) {
  page.setDefaultTimeout(8000);
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click({ timeout: 8000 });
  await expect(page).toHaveURL(/\/dashboard\//, { timeout: 8000 });
}

async function record(page: Page, role: string, workflow: string, step: string, result: string) {
  const filename = `${role.replace(/[^a-z0-9]/gi, "_")}_${workflow}_${step.replace(/[^a-z0-9]/gi, "_")}.png`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false }).catch(() => {});
  steps.push({ role, workflow, step, result, screenshot: `test-results/ui-remaining/${filename}` });
  log(`${workflow}/${step}: ${result}`);
}

async function attempt(page: Page, role: string, workflow: string, step: string, action: () => Promise<string>) {
  let result: string;
  try {
    result = await action();
  } catch (error) {
    result = `FAILED: ${String((error as Error).message).slice(0, 180)}`;
  }
  await record(page, role, workflow, step, result);
  return result;
}

function saveResults(role: string) {
  const own = steps.slice(savedCount);
  savedCount = steps.length;
  fs.writeFileSync(path.join(OUT, `${role.replace(/[^a-z0-9]/gi, "_")}.json`), JSON.stringify(own, null, 2));
  log(`saved ${own.length} steps for ${role}`);
}

async function firstWorkingSelect(page: Page, locator: Locator): Promise<Locator | null> {
  const count = Math.min(await locator.count(), 12);
  for (let index = 0; index < count; index += 1) {
    const candidate = locator.nth(index);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const options = candidate.locator("option");
    if ((await options.count()) > 1) return candidate;
  }
  return null;
}

test("remaining UI workflow: owner clicks through purchase order create and receive", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "admin@demo.test";
  await signIn(page, role);

  await page.goto("/dashboard/inventory/suppliers", { waitUntil: "domcontentloaded" });
  await attempt(page, role, "purchasing", "supplier-form", async () => {
    await page.getByLabel("Name").fill(`UI Supplier ${Date.now()}`, { timeout: 8000 });
    await page.getByRole("button", { name: "Save" }).first().click({ timeout: 8000 });
    return "supplier created by clicking form";
  });

  await page.goto("/dashboard/inventory/purchase-orders", { waitUntil: "domcontentloaded" });
  let poId: number | null = null;
  await attempt(page, role, "purchasing", "po-create", async () => {
    const debugSelects = await page.locator("select").evaluateAll((nodes) =>
      nodes.map((node, index) => ({
        index,
        options: Array.from((node as HTMLSelectElement).options)
          .map((option) => option.textContent?.trim())
          .filter(Boolean)
          .slice(0, 4),
      }))
    );
    log(`PO selects: ${JSON.stringify(debugSelects)}`);
    const supplier = await firstWorkingSelect(page, page.getByLabel("Supplier"));
    expect(supplier, "supplier select").not.toBeNull();
    const suppliers = await supplier!.locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    await supplier!.selectOption(suppliers[suppliers.length - 1], { timeout: 8000 });

    const item = page.locator("tbody tr").first().locator("select");
    const items = await item.locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    expect(items.length, "inventory item options").toBeGreaterThan(0);
    await item.selectOption(items[0], { timeout: 8000 });

    const created = page.waitForResponse(
      (response) => response.url().includes("/api/v1/purchase-orders") && response.request().method() === "POST",
      { timeout: 8000 }
    );
    await page.getByRole("button", { name: "Save" }).first().click({ timeout: 8000 });
    const response = await created;
    poId = (await response.json())?.data?.id ?? null;
    return `PO created via form, id=${poId}, status=${response.status()}`;
  });

  expect(poId, "PO id from create response").toBeTruthy();
  page.on("pageerror", (error) => log(`PO page error: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() === 404) log(`PO 404: ${response.url().slice(0, 200)}`);
  });
  await expect(page).toHaveURL(/\/dashboard\/inventory\/purchase-orders\/?$/, { timeout: 8000 }).catch(() => {});
  await page.goto(`/dashboard/inventory/purchase-orders/${poId}`, { waitUntil: "networkidle", timeout: 15000 });
  await page.waitForTimeout(1200);
  log(`PO detail text: ${(await page.locator("body").innerText()).slice(0, 700)}`);
  for (const label of ["Send for approval", "Approve", "Mark as ordered"]) {
    await attempt(page, role, "purchasing", label.replace(/\s+/g, "-").toLowerCase(), async () => {
      const responded = page.waitForResponse(
        (response) => response.url().includes("/api/v1/purchase-orders/") && response.request().method() === "POST",
        { timeout: 8000 }
      );
      const button = page.getByRole("button", { name: label, exact: true }).first();
      await button.click({ timeout: 8000 });
      const status = (await responded).status();
      return `${label} clicked, API ${status}`;
    });
  }

  await attempt(page, role, "purchasing", "receive-goods", async () => {
    await page.goto(`/dashboard/inventory/purchase-orders/${poId}?refresh=${Date.now()}`, {
      waitUntil: "networkidle",
      timeout: 15000,
    });
    await page.waitForTimeout(1200);
    const labels = await page.locator("button").evaluateAll((nodes) =>
      nodes.map((node) => node.textContent?.trim()).filter(Boolean).slice(0, 40)
    );
    log(`PO detail buttons: ${JSON.stringify(labels)}`);
    log(`PO action labels: ${JSON.stringify(labels.slice(-8))}`);
    const poProbe = await page.evaluate(async (id) => {
      const response = await fetch(`/api/v1/purchase-orders/${id}`, { credentials: "include" });
      const body = await response.json();
      return { status: response.status, poStatus: body?.data?.status };
    }, poId);
    log(`PO status probe: ${JSON.stringify(poProbe)}`);
    await page.getByText("Receive goods").first().click({ timeout: 8000 });
    await expect(page).toHaveURL(/\/dashboard\/inventory\/goods-receipt\/\d+/, { timeout: 8000 });
    return "goods receipt page opened";
  });
  await attempt(page, role, "purchasing", "post-receipt", async () => {
    await page.getByRole("button", { name: "Post receipt" }).first().click({ timeout: 8000 });
    return "receipt posted by clicking form";
  });
  saveResults(role);
});

test("remaining UI workflow: accountant clicks through journal create, submit and post", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "accountant@demo.test";
  await signIn(page, role);
  await page.goto("/dashboard/accounting/journal-entries", { waitUntil: "domcontentloaded" });

  let entryId: number | null = null;
  await attempt(page, role, "accounting", "journal-create", async () => {
    await page.getByRole("button", { name: "New journal entry" }).click({ timeout: 8000 });
    const selects = page.locator("select");
    const debugSelects = await selects.evaluateAll((nodes) =>
      nodes.map((node, index) => ({
        index,
        options: Array.from((node as HTMLSelectElement).options)
          .map((option) => option.textContent?.trim())
          .filter(Boolean)
          .slice(0, 4),
      }))
    );
    log(`Journal selects: ${JSON.stringify(debugSelects)}`);
    const indices = debugSelects
      .filter((entry) => entry.options.some((option) => /Account/.test(option || "")))
      .map((entry) => entry.index);
    expect(indices.length, "two journal line selects").toBeGreaterThanOrEqual(2);
    const accountSelects: Locator[] = indices.map((index) => selects.nth(index));
    const options = await accountSelects[0].locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    expect(options.length, "postable accounts").toBeGreaterThan(1);
    await accountSelects[0].selectOption(options[0], { timeout: 8000 });
    await accountSelects[1].selectOption(options[1], { timeout: 8000 });
    await page.getByPlaceholder("Debit").first().fill("10000", { timeout: 8000 });
    await page.getByPlaceholder("Credit").nth(1).fill("10000", { timeout: 8000 });

    const created = page.waitForResponse(
      (response) => response.url().includes("/api/v1/accounting/journal-entries") && response.request().method() === "POST",
      { timeout: 8000 }
    );
    await page.getByRole("button", { name: "Create" }).first().click({ timeout: 8000 });
    const response = await created;
    entryId = (await response.json())?.data?.id ?? null;
    return `journal created via form, id=${entryId}, status=${response.status()}`;
  });

  expect(entryId, "journal id from create response").toBeTruthy();
  // Let the form's own post-create navigation finish before opening detail.
  await expect(page).toHaveURL(/\/dashboard\/accounting\/journal-entries\/?$/, { timeout: 8000 }).catch(() => {});
  log(`Journal URL before detail: ${page.url()}`);
  await page.goto(`/dashboard/accounting/journal-entries/${entryId}`, { waitUntil: "networkidle", timeout: 15000 });
  log(`Journal URL after detail: ${page.url()}`);
  await page.waitForTimeout(2000);
  const detailProbe = await page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/accounting/journal-entries/${id}`, { credentials: "include" });
    return { status: response.status, body: (await response.text()).slice(0, 350) };
  }, entryId);
  log(`Journal detail API: ${JSON.stringify(detailProbe)}`);
  log(`Journal detail text: ${(await page.locator("body").innerText()).slice(0, 700)}`);
  log(`Journal buttons: ${JSON.stringify(await page.locator("button").evaluateAll((nodes) => nodes.map((node) => node.textContent?.trim()).filter(Boolean).slice(-25)))}`);
  await attempt(page, role, "accounting", "journal-submit", async () => {
    await page.getByRole("button", { name: "Submit for review" }).first().click({ timeout: 8000 });
    return "submitted by clicking detail button";
  });
  await attempt(page, role, "accounting", "journal-post", async () => {
    await page.getByRole("button", { name: "Post the entry" }).first().click({ timeout: 8000 });
    return "posted by clicking detail button";
  });
  saveResults(role);
});
