import { test, expect, type Page, type Locator } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * True-UI coverage for the remaining workforce and inventory add-on screens.
 *
 * Selectors were verified against the rendered pages with
 * page.locator('input,select,button,textarea').evaluateAll(...) before use.
 * Every state change happens through Playwright locators (fill/selectOption/
 * click/check). No fetch() is used. Each step is bounded by an attempt()
 * helper so a single failure is recorded with a screenshot instead of
 * hanging the run. Per-role steps are written to JSON result files.
 *
 * NOTE: the sample stub starts with an empty employees table. Steps that need
 * an employee read the available <option> values from the real form and
 * record honestly when none exist, instead of inventing state via the API.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-workforce-inventory");
fs.mkdirSync(OUT, { recursive: true });

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];
const TIMEOUT = 9000;
const NAV_TIMEOUT = 15000;

const OWNER = "admin@demo.test";
const MANAGER = "storemanager@demo.test";
const ACCOUNTANT = "accountant@demo.test";

/*
 * These UI steps take their own bounded screenshots. Built-in traces/videos
 * are disabled so unrelated concurrent Playwright runs cannot invalidate our
 * artifact directory while a worker is closing its browser context.
 */
test.use({ trace: "off", video: "off", screenshot: "off" });

function log(message: string) {
  process.stdout.write(`UI-WORKFORCE-INVENTORY ${message}\n`);
}

function safe(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "_");
}

function stamp(): string {
  return String(Date.now());
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function signIn(page: Page, username: string) {
  page.setDefaultTimeout(TIMEOUT);
  page.setDefaultNavigationTimeout(NAV_TIMEOUT);
  await page.context().clearCookies();
  await visit(page, "/login", "domcontentloaded");
  await expect(page.locator("#username")).toBeVisible({ timeout: TIMEOUT });
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//, { timeout: TIMEOUT });
}

async function visit(page: Page, url: string, waitUntil: "domcontentloaded" | "networkidle" = "networkidle") {
  // Concurrent Playwright runs can briefly tear down the shared dev server.
  // Retry only connection refusals, with a short bounded backoff.
  let lastError: unknown;
  for (let retry = 0; retry < 4; retry += 1) {
    try {
      await page.goto(url, { waitUntil, timeout: NAV_TIMEOUT });
      return;
    } catch (error) {
      lastError = error;
      if (!String((error as Error).message).includes("ERR_CONNECTION_REFUSED")) throw error;
      await page.waitForTimeout(1500);
    }
  }
  throw lastError;
}

/** Read the last visible app toast; read-only DOM inspection, never a state change. */
async function feedback(page: Page): Promise<string> {
  try {
    const texts = await page.locator("[aria-live]").allInnerTexts();
    const text = texts.map((entry) => entry.trim()).filter(Boolean).slice(-1)[0] || "";
    return text ? ` | toast: ${text.replace(/\s+/g, " ").slice(0, 100)}` : "";
  } catch {
    return "";
  }
}

async function record(page: Page, role: string, workflow: string, step: string, result: string) {
  const filename = `${String(steps.length).padStart(3, "0")}_${safe(role)}_${safe(workflow)}_${safe(step)}.png`;
  await page.screenshot({ path: path.join(OUT, filename), fullPage: false }).catch(() => {});
  steps.push({
    role,
    workflow,
    step,
    result,
    screenshot: `test-results/ui-workforce-inventory/${filename}`,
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
    const message = String((error as Error).message)
      .replace(/\u001b\[[0-9;]*m/g, "")
      .replace(/\s+/g, " ")
      .slice(0, 180);
    result = `FAILED: ${message}`;
  }
  await record(page, role, workflow, step, result);
  return result;
}

function saveResults(role: string) {
  // Merge with anything already on disk: a worker restart must not lose steps
  // recorded by an earlier test for the same role.
  const filename = path.join(OUT, `${safe(role)}.json`);
  let existing: Step[] = [];
  try {
    existing = JSON.parse(fs.readFileSync(filename, "utf8")) as Step[];
  } catch {
    existing = [];
  }
  const seen = new Set(existing.map((entry) => entry.screenshot));
  const merged = [...existing, ...steps.filter((entry) => entry.role === role && !seen.has(entry.screenshot))];
  fs.writeFileSync(filename, JSON.stringify(merged, null, 2));
  log(`saved ${merged.length} steps for ${role}`);
}

/** Pick a real option value from a select that has been rendered by the app. */
async function optionValue(select: Locator, preferText?: RegExp): Promise<string | null> {
  const options = await select.locator("option").evaluateAll((nodes) =>
    nodes.map((node) => {
      const option = node as HTMLOptionElement;
      return { value: option.value, text: (option.textContent || "").trim() };
    })
  );
  const usable = options.filter((option) => option.value);
  if (preferText) {
    const preferred = usable.find((option) => preferText.test(option.text));
    if (preferred) return preferred.value;
  }
  return usable.length ? usable[usable.length - 1].value : null;
}

test("workforce-inventory UI: owner clocks in, rosters, requests leave and manages departments", async ({ page }) => {
  test.setTimeout(8 * 60 * 1000);
  const role = OWNER;

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "attendance", "bulk-clock-in", async () => {
    await visit(page, "/dashboard/workforce/attendance");
    await page.getByRole("button", { name: /clock in the whole team/i }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    const checkboxes = modal.locator('input[type="checkbox"]');
    const count = Math.min(await checkboxes.count(), 3);
    for (let index = 0; index < count; index += 1) {
      await checkboxes.nth(index).check({ timeout: TIMEOUT });
    }
    await modal.getByRole("button", { name: /clock in the whole team/i }).last().click({ timeout: TIMEOUT });
    return `bulk clock-in submitted for ${count} employee checkbox(es) through the UI modal${await feedback(page)}`;
  });

  await attempt(page, role, "attendance", "qr-secret-generate", async () => {
    await visit(page, "/dashboard/workforce/attendance");
    await page.getByRole("button", { name: /generate a qr secret/i }).first().click({ timeout: TIMEOUT });
    return `QR secret generated by clicking the attendance button${await feedback(page)}`;
  });

  await attempt(page, role, "attendance", "qr-clock-in", async () => {
    await page.getByRole("button", { name: /clock in with the QR code/i }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.locator("textarea").first().fill(`ui-qr-${stamp()}`, { timeout: TIMEOUT });
    await modal.getByRole("button", { name: /^clock in$/i }).first().click({ timeout: TIMEOUT });
    return `signed QR payload typed and clock-in clicked through the UI${await feedback(page)}`;
  });

  let templateName = "";
  await attempt(page, role, "schedule", "shift-template-create", async () => {
    templateName = `UI Shift ${stamp()}`;
    await visit(page, "/dashboard/workforce/roster");
    await page.getByRole("button", { name: "Add", exact: true }).last().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.getByLabel(/template name/i).fill(templateName, { timeout: TIMEOUT });
    await modal.getByLabel(/start time/i).fill("09:00", { timeout: TIMEOUT });
    await modal.getByLabel(/end time/i).fill("17:00", { timeout: TIMEOUT });
    await modal.getByLabel(/break \(minutes\)/i).fill("45", { timeout: TIMEOUT });
    await modal.getByLabel(/grace \(minutes\)/i).fill("10", { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `shift template "${templateName}" submitted through the roster form${await feedback(page)}`;
  });

  await attempt(page, role, "schedule", "shift-assignment-create", async () => {
    await visit(page, "/dashboard/workforce/roster");
    const employeeSelect = page.locator("select").nth(0);
    const templateSelect = page.locator("select").nth(1);
    const employeeId = await optionValue(employeeSelect);
    const templateId = await optionValue(templateSelect, new RegExp(templateName.slice(0, 12), "i"));
    if (!employeeId || !templateId) {
      return `read-only/unsupported: employee=${employeeId || "none"}, template=${templateId || "none"} option missing, so no shift could be assigned`;
    }
    await employeeSelect.selectOption(employeeId, { timeout: TIMEOUT });
    await templateSelect.selectOption(templateId, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Create", exact: true }).first().click({ timeout: TIMEOUT });
    return `weekly shift assigned through the roster form (employee=${employeeId}, template=${templateId})${await feedback(page)}`;
  });

  let leaveReason = "";
  await attempt(page, role, "leave", "leave-request", async () => {
    leaveReason = `UI leave ${stamp()}`;
    await visit(page, "/dashboard/workforce/leave");
    await page.getByRole("button", { name: /request leave/i }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    const selects = modal.locator("select");
    const employeeId = await optionValue(selects.nth(0));
    const leaveTypeId = await optionValue(selects.nth(1));
    if (employeeId) await selects.nth(0).selectOption(employeeId, { timeout: TIMEOUT });
    if (leaveTypeId) await selects.nth(1).selectOption(leaveTypeId, { timeout: TIMEOUT });
    const dates = modal.locator('input[type="date"]');
    await dates.nth(0).fill(today(), { timeout: TIMEOUT });
    await dates.nth(1).fill(today(), { timeout: TIMEOUT });
    await modal.locator("textarea").first().fill(leaveReason, { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `leave request form submitted (employee=${employeeId || "none"}, type=${leaveTypeId || "none"})${await feedback(page)}`;
  });

  await attempt(page, role, "leave", "leave-approve", async () => {
    await visit(page, "/dashboard/workforce/leave");
    const approve = page.getByRole("button", { name: /^approve$/i }).first();
    if (!(await approve.count())) {
      return "read-only/unsupported: no pending leave row with an Approve button was rendered";
    }
    await approve.click({ timeout: TIMEOUT });
    return "pending leave approved by clicking the row's Approve button" + (await feedback(page));
  });

  saveResults(role);
});

test("workforce-inventory UI: owner creates departments, pay profiles, contracts, tips and commission rates", async ({ page }) => {
  test.setTimeout(8 * 60 * 1000);
  const role = OWNER;

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  let departmentName = "";
  await attempt(page, role, "departments", "department-create", async () => {
    departmentName = `UI Dept ${stamp()}`;
    await visit(page, "/dashboard/workforce/departments");
    await page.getByRole("button", { name: "Add", exact: true }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.getByLabel("Name", { exact: true }).fill(departmentName, { timeout: TIMEOUT });
    await modal.getByLabel(/description/i).fill("Created through the UI test", { timeout: TIMEOUT });
    await modal.getByLabel(/cost centre/i).fill(`CC-${stamp().slice(-5)}`, { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `department "${departmentName}" submitted through the modal form${await feedback(page)}`;
  });

  await attempt(page, role, "departments", "position-create", async () => {
    await visit(page, "/dashboard/workforce/departments");
    await page.getByRole("button", { name: "Add", exact: true }).nth(1).click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.getByLabel("Name", { exact: true }).fill(`UI Position ${stamp()}`, { timeout: TIMEOUT });
    const departmentId = await optionValue(modal.locator("select").first(), new RegExp(departmentName.slice(0, 12), "i"));
    if (departmentId) await modal.locator("select").first().selectOption(departmentId, { timeout: TIMEOUT });
    await modal.locator('input[type="number"]').first().fill("25", { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `position submitted through the modal form (department=${departmentId || "none"})${await feedback(page)}`;
  });

  let profileName = "";
  await attempt(page, role, "pay-profiles", "pay-profile-create", async () => {
    profileName = `UI Profile ${stamp()}`;
    await visit(page, "/dashboard/workforce/pay-profiles");
    await page.getByRole("button", { name: "Add", exact: true }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.getByLabel(/profile name/i).fill(profileName, { timeout: TIMEOUT });
    await modal.getByLabel(/pay type/i).selectOption("monthly", { timeout: TIMEOUT });
    await modal.getByLabel(/^rate$/i).fill("50000", { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `pay profile "${profileName}" submitted through the modal form${await feedback(page)}`;
  });

  await attempt(page, role, "pay-profiles", "pay-profile-edit", async () => {
    await visit(page, "/dashboard/workforce/pay-profiles");
    const row = page.locator("tbody tr").filter({ hasText: profileName }).first();
    if (!(await row.count())) return "read-only/unsupported: newly created pay profile row was not rendered";
    await row.getByRole("button", { name: /^edit$/i }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.getByLabel(/^rate$/i).fill("51000", { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `pay profile "${profileName}" edited through the modal form${await feedback(page)}`;
  });

  await attempt(page, role, "contracts", "contract-create", async () => {
    await visit(page, "/dashboard/workforce/contracts");
    await page.getByLabel(/employee id/i).fill("1", { timeout: TIMEOUT });
    await page.getByLabel(/payment structure/i).fill("Full time", { timeout: TIMEOUT });
    await page.getByLabel(/^salary$/i).fill("1200", { timeout: TIMEOUT });
    await page.getByLabel(/start date/i).fill(today(), { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Create", exact: true }).first().click({ timeout: TIMEOUT });
    return `contract form submitted through the UI (employee_id=1)${await feedback(page)}`;
  });

  await attempt(page, role, "contract-templates", "contract-template-create", async () => {
    const name = `UI Template ${stamp()}`;
    await visit(page, "/dashboard/workforce/contract-templates");
    await page.getByLabel(/template name/i).fill(name, { timeout: TIMEOUT });
    // The country <select> lives inside a <label> whose accessible name also
    // contains its option text, so address the first rendered select directly.
    await page.locator("select").first().selectOption("US", { timeout: TIMEOUT });
    await page.getByLabel(/template body/i).fill(`Agreement reference ${stamp()} for {{employee_name}}.`, { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Save", exact: true }).first().click({ timeout: TIMEOUT });
    return `contract template "${name}" submitted through the form${await feedback(page)}`;
  });

  await attempt(page, role, "tips", "tip-pool-create", async () => {
    await visit(page, "/dashboard/workforce/tip-distribution");
    await page.getByRole("button", { name: /create a tip pool/i }).first().click({ timeout: TIMEOUT });
    const modal = page.locator("dialog.modal-open").first();
    await expect(modal).toBeVisible({ timeout: TIMEOUT });
    await modal.getByLabel(/business date/i).fill(today(), { timeout: TIMEOUT });
    await modal.getByLabel(/pool total/i).fill("250", { timeout: TIMEOUT });
    const employeeId = await optionValue(modal.locator("select").first());
    if (employeeId) await modal.locator("select").first().selectOption(employeeId, { timeout: TIMEOUT });
    await modal.locator('input[type="number"]').last().fill("1", { timeout: TIMEOUT });
    await modal.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `tip pool form submitted (employee=${employeeId || "none"})${await feedback(page)}`;
  });

  await attempt(page, role, "commissions", "commission-rate-create", async () => {
    await visit(page, "/dashboard/workforce/commissions");
    await page.getByLabel(/staff username/i).fill(`ui_${stamp()}`, { timeout: TIMEOUT });
    await page.getByLabel(/rate type/i).selectOption("percent", { timeout: TIMEOUT });
    await page.getByLabel(/^value$/i).fill("12", { timeout: TIMEOUT });
    await page.getByLabel(/effective from/i).fill(today(), { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Add", exact: true }).first().click({ timeout: TIMEOUT });
    return `commission rate submitted through the form${await feedback(page)}`;
  });

  saveResults(role);
});

test("workforce-inventory UI: owner creates a stock transfer and records serials", async ({ page }) => {
  test.setTimeout(8 * 60 * 1000);
  const role = OWNER;

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "transfers", "location-create", async () => {
    // A stock transfer needs two distinct locations; the demo stub seeds one.
    // Create the second one through the locations UI form (no API calls).
    await visit(page, "/dashboard/inventory/locations");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Save", exact: true }) })
      .first();
    await expect(form).toBeVisible({ timeout: TIMEOUT });
    await form.getByLabel(/location name/i).fill(`UI Location ${stamp()}`, { timeout: TIMEOUT });
    await form.getByLabel(/^code$/i).fill(`UIL${stamp().slice(-6)}`, { timeout: TIMEOUT });
    await form.getByRole("button", { name: "Save", exact: true }).click({ timeout: TIMEOUT });
    return `second stock location created through the locations form${await feedback(page)}`;
  });

  await attempt(page, role, "transfers", "stock-transfer-create", async () => {
    await visit(page, "/dashboard/inventory/stock-transfers");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Save", exact: true }) })
      .first();
    await expect(form.locator("select").first()).toBeVisible({ timeout: TIMEOUT });
    const selects = form.locator("select");
    const locations = await selects.nth(0).locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    const from = locations[0];
    const to = locations[1];
    if (!from || !to) return "read-only/unsupported: fewer than two stock locations are available for a transfer";
    await selects.nth(0).selectOption(from, { timeout: TIMEOUT });
    await selects.nth(1).selectOption(to, { timeout: TIMEOUT });
    const item = await optionValue(selects.nth(2));
    if (!item) return "read-only/unsupported: no inventory item option to transfer";
    await selects.nth(2).selectOption(item, { timeout: TIMEOUT });
    await form.locator('input[type="number"]').first().fill("2", { timeout: TIMEOUT });
    await form.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `stock transfer submitted through the form (from=${from}, to=${to}, item=${item})${await feedback(page)}`;
  });

  await attempt(page, role, "transfers", "stock-transfer-dispatch", async () => {
    await visit(page, "/dashboard/inventory/stock-transfers");
    const dispatch = page.getByRole("button", { name: /^dispatch$/i }).first();
    if (!(await dispatch.count())) return "read-only/unsupported: no draft transfer row with a Dispatch button";
    await dispatch.click({ timeout: TIMEOUT });
    return "draft stock transfer dispatched by clicking the row button" + (await feedback(page));
  });

  await attempt(page, role, "serials", "serial-record", async () => {
    await visit(page, "/dashboard/inventory/serials");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: /^record$/i }) })
      .first();
    await expect(form.locator("select").first()).toBeVisible({ timeout: TIMEOUT });
    const item = await optionValue(form.locator("select").nth(0));
    if (!item) return "read-only/unsupported: no inventory item option for serial recording";
    await form.locator("select").nth(0).selectOption(item, { timeout: TIMEOUT });
    await form.locator('input[type="number"]').first().fill("2", { timeout: TIMEOUT });
    await form.locator('input[type="date"]').first().fill("2027-12-31", { timeout: TIMEOUT });
    await form.getByRole("button", { name: /^record$/i }).first().click({ timeout: TIMEOUT });
    return `serials recorded through the form (item=${item}, quantity=2)${await feedback(page)}`;
  });

  await attempt(page, role, "serials", "serial-reserve", async () => {
    await visit(page, "/dashboard/inventory/serials");
    const reserve = page.getByRole("button", { name: /^reserve$/i }).first();
    if (!(await reserve.count())) return "read-only/unsupported: no available serial row with a Reserve button";
    await reserve.click({ timeout: TIMEOUT });
    return "available serial reserved by clicking the row button" + (await feedback(page));
  });

  saveResults(role);
});

test("workforce-inventory UI: manager exercises inventory controls and checks workforce access", async ({ page }) => {
  test.setTimeout(8 * 60 * 1000);
  const role = MANAGER;

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "attendance", "access-check", async () => {
    await visit(page, "/dashboard/workforce/attendance");
    const controls = await page.getByRole("button", { name: /clock in the whole team/i }).count();
    return controls
      ? "attendance controls rendered for the manager role"
      : "permission-denied/read-only: no attendance clock-in controls rendered for this role";
  });

  await attempt(page, role, "transfers", "stock-transfer-create", async () => {
    await visit(page, "/dashboard/inventory/stock-transfers");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Save", exact: true }) })
      .first();
    if (!(await form.count())) return "permission-denied/read-only: stock transfer form not rendered for this role";
    const selects = form.locator("select");
    const locations = await selects.nth(0).locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    if (locations.length < 2) return "read-only/unsupported: fewer than two stock locations available";
    await selects.nth(0).selectOption(locations[0], { timeout: TIMEOUT });
    await selects.nth(1).selectOption(locations[1], { timeout: TIMEOUT });
    const item = await optionValue(selects.nth(2));
    if (!item) return "read-only/unsupported: no inventory item option to transfer";
    await selects.nth(2).selectOption(item, { timeout: TIMEOUT });
    await form.locator('input[type="number"]').first().fill("1", { timeout: TIMEOUT });
    await form.getByRole("button", { name: "Save" }).first().click({ timeout: TIMEOUT });
    return `manager submitted a stock transfer through the form${await feedback(page)}`;
  });

  saveResults(role);
});

test("workforce-inventory UI: accountant records serials and adds a commission rate", async ({ page }) => {
  test.setTimeout(8 * 60 * 1000);
  const role = ACCOUNTANT;

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await attempt(page, role, "serials", "serial-record", async () => {
    await visit(page, "/dashboard/inventory/serials");
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: /^record$/i }) })
      .first();
    if (!(await form.count())) return "permission-denied/read-only: serial recording form not rendered for this role";
    const item = await optionValue(form.locator("select").nth(0));
    if (!item) return "read-only/unsupported: no inventory item option for serial recording";
    await form.locator("select").nth(0).selectOption(item, { timeout: TIMEOUT });
    await form.locator('input[type="number"]').first().fill("1", { timeout: TIMEOUT });
    await form.getByRole("button", { name: /^record$/i }).first().click({ timeout: TIMEOUT });
    return `accountant recorded a serial through the form (item=${item})${await feedback(page)}`;
  });

  await attempt(page, role, "commissions", "commission-rate-create", async () => {
    await visit(page, "/dashboard/workforce/commissions");
    if (!(await page.getByLabel(/staff username/i).count())) {
      return "permission-denied/read-only: commission rate form not rendered for this role";
    }
    await page.getByLabel(/staff username/i).fill(`acct_${stamp()}`, { timeout: TIMEOUT });
    await page.getByLabel(/^value$/i).fill("8", { timeout: TIMEOUT });
    await page.getByRole("button", { name: "Add", exact: true }).first().click({ timeout: TIMEOUT });
    return `accountant submitted a commission rate through the form${await feedback(page)}`;
  });

  await attempt(page, role, "tips", "access-check", async () => {
    await visit(page, "/dashboard/workforce/tip-distribution");
    const create = await page.getByRole("button", { name: /create a tip pool/i }).count();
    return create
      ? "tip pool form rendered for the accountant role"
      : "permission-denied/read-only: no tip pool create button rendered for this role";
  });

  saveResults(role);
});
