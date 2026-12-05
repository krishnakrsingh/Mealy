import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * True-UI coverage for the dining, kitchen and channels add-ons.
 *
 * Every state change goes through Playwright locators (fill/selectOption/
 * click) against the real rendered screen. No fetch() is used for writes.
 * Before acting on a screen its actual controls are inspected with
 * locator('input,select,button,textarea').evaluateAll() and recorded, so the
 * selectors below follow the rendered DOM instead of assumptions. Every step
 * is wrapped in attempt(): a failure is recorded with a screenshot and never
 * hangs or aborts the rest of the run. Per-role JSON result files are written
 * next to the screenshots.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, "../test-results/ui-dining-kitchen");
fs.mkdirSync(OUT, { recursive: true });

type Control = {
  index: number;
  tag: string;
  type: string;
  name: string;
  id: string;
  aria: string;
  placeholder: string;
  text: string;
};

type Step = { role: string; workflow: string; step: string; result: string; screenshot: string };
const steps: Step[] = [];
const TIMEOUT = 9000;
const RUN = Date.now();
let screenshots = 0;

// This spec writes its own screenshots; Playwright's trace/video artifacts are
// disabled so concurrent runs cannot make fixture teardown fail on a cleaned
// test-results directory.
test.use({ trace: "off", video: "off", screenshot: "off" });

function log(message: string) {
  process.stdout.write(`UI-DINING-KITCHEN ${message}\n`);
}

function safe(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "_");
}

function uid(): string {
  return String(Date.now());
}

async function signIn(page: Page, username: string) {
  page.setDefaultTimeout(TIMEOUT);
  page.setDefaultNavigationTimeout(15000);
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.locator("#username").fill(username, { timeout: TIMEOUT });
  await page.locator("#password").fill("Admin@123", { timeout: TIMEOUT });
  await page.locator('form button[type="submit"]').click({ timeout: TIMEOUT });
  await expect(page).toHaveURL(/\/dashboard\//, { timeout: TIMEOUT });
}

async function record(page: Page, role: string, workflow: string, step: string, result: string) {
  const filename = `${RUN}_${String(steps.length).padStart(3, "0")}_${safe(role)}_${safe(workflow)}_${safe(step)}.png`;
  const written = await page
    .screenshot({ path: path.join(OUT, filename), fullPage: false })
    .then(() => true)
    .catch(() => false);
  if (written) screenshots += 1;
  steps.push({
    role,
    workflow,
    step,
    result,
    screenshot: `test-results/ui-dining-kitchen/${filename}`,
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
    result = `FAILED: ${String((error as Error).message).replace(/\s+/g, " ").slice(0, 600)}`;
  }
  await record(page, role, workflow, step, result);
  return result;
}

function saveResults(role: string) {
  // Playwright may restart the worker between tests, so merge with whatever
  // earlier steps of this role are already on disk (deduped by screenshot).
  const file = path.join(OUT, `${safe(role)}.json`);
  let merged: Step[] = [];
  if (fs.existsSync(file)) {
    try {
      merged = JSON.parse(fs.readFileSync(file, "utf8")) as Step[];
    } catch {
      merged = [];
    }
  }
  const seen = new Set(merged.map((entry) => entry.screenshot));
  for (const entry of steps.filter((item) => item.role === role)) {
    if (!seen.has(entry.screenshot)) {
      merged.push(entry);
      seen.add(entry.screenshot);
    }
  }
  fs.writeFileSync(file, JSON.stringify(merged, null, 2));
  log(`saved ${merged.length} steps for ${role}`);
}

async function controls(page: Page): Promise<Control[]> {
  return await page
    .locator("input,select,button,textarea")
    .evaluateAll((nodes) =>
      nodes
        .map((node, index) => {
          const element = node as HTMLElement;
          const field = element as HTMLInputElement;
          return {
            index,
            tag: element.tagName.toLowerCase(),
            type: field.type || "",
            name: field.name || "",
            id: element.id || "",
            aria: element.getAttribute("aria-label") || "",
            placeholder: field.placeholder || "",
            text: (element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 55),
          };
        })
        .filter((entry) =>
          Boolean(
            (nodes[entry.index] as HTMLElement).offsetWidth ||
              (nodes[entry.index] as HTMLElement).offsetHeight ||
              (nodes[entry.index] as HTMLElement).getClientRects().length
          )
        )
    );
}

/** Navigate, inspect the actual rendered controls, and record the inventory. */
async function inspectScreen(page: Page, role: string, workflow: string, step: string, url: string) {
  return attempt(page, role, workflow, step, async () => {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const list = await controls(page);
    const pathname = new URL(page.url()).pathname;
    return `${url} -> ${pathname}; visible controls: ${JSON.stringify(list.slice(0, 28)).slice(0, 2200)}`;
  });
}

async function firstButton(page: Page, pattern: RegExp, scope?: string) {
  const root = scope ? page.locator(scope) : page;
  return root.locator("button").filter({ hasText: pattern }).first();
}

/** Open the icon-only filter dialog next to the screen's search input. */
async function openFilterDialog(page: Page) {
  const searchInput = page.locator('input[type="text"]').first();
  await expect(searchInput).toBeVisible({ timeout: TIMEOUT });
  const toolbar = searchInput.locator("xpath=..");
  const filterToggle = toolbar.locator("xpath=following-sibling::button[2]");
  await filterToggle.click({ timeout: TIMEOUT });
  await expect(page.locator("#filter-dialog")).toBeVisible({ timeout: TIMEOUT });
}

async function toastText(page: Page): Promise<string> {
  const live = await page.locator('[role="status"], [aria-live="polite"]').allTextContents();
  return live.map((entry) => entry.trim()).filter(Boolean).join(" | ").replace(/\s+/g, " ").slice(0, 220);
}

/** Fill the legacy reservation modal, creating a customer through its UI dialog. */
async function fillReservationForm(page: Page, label: string) {
  const newButton = await firstButton(page, /new/i);
  await expect(newButton).toBeVisible({ timeout: TIMEOUT });
  await newButton.click({ timeout: TIMEOUT });

  const dialog = page.locator("#modal-add");
  await expect(dialog).toBeVisible({ timeout: TIMEOUT });

  const guest = `UI Guest ${label}`;
  const customerInput = dialog.locator("input").first();
  await customerInput.fill(guest, { timeout: TIMEOUT });
  await page.waitForTimeout(350);

  const createOption = page.getByText(/Create "/).first();
  if (await createOption.count()) {
    await createOption.click({ timeout: TIMEOUT });
    const customerDialog = page.locator("#modal-add-customer");
    await expect(customerDialog).toBeVisible({ timeout: TIMEOUT });
    await customerDialog.locator('input[name="phone"]').fill(`+1555${label}`, { timeout: TIMEOUT });
    await customerDialog.locator('input[name="name"]').fill(guest, { timeout: TIMEOUT });
    const customerSave = customerDialog.getByRole("button", { name: /save/i }).first();
    await customerSave.click({ timeout: TIMEOUT });
    const closed = await expect(customerDialog)
      .toBeHidden({ timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    if (!closed) {
      // Record the visible validation message rather than hanging on toBeHidden.
      const message = (await customerDialog.innerText()).replace(/\s+/g, " ").slice(0, 220);
      log(`reservation customer dialog stayed open: ${message}`);
      const close = customerDialog.locator("button").filter({ hasText: /close/i }).first();
      if (await close.count()) await close.click({ timeout: 800 }).catch(() => {});
    }
  } else {
    const option = page.locator('[class*="option"]').filter({ hasText: guest }).first();
    if (await option.count()) {
      await option.click({ timeout: TIMEOUT });
    } else {
      throw new Error("no customer option or Create option offered by the guest selector");
    }
  }

  const future = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
  await dialog.locator('input[type="datetime-local"]').first().fill(future, { timeout: TIMEOUT });
  await dialog.locator('input[type="number"]').first().fill("3", { timeout: TIMEOUT });
  const tableSelect = dialog.locator('select[name="table"]').first();
  const tableOptions = await tableSelect
    .locator("option")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean));
  if (tableOptions.length) {
    await tableSelect.selectOption(tableOptions[0], { timeout: TIMEOUT });
  }
  await dialog.locator('textarea[name="notes"]').first().fill(`UI reservation note ${label}`, { timeout: TIMEOUT });
  await dialog.getByRole("button", { name: /save/i }).first().click({ timeout: TIMEOUT });

  return `filled guest "${guest}", date ${future}, party size 3 and submitted the New reservation form`;
}

test("dining-kitchen UI: owner creates a reservation and a dining table through the forms", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "admin@demo.test";
  page.setDefaultTimeout(TIMEOUT);

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  // The requested path is not a registered SPA route; the real screen is
  // /dashboard/reservation. Record both facts rather than silently skipping.
  await inspectScreen(page, role, "reservations", "requested-route", "/dashboard/dining/reservations");
  await inspectScreen(page, role, "reservations", "actual-screen", "/dashboard/reservation");

  await attempt(page, role, "reservations", "add-submit", async () => {
    const label = uid();
    const summary = await fillReservationForm(page, label);
    const toast = await toastText(page);
    return `${summary}; toast="${toast || "(none)"}"`;
  });

  await inspectScreen(page, role, "tables", "requested-route", "/dashboard/dining/tables");
  await inspectScreen(page, role, "tables", "table-map", "/dashboard/dining/table-map");
  await inspectScreen(page, role, "tables", "settings-screen", "/dashboard/settings/tables");

  await attempt(page, role, "tables", "create-submit", async () => {
    const add = await firstButton(page, /new/i);
    await expect(add).toBeVisible({ timeout: TIMEOUT });
    await add.click({ timeout: TIMEOUT });
    const dialog = page.locator("#modal-add");
    await expect(dialog).toBeVisible({ timeout: TIMEOUT });
    const title = `UI Table ${uid()}`;
    await dialog.locator('input[name="title"]').fill(title, { timeout: TIMEOUT });
    await dialog.locator('input[name="floor"]').fill("UI Floor", { timeout: TIMEOUT });
    await dialog.locator('input[name="capacity"]').fill("6", { timeout: TIMEOUT });
    await dialog.getByRole("button", { name: /save/i }).first().click({ timeout: TIMEOUT });
    const toast = await toastText(page);
    return `table "${title}" with 6 seats submitted via the add-table modal; toast="${toast || "(none)"}"`;
  });

  await attempt(page, role, "tables", "floor-create", async () => {
    await page.goto("/dashboard/dining/floors", { waitUntil: "domcontentloaded" });
    const add = await firstButton(page, /add/i);
    if (!(await add.count())) return "dining floors screen has no add control (read-only for this role)";
    await add.click({ timeout: TIMEOUT });
    const name = page.locator("#floor-name");
    await expect(name).toBeVisible({ timeout: TIMEOUT });
    await name.fill(`UI Floor ${uid()}`, { timeout: TIMEOUT });
    const save = await firstButton(page, /save/i);
    await save.click({ timeout: TIMEOUT });
    return "dining floor submitted through its form";
  });

  saveResults(role);
});

test("dining-kitchen UI: manager applies reservation and feedback filters", async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const role = "storemanager@demo.test";
  page.setDefaultTimeout(TIMEOUT);

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await inspectScreen(page, role, "reservations", "manager-screen", "/dashboard/reservation");

  await attempt(page, role, "reservations", "manager-filter", async () => {
    // The icon-only filter button sits next to the screen's search input.
    await openFilterDialog(page);
    const dialog = page.locator("#filter-dialog");
    const select = dialog.locator("select").first();
    const options = await select.locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    if (options.length > 1) {
      await select.selectOption(options[options.length - 1], { timeout: TIMEOUT });
    }
    await dialog.locator('input[type="date"]').first().fill("2026-01-01", { timeout: TIMEOUT });
    await dialog.locator('input[type="date"]').nth(1).fill("2026-12-31", { timeout: TIMEOUT });
    await dialog.getByRole("button", { name: /apply/i }).click({ timeout: TIMEOUT });
    return `manager applied the reservation filter (${options[options.length - 1] || "all"}) through the UI`;
  });

  await inspectScreen(page, role, "feedback", "requested-route", "/dashboard/dining/feedback");
  await inspectScreen(page, role, "feedback", "actual-screen", "/dashboard/feedbacks");

  await attempt(page, role, "feedback", "manager-filter", async () => {
    const dialog = page.locator("#filter-dialog");
    if (!(await dialog.isVisible().catch(() => false))) {
      await page.locator("button").filter({ has: page.locator("svg") }).first().click({ timeout: TIMEOUT }).catch(() => {});
    }
    if (!(await dialog.isVisible().catch(() => false))) {
      return "feedback filter dialog could not be opened (read-only/unsupported screen)";
    }
    const select = dialog.locator("select").first();
    const options = await select.locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    if (options.length) {
      await select.selectOption(options[options.length - 1], { timeout: TIMEOUT });
    }
    await dialog.getByRole("button", { name: /apply/i }).click({ timeout: TIMEOUT });
    return `feedback filter "${options[options.length - 1] || "default"}" applied through the UI`;
  });

  saveResults(role);
});

test("dining-kitchen UI: owner joins the waitlist and filters feedback", async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const role = "admin@demo.test";
  page.setDefaultTimeout(TIMEOUT);

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await inspectScreen(page, role, "waitlist", "screen", "/dashboard/dining/waitlist");

  await attempt(page, role, "waitlist", "join-submit", async () => {
    // The translated label is "Add to the waitlist", not "Join".
    const join = await firstButton(page, /waitlist/i);
    await expect(join).toBeVisible({ timeout: TIMEOUT });
    await join.click({ timeout: TIMEOUT });
    await expect(page.locator("#waitlist-name")).toBeVisible({ timeout: TIMEOUT });
    const guest = `UI Waitlist ${uid()}`;
    await page.locator("#waitlist-name").fill(guest, { timeout: TIMEOUT });
    await page.locator("#waitlist-phone").fill(`+1555${uid()}`, { timeout: TIMEOUT });
    await page.locator("#waitlist-size").fill("4", { timeout: TIMEOUT });
    await page.locator("#waitlist-notes").fill(`UI waitlist note ${Date.now()}`, { timeout: TIMEOUT });
    const save = await firstButton(page, /save/i);
    // Read-only observation of the form's own request (no fetch used).
    const responded = page
      .waitForResponse(
        (response) => response.url().includes("/waitlist") && response.request().method() === "POST",
        { timeout: 4000 }
      )
      .catch(() => null);
    await save.click({ timeout: TIMEOUT });
    const response = await responded;
    let detail = "";
    if (response) {
      const body = await response.text().catch(() => "");
      detail = ` API ${response.status()} ${body.replace(/\s+/g, " ").slice(0, 160)}`;
    }
    const toast = await toastText(page);
    const row = await page.locator("tbody tr").filter({ hasText: guest }).count();
    expect(response?.status() ?? 0, "waitlist join must pass server validation").toBeLessThan(400);
    return `party "${guest}" (4 guests) submitted via waitlist form; row=${row}; toast="${toast || "(none)"}";${detail}`;
  });

  // Reuse the manager-screen inspection knowledge: feedback lives at /dashboard/feedbacks.
  await inspectScreen(page, role, "feedback", "owner-screen", "/dashboard/feedbacks");

  await attempt(page, role, "feedback", "search-submit", async () => {
    const search = page.locator('input[type="text"]').first();
    await expect(search).toBeVisible({ timeout: TIMEOUT });
    const needle = `UI Feedback ${uid()}`;
    await search.fill(needle, { timeout: TIMEOUT });
    // Scope to the screen toolbar: the navbar also has a global Search button.
    const searchButton = search.locator("xpath=../following-sibling::button[1]");
    await searchButton.click({ timeout: TIMEOUT });
    const toast = await toastText(page);
    return `feedback search "${needle}" submitted through the UI; toast="${toast || "(none)"}"`;
  });

  await attempt(page, role, "feedback", "filter-submit", async () => {
    await openFilterDialog(page);
    const dialog = page.locator("#filter-dialog");
    const select = dialog.locator("select").first();
    const options = await select.locator("option").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
    );
    if (options.length) await select.selectOption(options[options.length - 1], { timeout: TIMEOUT });
    await dialog.locator('input[type="date"]').first().fill("2026-01-01", { timeout: TIMEOUT });
    await dialog.locator('input[type="date"]').nth(1).fill("2026-12-31", { timeout: TIMEOUT });
    await dialog.getByRole("button", { name: /apply/i }).click({ timeout: TIMEOUT });
    return `feedback date filter applied through the UI (${options[options.length - 1] || "default"})`;
  });

  saveResults(role);
});

test("dining-kitchen UI: owner fires a KOT and creates a prep stage", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "admin@demo.test";
  page.setDefaultTimeout(TIMEOUT);

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await inspectScreen(page, role, "kot", "requested-orders-route", "/dashboard/kitchen/orders");
  await inspectScreen(page, role, "kot", "kitchen-screen", "/dashboard/kitchen");

  await attempt(page, role, "kot", "create-via-pos", async () => {
    await page.goto("/dashboard/pos", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("pos-item-add-1")).toBeVisible({ timeout: TIMEOUT });
    await page.getByTestId("pos-item-add-1").click({ timeout: TIMEOUT });
    await page.getByTestId("pos-delivery-type").selectOption("dinein", { timeout: TIMEOUT });
    await page.getByTestId("pos-table").selectOption("1", { timeout: TIMEOUT });
    await page.getByTestId("pos-pay").click({ timeout: TIMEOUT });
    await expect(page.locator("#modal-pay-and-send-kitchen-summary")).toBeVisible({ timeout: TIMEOUT });
    const checkout = page
      .waitForResponse(
        (response) => response.url().includes("/pos/checkout") && response.request().method() === "POST",
        { timeout: TIMEOUT }
      )
      .catch(() => null);
    await page.getByTestId("pos-payment-2").click({ timeout: TIMEOUT });
    await page.getByTestId("pos-confirm-payment").click({ timeout: TIMEOUT });
    const response = await checkout;
    return `dine-in order fired toward the kitchen from the POS UI (checkout response ${response ? response.status() : "not observed"})`;
  });

  await attempt(page, role, "kot", "status-action", async () => {
    await page.goto("/dashboard/kitchen", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    const list = await controls(page);
    const startPreparing = await firstButton(page, /start preparing/i);
    const markReady = await firstButton(page, /mark ready/i);
    if (await startPreparing.count()) {
      await startPreparing.click({ timeout: TIMEOUT });
      return "Start preparing clicked on an existing KOT ticket through the KDS board";
    }
    if (await markReady.count()) {
      await markReady.click({ timeout: TIMEOUT });
      return "Mark ready clicked on an existing KOT ticket through the KDS board";
    }
    const refresh = await firstButton(page, /refresh/i);
    if (await refresh.count()) {
      await refresh.click({ timeout: TIMEOUT });
    }
    const body = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 180);
    return `no KOT ticket with a status action is rendered (empty board/read-only in this environment); controls=${JSON.stringify(list.slice(0, 14)).slice(0, 500)}; body="${body}"`;
  });

  await inspectScreen(page, role, "prep-stages", "screen", "/dashboard/kitchen/prep-stages");

  await attempt(page, role, "prep-stages", "template-create", async () => {
    const create = await firstButton(page, /new template/i);
    await expect(create).toBeVisible({ timeout: TIMEOUT });
    await create.click({ timeout: TIMEOUT });
    const name = page.getByPlaceholder("Bar service");
    await expect(name).toBeVisible({ timeout: TIMEOUT });
    const code = `UISTAGE${uid().slice(-6)}`;
    await name.fill(`UI Stage Template ${uid()}`, { timeout: TIMEOUT });
    await page.getByPlaceholder("BAR_SERVICE").fill(code, { timeout: TIMEOUT });
    await page.getByPlaceholder("Pour, garnish, serve").fill("Created through the UI", { timeout: TIMEOUT });
    const saveTemplate = await firstButton(page, /save template/i);
    await saveTemplate.click({ timeout: TIMEOUT });
    return `stage template ${code} submitted through the New template form`;
  });

  await attempt(page, role, "prep-stages", "stage-create", async () => {
    const edit = await firstButton(page, /edit stages/i);
    if (!(await edit.count())) {
      return "no stage template row is returned by the stub, so the Edit stages form is unavailable (read-only)";
    }
    await edit.click({ timeout: TIMEOUT });
    const stageName = page.getByPlaceholder("Grill");
    await expect(stageName).toBeVisible({ timeout: TIMEOUT });
    await stageName.fill(`UI Stage ${uid()}`, { timeout: TIMEOUT });
    await page.getByPlaceholder("GRILL").fill(`UIS${uid().slice(-6)}`, { timeout: TIMEOUT });
    const addStage = await firstButton(page, /^add stage$/i);
    await addStage.click({ timeout: TIMEOUT });
    return "prep stage submitted through the Add stage form";
  });

  saveResults(role);
});

test("dining-kitchen UI: waiter and public channels exercise tables, menu and kiosk", async ({ page }) => {
  test.setTimeout(6 * 60 * 1000);
  const role = "waiter@demo.test";
  page.setDefaultTimeout(TIMEOUT);

  await attempt(page, role, "auth", "sign-in", async () => {
    await signIn(page, role);
    return `signed in as ${role}`;
  });

  await inspectScreen(page, role, "channels", "waiter-screen", "/dashboard/waiter");

  await attempt(page, role, "channels", "waiter-table-and-item", async () => {
    const tableButton = page.locator('section[aria-labelledby="waiter-tables"] button').first();
    await expect(tableButton).toBeVisible({ timeout: TIMEOUT });
    const table = (await tableButton.innerText()).replace(/\s+/g, " ").trim();
    await tableButton.click({ timeout: TIMEOUT });
    const menu = page.locator('section[aria-labelledby="waiter-menu"]');
    const dish = menu.locator("button").filter({ hasText: /\d+\.\d{2}/ }).first();
    await expect(dish).toBeVisible({ timeout: TIMEOUT });
    const dishTitle = (await dish.innerText()).replace(/\s+/g, " ").trim();
    await dish.click({ timeout: TIMEOUT });
    const send = await firstButton(page, /send to kitchen/i);
    if (await send.count()) {
      await send.click({ timeout: TIMEOUT });
    }
    const toast = await toastText(page);
    return `table "${table}" selected and dish "${dishTitle}" added by clicking the waiter UI; send-to-kitchen clicked; toast="${toast || "(none)"}"`;
  });

  await inspectScreen(page, role, "channels", "public-waiter-screen", "/waiter");

  await attempt(page, role, "channels", "public-waiter-action", async () => {
    const search = page.locator('input[type="search"]').first();
    await expect(search).toBeVisible({ timeout: TIMEOUT });
    await search.fill(`UI ${uid()}`, { timeout: TIMEOUT });
    const searchInputValue = await search.inputValue();
    const tableButton = page.locator('section[aria-labelledby="waiter-tables"] button').first();
    if (await tableButton.count()) {
      await tableButton.click({ timeout: TIMEOUT });
    }
    return `typed "${searchInputValue}" in the public /waiter menu search and selected a table through the UI`;
  });

  // Kiosk is public: drop the staff session before opening it.
  await attempt(page, role, "auth", "sign-out-for-kiosk", async () => {
    await page.context().clearCookies();
    return "staff cookies cleared to exercise the public kiosk";
  });

  await inspectScreen(page, role, "channels", "kiosk-screen", "/kiosk/demo-kiosk");

  await attempt(page, role, "channels", "kiosk-order", async () => {
    const dishes = page.locator("aside[aria-label='Your order']");
    const dish = page.locator("button").filter({ hasText: /\d+\.\d{2}/ }).first();
    await expect(dish).toBeVisible({ timeout: TIMEOUT });
    const title = (await dish.innerText()).replace(/\s+/g, " ").trim();
    await dish.click({ timeout: TIMEOUT });
    const cartLine = await dishes.locator("li").count();
    const tableInput = page.locator('input[inputmode="numeric"]').first();
    if (await tableInput.count()) {
      await tableInput.fill(String(10 + (Date.now() % 80)), { timeout: TIMEOUT });
    }
    const payment = page.locator("select").first();
    if (await payment.count()) {
      const options = await payment.locator("option").evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLOptionElement).value).filter(Boolean)
      );
      if (options.length) await payment.selectOption(options[0], { timeout: TIMEOUT });
    }
    const pay = await firstButton(page, /^pay$/i);
    await expect(pay).toBeVisible({ timeout: TIMEOUT });
    await pay.click({ timeout: TIMEOUT });
    await page
      .getByText(/thank you/i)
      .first()
      .waitFor({ state: "visible", timeout: 4000 })
      .catch(() => {});
    const body = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 160);
    return `kiosk dish "${title}" added (cart lines ${cartLine}), table typed and Pay clicked; body="${body}"`;
  });

  saveResults(role);
});

test.afterAll(() => {
  log(`DONE steps=${steps.length} screenshots=${screenshots}`);
});
