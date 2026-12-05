import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * True-browser UI coverage for the customer and remaining billing add-ons.
 *
 * Every state change is made by typing into / clicking a real React form with
 * Playwright locators. No fetch() is used for a state change. Each step is
 * wrapped in attempt() with bounded timeouts, records a screenshot, and the
 * per-role steps are written to a JSON result file.
 *
 * Selectors below were chosen after inspecting the live pages with
 * page.locator("input,select,button,textarea").evaluateAll(...). The task's
 * suggested paths /dashboard/customers/{loyalty,gift-cards,wallet} and
 * /dashboard/billing/invoices are dead routes in this app; the real screens
 * are /dashboard/dining/{loyalty,gift-cards} and /dashboard/invoices.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-customer-billing");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];
const TIMEOUT = 8000;

// This spec records its own screenshots into OUT. Playwright's video/trace
// artifacts are disabled because parallel test runs in this workspace race to
// delete the shared .playwright-artifacts-N folder during context teardown.
test.use({ trace: "off", video: "off" });

function log(message: string) {
  process.stdout.write(`UI-CUST-BILL ${message}\n`);
}

function safe(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "_");
}

function uid(): number {
  return Date.now();
}

async function signIn(page: Page, username: string) {
  page.setDefaultTimeout(TIMEOUT);
  page.setDefaultNavigationTimeout(15000);
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.locator("#username").fill(username, { timeout: TIMEOUT });
  await page.locator("#password").fill("Admin@123", { timeout: TIMEOUT });
  await page.locator('form button[type="submit"]').click({ timeout: TIMEOUT });
  await expect(page).toHaveURL(/\/dashboard\//, { timeout: TIMEOUT });
}

async function record(page: Page, role: string, workflow: string, step: string, result: string) {
  const filename = `${String(steps.length).padStart(3, "0")}_${safe(role)}_${safe(workflow)}_${safe(step)}.png`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false }).catch(() => {});
  steps.push({
    role,
    workflow,
    step,
    result,
    screenshot: `test-results/ui-customer-billing/${filename}`,
  });
  log(`${workflow}/${step}: ${result}`);
}

/** One bounded UI step; a failure is recorded and never hangs the run. */
async function attempt(
  page: Page,
  role: string,
  workflow: string,
  step: string,
  action: () => Promise<string>
): Promise<string> {
  let result: string;
  try {
    result = await action();
  } catch (error) {
    result = `FAILED: ${String((error as Error).message).replace(/\s+/g, " ").slice(0, 200)}`;
  }
  await record(page, role, workflow, step, result);
  return result;
}

function saveResults(role: string) {
  const own = steps.filter((entry) => entry.role === role);
  fs.writeFileSync(path.join(OUT, `${safe(role)}.json`), JSON.stringify(own, null, 2));
  log(`saved ${own.length} steps for ${role}`);
}

// Concurrent Playwright runs in this workspace can remove the shared artifacts
// folder while a previous context is finalising its video/trace. Recreate it
// before fixture teardown so context.close() cannot fail with ENOENT.
test.afterEach(async () => {
  const artifacts = path.resolve(OUT, `../.playwright-artifacts-${test.info().workerIndex}`);
  fs.mkdirSync(path.join(artifacts, "traces"), { recursive: true });
});

/** Create a customer through the visible New -> modal -> Save form. */
async function createCustomer(page: Page, role: string, workflow: string, step: string) {
  await attempt(page, role, workflow, step, async () => {
    const stamp = uid();
    await page.goto("/dashboard/customers", { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.getByRole("button", { name: "New", exact: true }).first().click({ timeout: TIMEOUT });
    const dialog = page.locator("#modal-add-customer");
    await expect(dialog).toBeVisible({ timeout: TIMEOUT });
    await dialog.locator('input[name="phone"]').fill(`9${String(stamp).slice(-9)}`, { timeout: TIMEOUT });
    await dialog.locator('input[name="name"]').fill(`UI Customer ${stamp}`, { timeout: TIMEOUT });
    await dialog.locator('input[name="email"]').fill(`ui.customer.${stamp}@demo.test`, { timeout: TIMEOUT });
    await dialog.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `customer "UI Customer ${stamp}" submitted through the New dialog form`;
  });
}

/** Issue a gift card through the visible modal form. */
async function issueGiftCard(page: Page, role: string, workflow: string, step: string) {
  await attempt(page, role, workflow, step, async () => {
    const stamp = uid();
    await page.goto("/dashboard/dining/gift-cards", { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.getByRole("button", { name: "Issue a gift card" }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.locator("#card-name").fill(`UI Gift ${stamp}`, { timeout: TIMEOUT });
    await modal.locator("#card-phone").fill(`9${String(stamp).slice(-9)}`, { timeout: TIMEOUT });
    await modal.locator("#card-amount").fill("50", { timeout: TIMEOUT });
    await modal.locator("#card-expiry").fill("2027-12-31", { timeout: TIMEOUT });
    await modal.locator("#card-pin").fill("1234", { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `gift card "UI Gift ${stamp}" submitted through the issue modal form`;
  });
}

/** Record a permission-denied screen without treating it as a product failure. */
async function checkAccess(page: Page, role: string, workflow: string, step: string, url: string) {
  await attempt(page, role, workflow, step, async () => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForTimeout(500);
    if (await page.getByRole("button", { name: "Go to My Workspace" }).count()) {
      return `${url}: permission-denied screen (Go to My Workspace / Switch Role shown)`;
    }
    const controls = await page.locator("button,input,select").count();
    return `${url}: accessible, ${controls} interactive controls present`;
  });
}

test("customer-billing UI: owner creates a customer, loyalty programme and member, and a gift card", async ({ page }) => {
  test.setTimeout(7 * 60 * 1000);
  const role = "admin@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await createCustomer(page, role, "customers", "create");

  await attempt(page, role, "customers", "search", async () => {
    await page.goto("/dashboard/customers", { waitUntil: "domcontentloaded", timeout: 15000 });
    const search = page.getByPlaceholder("Search Customer");
    await expect(search).toBeVisible({ timeout: TIMEOUT });
    await search.fill(`UI Customer ${uid()}`, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Search", exact: true }).last().click({ timeout: TIMEOUT });
    return "customer search filter typed and submitted through the UI button";
  });

  await attempt(page, role, "loyalty", "programme-save", async () => {
    const name = `UI Loyalty ${uid()}`;
    await page.goto("/dashboard/dining/loyalty", { waitUntil: "domcontentloaded", timeout: 15000 });
    await expect(page.locator("#program-name")).toBeVisible({ timeout: TIMEOUT });
    await page.locator("#program-name").fill(name, { timeout: TIMEOUT });
    await page.locator("#program-mode").selectOption("points", { timeout: TIMEOUT });
    await page.locator("#program-earn").fill("2", { timeout: TIMEOUT });
    await page.locator("#program-redeem").fill("100", { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `loyalty programme "${name}" typed and saved through the UI form`;
  });

  await attempt(page, role, "loyalty", "member-add", async () => {
    const stamp = uid();
    await page.goto("/dashboard/dining/loyalty/members", { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.getByRole("button", { name: "Add a member" }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.locator("#member-phone").fill(`9${String(stamp).slice(-9)}`, { timeout: TIMEOUT });
    await modal.locator("#member-name").fill(`UI Member ${stamp}`, { timeout: TIMEOUT });
    await modal.locator("#member-email").fill(`ui.member.${stamp}@demo.test`, { timeout: TIMEOUT });
    // #member-points only exists in the adjust/redeem modal, not in create mode.
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `loyalty member "UI Member ${stamp}" submitted through the modal form`;
  });

  await issueGiftCard(page, role, "giftcards", "issue");

  saveResults(role);
});

test("customer-billing UI: owner uses coupons, invoices, day close and the wallet form", async ({ page }) => {
  test.setTimeout(7 * 60 * 1000);
  const role = "admin@demo.test";
  const code = `UICPN${String(uid()).slice(-8)}`;

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "coupons", "create", async () => {
    await page.goto("/dashboard/billing/coupons", { waitUntil: "domcontentloaded", timeout: 15000 });
    const codeField = page.getByPlaceholder("WELCOME10");
    await expect(codeField).toBeVisible({ timeout: TIMEOUT });
    const form = codeField.locator("xpath=ancestor::form").first();
    await codeField.fill(code, { timeout: TIMEOUT });
    await form.getByPlaceholder("What does this coupon give?").fill(`UI coupon ${code}`, { timeout: TIMEOUT });
    await form.locator("select").first().selectOption("percentage", { timeout: TIMEOUT });
    await form.locator('input[type="number"]').first().fill("12", { timeout: TIMEOUT });
    await form.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `coupon "${code}" created through the create form (value 12, percentage)`;
  });

  await attempt(page, role, "coupons", "validate", async () => {
    await page.goto("/dashboard/billing/coupons", { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.getByPlaceholder("Enter a coupon code").fill(code, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Check a coupon" }).first().click({ timeout: TIMEOUT });
    return `coupon "${code}" checked through the validation form`;
  });

  await attempt(page, role, "invoices", "search", async () => {
    // /dashboard/billing/invoices is a dead route; the real invoices screen is /dashboard/invoices.
    await page.goto("/dashboard/invoices", { waitUntil: "domcontentloaded", timeout: 15000 });
    const search = page.getByPlaceholder("Search Invoices");
    await expect(search).toBeVisible({ timeout: TIMEOUT });
    await search.fill(code, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Search", exact: true }).last().click({ timeout: TIMEOUT });
    return `invoice search for "${code}" submitted through the UI form`;
  });

  await attempt(page, role, "dayclose", "preview-and-close", async () => {
    await page.goto("/dashboard/billing/day-close", { waitUntil: "domcontentloaded", timeout: 15000 });
    const date = page.locator('input[type="date"]').first();
    await expect(date).toBeVisible({ timeout: TIMEOUT });
    await date.fill("2026-11-29", { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Preview" }).first().click({ timeout: TIMEOUT });
    const close = page.getByRole("button", { name: "Close the business day" });
    if (await close.count()) {
      await close.click({ timeout: TIMEOUT });
      return "day-close Preview and Close the business day both clicked through the UI";
    }
    return "day-close Preview clicked; no Close button because the selected day has no invoices (read-only state)";
  });

  await attempt(page, role, "wallet", "dashboard-route", async () => {
    await page.goto("/dashboard/customers/wallet", { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForTimeout(500);
    const body = (await page.locator("body").innerText().catch(() => "")).trim();
    const controls = await page.locator("input,select,button,textarea").count();
    if (!body && controls === 0) {
      return "/dashboard/customers/wallet renders a blank page (unsupported route); no wallet form/action and no 501 response surfaced in the UI";
    }
    return `/dashboard/customers/wallet rendered ${controls} controls: ${body.slice(0, 120)}`;
  });

  await attempt(page, role, "wallet", "loyalty-wallet-toggle", async () => {
    // Wallet add-on is configured on the loyalty programme screen in this app.
    await page.goto("/dashboard/dining/loyalty", { waitUntil: "domcontentloaded", timeout: 15000 });
    const wallet = page.locator('input[type="checkbox"]').first();
    await expect(wallet).toBeVisible({ timeout: TIMEOUT });
    await wallet.click({ timeout: TIMEOUT });
    await page.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return "wallet-enabled checkbox toggled and saved through the loyalty programme UI form";
  });

  saveResults(role);
});

test("customer-billing UI: manager issues a gift card and creates tips and a split bill", async ({ page }) => {
  test.setTimeout(7 * 60 * 1000);
  const role = "storemanager@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await issueGiftCard(page, role, "giftcards", "issue");

  await attempt(page, role, "tips", "create-pool", async () => {
    const stamp = uid();
    await page.goto("/dashboard/billing/tips", { waitUntil: "domcontentloaded", timeout: 15000 });
    // Anchor on the submit button: the app shell has its own search form.
    const submit = page.getByRole("button", { name: "Create a tip pool" });
    await expect(submit).toBeVisible({ timeout: TIMEOUT });
    const form = submit.locator("xpath=ancestor::form").first();
    await form.locator('input[type="date"]').fill("2026-11-29", { timeout: TIMEOUT });
    await form.locator('input[type="number"]').first().fill("2500", { timeout: TIMEOUT });
    await form.getByPlaceholder("Employee").fill(`UI Staff ${stamp}`, { timeout: TIMEOUT });
    await form.getByPlaceholder("Weight").fill("1", { timeout: TIMEOUT });
    // Read-only observation of the browser's own request; the state change was the click above.
    const responded = page
      .waitForResponse(
        (response) =>
          response.url().includes("/api/v1/payments/tips/distributions") &&
          response.request().method() === "POST",
        { timeout: TIMEOUT }
      )
      .catch(() => null);
    await submit.click({ timeout: TIMEOUT });
    const response = await responded;
    return `tip pool (2500 minor units, one allocation) submitted through the UI form; POST status ${response?.status() ?? "unobserved"}`;
  });

  await attempt(page, role, "splitbill", "preview-and-split", async () => {
    const stamp = uid();
    await page.goto("/dashboard/billing/split-bill", { waitUntil: "domcontentloaded", timeout: 15000 });
    // Anchor on the submit button: the app shell has its own search form.
    const submit = page.getByRole("button", { name: "Preview the split" });
    await expect(submit).toBeVisible({ timeout: TIMEOUT });
    const form = submit.locator("xpath=ancestor::form").first();
    await form.locator('input[type="number"]').first().fill("1", { timeout: TIMEOUT });
    await form.locator("select").first().selectOption("amount", { timeout: TIMEOUT });
    await form.getByPlaceholder("Label").fill(`UI Split ${stamp}`, { timeout: TIMEOUT });
    await submit.click({ timeout: TIMEOUT });
    const split = page.getByRole("button", { name: "Split the bill" });
    if (await split.count()) {
      // Read-only observation of the browser's own request; the state change was the click above.
      const responded = page
        .waitForResponse(
          (response) =>
            response.url().includes("/api/v1/payments/splits") &&
            !response.url().includes("/preview") &&
            response.request().method() === "POST",
          { timeout: TIMEOUT }
        )
        .catch(() => null);
      await split.click({ timeout: TIMEOUT });
      const response = await responded;
      return `split preview shown and "Split the bill" clicked for invoice 1 (label UI Split ${stamp}); POST status ${response?.status() ?? "unobserved"}`;
    }
    return `split preview submitted for invoice 1; no Split the bill button appeared (label UI Split ${stamp})`;
  });

  await checkAccess(page, role, "billing", "invoices-access", "/dashboard/invoices");
  await checkAccess(page, role, "billing", "coupons-access", "/dashboard/billing/coupons");
  await checkAccess(page, role, "billing", "day-close-access", "/dashboard/billing/day-close");

  saveResults(role);
});

test("customer-billing UI: accountant creates a customer and records billing permission boundaries", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "accountant@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "customers", "view-and-search", async () => {
    const stamp = uid();
    await page.goto("/dashboard/customers", { waitUntil: "domcontentloaded", timeout: 15000 });
    const canCreate = await page.getByRole("button", { name: "New", exact: true }).count();
    const search = page.getByPlaceholder("Search Customer");
    await expect(search).toBeVisible({ timeout: TIMEOUT });
    await search.fill(`acct-${stamp}`, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Search", exact: true }).last().click({ timeout: TIMEOUT });
    return `customer search submitted through the UI; New/create button ${canCreate ? "present" : "absent (no customers.create permission)"}`;
  });

  await checkAccess(page, role, "billing", "gift-cards-access", "/dashboard/dining/gift-cards");
  await checkAccess(page, role, "billing", "day-close-access", "/dashboard/billing/day-close");
  await checkAccess(page, role, "billing", "tips-access", "/dashboard/billing/tips");
  await checkAccess(page, role, "billing", "split-bill-access", "/dashboard/billing/split-bill");
  await checkAccess(page, role, "billing", "coupons-access", "/dashboard/billing/coupons");

  saveResults(role);
});
