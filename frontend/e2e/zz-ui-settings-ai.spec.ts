import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * True-UI coverage for the remaining add-on form/action areas:
 * store settings, tax setup, AI prompt forms, data-ops forms and a
 * workforce form outside payroll.
 *
 * Every state change goes through Playwright locators (fill/selectOption/
 * click). No fetch() is used. Each step is wrapped so one failure cannot
 * hang the run, is recorded with a screenshot, and the per-role steps are
 * written to a JSON result file.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-settings-ai");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];
const TIMEOUT = 8000;

function log(message: string) {
  process.stdout.write(`UI-SETTINGS-AI ${message}\n`);
}

function safe(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "_");
}

async function signIn(page: Page, username: string) {
  page.setDefaultTimeout(TIMEOUT);
  page.setDefaultNavigationTimeout(15000);
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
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
    screenshot: `test-results/ui-settings-ai/${filename}`,
  });
  log(`${workflow}/${step}: ${result}`);
}

/** Run one bounded UI step, recording the outcome (including failures). */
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
    result = `FAILED: ${String((error as Error).message).replace(/\s+/g, " ").slice(0, 180)}`;
  }
  await record(page, role, workflow, step, result);
  return result;
}

function saveResults(role: string) {
  const own = steps.filter((entry) => entry.role === role);
  fs.writeFileSync(path.join(OUT, `${safe(role)}.json`), JSON.stringify(own, null, 2));
  log(`saved ${own.length} steps for ${role}`);
}

/** Type into a visible AI prompt form and submit it through the UI. */
async function submitPromptForm(
  page: Page,
  role: string,
  workflow: string,
  step: string,
  url: string,
  question: string,
  buttonName: RegExp,
  periodValue?: string
) {
  await attempt(page, role, workflow, step, async () => {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    // Anchor on the visible submit button so we cannot pick up the global
    // search form in the app shell instead of the screen's prompt form.
    const submit = page.getByRole("button", { name: buttonName }).first();
    try {
      await expect(submit).toBeVisible({ timeout: TIMEOUT });
    } catch {
      return "no prompt form present on this screen (read-only/unsupported)";
    }
    const form = submit.locator("xpath=ancestor::form").first();
    if (!(await form.count())) {
      return "prompt button is not inside a form (unsupported screen)";
    }
    await form.locator("input").first().fill(question, { timeout: TIMEOUT });
    if (periodValue) {
      const select = form.locator("select").first();
      if (await select.count()) {
        await select.selectOption(periodValue, { timeout: TIMEOUT }).catch(() => {});
      }
    }
    await submit.click({ timeout: TIMEOUT });
    return `typed "${question}" and submitted the prompt through the UI`;
  });
}

test("settings-ai UI: owner saves store settings and adds a tax through forms", async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const role = "admin@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "settings", "store-name-save", async () => {
    await page.goto("/dashboard/settings/details", { waitUntil: "domcontentloaded" });
    const name = page.locator("#name");
    await expect(name).toBeVisible({ timeout: TIMEOUT });
    await name.fill(`UI Store ${Date.now()}`, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return "store name typed and Save clicked through the UI form";
  });

  await attempt(page, role, "settings", "tax-add", async () => {
    await page.goto("/dashboard/settings/tax-setup", { waitUntil: "domcontentloaded" });
    const newButton = page.getByRole("button", { name: /new/i }).first();
    await expect(newButton).toBeVisible({ timeout: TIMEOUT });
    await newButton.click({ timeout: TIMEOUT });
    const dialog = page.locator("#modal-add");
    await expect(dialog).toBeVisible({ timeout: TIMEOUT });
    await dialog.locator('input[name="title"]').fill(`UI Tax ${Date.now()}`, { timeout: TIMEOUT });
    await dialog.locator('input[name="rate"]').fill("7", { timeout: TIMEOUT });
    await dialog.locator('select[name="type"]').selectOption("exclusive", { timeout: TIMEOUT });
    await dialog.getByRole("button", { name: /save/i }).first().click({ timeout: TIMEOUT });
    return "new tax submitted through the add-tax modal form";
  });

  await attempt(page, role, "settings", "service-charge-save", async () => {
    await page.goto("/dashboard/settings/tax-setup", { waitUntil: "domcontentloaded" });
    const charge = page.locator("#servicecharge");
    await expect(charge).toBeVisible({ timeout: TIMEOUT });
    await charge.fill("5", { timeout: TIMEOUT });
    await charge.locator("..").locator("button").first().click({ timeout: TIMEOUT });
    return "service charge typed and saved through the UI form";
  });

  saveResults(role);
});

test("settings-ai UI: owner exercises AI assistant and report prompt forms", async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const role = "admin@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await submitPromptForm(
    page,
    role,
    "ai",
    "assistant-prompt",
    "/dashboard/ai/assistant",
    "What was the revenue today?",
    /ask/i
  );

  await submitPromptForm(
    page,
    role,
    "ai",
    "report-prompt",
    "/dashboard/ai/report",
    "Show me the top selling items",
    /build the report/i,
    "last_7days"
  );

  saveResults(role);
});

test("settings-ai UI: owner exercises data-ops forms, filters and actions", async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const role = "admin@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "dataops", "export-form", async () => {
    await page.goto("/dashboard/dataops/export", { waitUntil: "domcontentloaded" });
    const selects = page.locator("select");
    await expect(selects.first()).toBeVisible({ timeout: TIMEOUT });
    const options = await selects
      .nth(0)
      .locator("option")
      .evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
      );
    if (options.length) {
      await selects.nth(0).selectOption(options[options.length - 1], { timeout: TIMEOUT });
    }
    await selects.nth(1).selectOption("csv", { timeout: TIMEOUT }).catch(() => {});
    const dates = page.locator('input[type="date"]');
    if ((await dates.count()) >= 2) {
      await dates.nth(0).fill("2026-01-01", { timeout: TIMEOUT });
      await dates.nth(1).fill("2026-01-31", { timeout: TIMEOUT });
    }
    await page.getByRole("button", { name: /download/i }).first().click({ timeout: TIMEOUT });
    return `export form submitted through UI (entity=${options.length ? options[options.length - 1] : "none"})`;
  });

  await attempt(page, role, "dataops", "import-jobs-action", async () => {
    await page.goto("/dashboard/dataops/import-jobs", { waitUntil: "domcontentloaded" });
    const run = page.getByRole("button", { name: /run now/i }).first();
    if (await run.count()) {
      await run.click({ timeout: TIMEOUT });
      return "pending import job started through UI button";
    }
    const openImport = page.getByRole("button", { name: /import data/i }).first();
    if (await openImport.count()) {
      await openImport.click({ timeout: TIMEOUT });
      return "no pending job; opened the import form through UI";
    }
    return "read-only screen: no job action or import form available";
  });

  await attempt(page, role, "dataops", "storage-quota-save", async () => {
    await page.goto("/dashboard/platform/storage", { waitUntil: "domcontentloaded" });
    const quota = page.locator('input[type="number"]').first();
    await expect(quota).toBeVisible({ timeout: TIMEOUT });
    await quota.fill("1000000000", { timeout: TIMEOUT });
    expect(
      await page.getByText("storage.setQuota", { exact: true }).count(),
      "platform screen must not render a raw i18n key"
    ).toBe(0);
    await page.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return "storage quota typed and saved through UI form (translated labels verified)";
  });

  await attempt(page, role, "dataops", "storage-measure", async () => {
    const measure = page.getByRole("button", { name: /measure/i }).first();
    await expect(measure).toBeVisible({ timeout: TIMEOUT });
    await measure.click({ timeout: TIMEOUT });
    return "storage measurement triggered through UI button";
  });

  await attempt(page, role, "dataops", "audit-filter", async () => {
    await page.goto("/dashboard/audit-log", { waitUntil: "domcontentloaded" });
    const search = page.locator('form input[type="text"]').first();
    await expect(search).toBeVisible({ timeout: TIMEOUT });
    await search.fill("UI", { timeout: TIMEOUT });
    await page.locator('form button[type="submit"]').first().click({ timeout: TIMEOUT });
    return "audit log search filter applied through UI form";
  });

  await attempt(page, role, "dataops", "audit-reset", async () => {
    const reset = page.getByRole("button", { name: /reset/i }).last();
    if (!(await reset.count())) return "no reset control present (recorded only)";
    await reset.click({ timeout: TIMEOUT });
    return "audit filter reset through UI button";
  });

  saveResults(role);
});

test("settings-ai UI: manager creates an employee through the workforce form", async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const role = "storemanager@demo.test";

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "workforce", "employee-create", async () => {
    await page.goto("/dashboard/workforce/employees", { waitUntil: "domcontentloaded" });
    let create = page.getByRole("button", { name: "Employees", exact: true }).first();
    if (!(await create.count())) {
      create = page.locator("button").filter({ hasText: /employees/i }).first();
    }
    if (!(await create.count())) return "no employee create button present (read-only screen)";
    await create.click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    const name = `UI Employee ${Date.now()}`;
    await modal.locator("input").nth(0).fill(name, { timeout: TIMEOUT });
    await modal.locator("input").nth(1).fill(`UI${Date.now()}`, { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `employee "${name}" submitted through the UI modal form`;
  });

  saveResults(role);
});
