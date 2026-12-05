import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Manual-style browser walkthrough.
 *
 * For every registered screen (and every role's permitted screens), this
 * opens the page, fills every visible editable form field, clicks every safe
 * business action, captures a screenshot and records the step outcome.
 * No API response is mocked. Destructive actions are excluded.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "../src");
const OUT = path.resolve(here, "../test-results/walkthrough");
fs.mkdirSync(OUT, { recursive: true });

type Step = {
  role: string;
  route: string;
  screenshot: string;
  inputsFilled: number;
  buttonsClicked: string[];
  apiCalls: number;
  apiFailures: string[];
  runtimeErrors: string[];
  blank: boolean;
};

function loadRoutes(): string[] {
  const appRaw = fs.readFileSync(path.join(src, "App.jsx"), "utf8");
  const app = appRaw
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1 ");
  const registryRaw = fs.readFileSync(path.join(src, "config/featureRoutes.js"), "utf8");
  const registry: Record<string, string> = {};
  for (const m of registryRaw.matchAll(/(\w+):\s*"(\/[^"]+)"/g)) registry[m[1]] = m[2];
  const main = app.split('path="/superadmin"')[0];
  const settingsIdx = main.search(/path\s*=\s*"settings"/);
  const settingsEnd = settingsIdx >= 0 ? main.indexOf("</Route>", settingsIdx) : -1;
  const routes = new Set<string>();
  for (const m of main.matchAll(/path\s*=\s*"([^"]+)"/g)) {
    const raw = m[1];
    routes.add(
      raw.startsWith("/")
        ? raw
        : settingsIdx >= 0 && m.index > settingsIdx && settingsEnd >= 0 && m.index < settingsEnd
          ? `/dashboard/settings/${raw}`
          : `/dashboard/${raw}`
    );
  }
  for (const m of app.matchAll(/FEATURE_ROUTES\.(\w+)\.(\w+)/g)) {
    if (registry[m[2]]) routes.add(registry[m[2]]);
  }
  return [...routes]
    .map((route) =>
      route
        .replace(/:code/g, "demo-kiosk")
        .replace(/:qrcode/g, "demo-bistro")
        .replace(/:[A-Za-z]\w*/g, "1")
    )
    .sort();
}

const SKIP = new Set([
  "/login", "/register", "/forgot-password", "/reset-password", "/refresh",
  "/print-receipt", "/print-token", "/no-access", "/dashboard/inactive-subscription",
]);
const ROUTE_CONTEXT: Record<string, string> = { "/book": "/book?qrcode=demo-bistro" };
const DESTRUCTIVE = /delete|remove|void|cancel|refund|pay|close|logout|sign out|reset|clear|archive|purge|revoke/i;
const SAFE_ACTION =
  /^(add|create|new|search|refresh|generate|apply|export|view|open|settings|filter|sync|test|send|next|process|configure|manage|preview|import|download|save|update|submit|book|request|start|publish|issue|record|assign|allocate|check in|clock in|approve|complete|run|connect|verify|validate|seed|recalculate|recompute|reprint|print|scan|upload|select|choose|continue|get started|try again|edit|details|items|price list|performance|reconcile)\b/i;

const slug = (route: string) => route.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").slice(0, 70);

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

async function walkthrough(page: Page, role: string, routes: string[]): Promise<Step[]> {
  const steps: Step[] = [];
  for (let index = 0; index < routes.length; index += 1) {
    const route = routes[index];
    const target = ROUTE_CONTEXT[route] || route;
    const runtimeErrors: string[] = [];
    const apiFailures: string[] = [];
    let apiCalls = 0;
    const onError = (error: Error) => runtimeErrors.push(error.message);
    const onResponse = (response: any) => {
      const url = response.url();
      if (!url.includes("/api/v1/")) return;
      apiCalls += 1;
      if (response.status() >= 400) {
        apiFailures.push(`${response.request().method()} ${new URL(url).pathname} -> ${response.status()}`);
      }
    };
    page.on("pageerror", onError);
    page.on("response", onResponse);

    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if ((await page.locator("body").innerText()).trim().length >= 20) break;
      await page.waitForTimeout(100);
    }

    // One bounded browser-side pass fills forms and clicks every safe action.
    // Driving the DOM directly avoids hundreds of slow Playwright round trips.
    const interaction = await page.evaluate(
      ({ safePattern, destructivePattern, valuePattern }) => {
        const safe = new RegExp(safePattern, "i");
        const destructive = new RegExp(destructivePattern, "i");
        const visible = (element: Element) => {
          const style = window.getComputedStyle(element);
          return style.display !== "none" && style.visibility !== "hidden" && !(element as HTMLInputElement).disabled;
        };
        const setValue = (element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
          const prototype = Object.getPrototypeOf(element);
          const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
          descriptor?.set?.call(element, value);
          element.dispatchEvent(new Event("input", { bubbles: true }));
          element.dispatchEvent(new Event("change", { bubbles: true }));
        };
        let inputsFilled = 0;
        document
          .querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
            "input, textarea, select"
          )
          .forEach((element) => {
            if (!visible(element)) return;
            const type = (element.getAttribute("type") || (element.tagName === "SELECT" ? "select" : "text")).toLowerCase();
            if (["hidden", "checkbox", "radio", "file", "submit", "button"].includes(type)) return;
            const name = element.getAttribute("name") || element.getAttribute("id") || "";
            let value = "Walkthrough";
            if (type === "number") value = "1";
            else if (type === "email") value = "qa@example.test";
            else if (type === "tel") value = "1000000000";
            else if (type === "date") value = new Date().toISOString().slice(0, 10);
            else if (type === "time") value = "10:00";
            else if (type === "url") value = "https://example.test";
            else if (/code/i.test(name)) value = "WALK-1";
            else value = valuePattern || "Walkthrough";
            if (type === "select") {
              const option = Array.from((element as HTMLSelectElement).options).find(
                (candidate) => candidate.value && !candidate.disabled
              );
              if (!option) return;
              setValue(element, option.value);
            } else {
              setValue(element, value);
            }
            inputsFilled += 1;
          });

        const buttonsClicked: string[] = [];
        Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
          .filter(visible)
          .filter((button) => {
            const label =
              (button.innerText || button.getAttribute("aria-label") || button.getAttribute("title") || "").trim();
            return Boolean(label) && safe.test(label) && !destructive.test(label);
          })
          .slice(0, 12)
          .forEach((button) => {
            const label =
              (button.innerText || button.getAttribute("aria-label") || button.getAttribute("title") || "").trim();
            buttonsClicked.push(label.slice(0, 40));
            button.click();
          });
        return { inputsFilled, buttonsClicked, text: (document.body.innerText || "").trim().slice(0, 200) };
      },
      {
        safePattern: SAFE_ACTION.source,
        destructivePattern: DESTRUCTIVE.source,
        valuePattern: "Walkthrough",
      }
    );
    const inputsFilled = interaction.inputsFilled;
    const buttonsClicked = interaction.buttonsClicked;
    await page.waitForTimeout(150);
    await page.keyboard.press("Escape").catch(() => {});

    const text = (await page.locator("body").innerText()).trim();
    const filename = `${role.replace(/[^a-z0-9]/gi, "_")}_${String(index).padStart(3, "0")}_${slug(route)}.png`;
    await page.screenshot({ path: path.join(OUT, filename), fullPage: false });

    page.off("pageerror", onError);
    page.off("response", onResponse);
    steps.push({
      role,
      route,
      screenshot: `test-results/walkthrough/${filename}`,
      inputsFilled,
      buttonsClicked,
      apiCalls,
      apiFailures: [...new Set(apiFailures)].slice(0, 8),
      runtimeErrors,
      blank: text.length < 20,
    });
  }
  return steps;
}

const ROLE_ROUTES: Record<string, string[]> = {
  "admin@demo.test": loadRoutes().filter((route) => !SKIP.has(route)),
  "manager@demo.test": [
    "/dashboard/home", "/dashboard/pos", "/dashboard/orders", "/dashboard/inventory",
    "/dashboard/reports", "/dashboard/kitchen", "/dashboard/customers", "/dashboard/reservation",
    "/dashboard/billing/discounts", "/dashboard/inventory/suppliers", "/dashboard/inventory/purchase-orders",
  ],
  "cashier@demo.test": ["/dashboard/pos", "/dashboard/orders", "/dashboard/billing/cash-session", "/dashboard/customers"],
  "waiter@demo.test": ["/dashboard/waiter", "/dashboard/orders", "/dashboard/reservation"],
  "chef@demo.test": ["/dashboard/kitchen", "/dashboard/orders"],
  "accountant@demo.test": [
    "/dashboard/home", "/dashboard/accounting/chart-of-accounts",
    "/dashboard/accounting/trial-balance", "/dashboard/accounting/profit-loss",
    "/dashboard/reports", "/dashboard/workforce/payroll",
  ],
  "storemanager@demo.test": [
    "/dashboard/inventory", "/dashboard/pos", "/dashboard/orders",
    "/dashboard/workforce/attendance", "/dashboard/inventory/suppliers",
  ],
};

for (const [role, routes] of Object.entries(ROLE_ROUTES)) {
  test(`manual walkthrough: ${role}`, async ({ page }) => {
    test.setTimeout(30 * 60 * 1000);
    await signIn(page, role);
    const steps = await walkthrough(page, role, routes);
    const file = path.join(OUT, `${role.replace(/[^a-z0-9]/gi, "_")}.json`);
    fs.writeFileSync(file, JSON.stringify(steps, null, 2));
    const blank = steps.filter((step) => step.blank).length;
    const errors = steps.filter((step) => step.runtimeErrors.length).length;
    const forms = steps.filter((step) => step.inputsFilled > 0).length;
    const actions = steps.reduce((sum, step) => sum + step.buttonsClicked.length, 0);
    console.log(
      `WALKTHROUGH ${role}: ${steps.length} screens, ${forms} with forms, ${actions} safe actions, ` +
        `${blank} blank, ${errors} with runtime errors -> ${file}`
    );
    expect(blank).toBe(0);
    expect(errors).toBe(0);
  });
}
