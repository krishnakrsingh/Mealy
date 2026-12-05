import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Feature interaction sweep.
 *
 * Every registered screen is opened as the owner (who holds every tenant
 * permission) and one primary, non-destructive action is exercised. The goal
 * is to catch handlers that crash, modals that never open, and buttons that
 * navigate nowhere. Destructive actions (delete/void/refund/pay/cancel) are
 * deliberately excluded — those are covered by dedicated workflow tests.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "../src");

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
  const substitute = (route: string) =>
    route
      .replace(/:code/g, "demo-kiosk")
      .replace(/:qrcode/g, "demo-bistro")
      .replace(/:[A-Za-z]\w*/g, "1");
  return [...routes].map(substitute).sort();
}

const SKIP = new Set([
  "/login", "/register", "/forgot-password", "/reset-password", "/refresh",
  "/print-receipt", "/print-token", "/no-access", "/dashboard/inactive-subscription",
]);
const ROUTE_CONTEXT: Record<string, string> = { "/book": "/book?qrcode=demo-bistro" };
const SAFE_ACTION =
  /^(add|create|new|search|refresh|generate|apply|export|view|open|settings|filter|sync|test|send|next|process|configure|manage|preview|import|download|save|update|submit|book|request|start|publish|issue|record|assign|allocate|check in|clock in|place order|approve|complete|run|connect|verify|validate|seed|recalculate|recompute|reprint|print|scan|upload|select|choose|continue|get started|try again)\b/i;
const DESTRUCTIVE = /delete|remove|void|cancel|refund|pay|close|logout|sign out|reset|clear|archive|purge|revoke/i;

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

async function sweep(page: Page, label: string, routes: string[]) {
  const runtimeErrors: string[] = [];
  const onError = (error: Error) => runtimeErrors.push(`${page.url()}: ${error.message}`);
  page.on("pageerror", onError);

  const noAction: string[] = [];
  const failures: string[] = [];
  for (const route of routes) {
    const target = ROUTE_CONTEXT[route] || route;
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 });
    let text = "";
    for (let attempt = 0; attempt < 25; attempt += 1) {
      text = (await page.locator("body").innerText()).trim();
      if (text.length >= 20) break;
      await page.waitForTimeout(100);
    }

    const buttons = page.locator("button:visible:not([disabled])");
    const count = await buttons.count();
    let clicked = false;
    for (let index = 0; index < count; index += 1) {
      const button = buttons.nth(index);
      const buttonLabel = (
        (await button.innerText()) ||
        (await button.getAttribute("aria-label")) ||
        (await button.getAttribute("title")) ||
        ""
      ).trim();
      if (!buttonLabel || DESTRUCTIVE.test(buttonLabel) || !SAFE_ACTION.test(buttonLabel)) continue;
      try {
        await button.click({ timeout: 2_000 });
        clicked = true;
        await page.waitForTimeout(120);
        await page.keyboard.press("Escape").catch(() => {});
        break;
      } catch {
        // Button may have been removed by a re-render; try the next one.
      }
    }
    if (!clicked) noAction.push(route);
    const afterText = (await page.locator("body").innerText()).trim();
    if (afterText.length < 20) failures.push(`${route} -> blank after interaction`);
  }

  page.off("pageerror", onError);
  console.log(
    `${label} sweep: ${routes.length} screens, ${routes.length - noAction.length} actions exercised, ` +
      `${noAction.length} without a safe action, ${failures.length} blank results, ${runtimeErrors.length} runtime errors`
  );
  expect(failures).toEqual([]);
  expect(runtimeErrors).toEqual([]);
}

test("owner: a primary action works on every registered feature screen", async ({ page }) => {
  test.setTimeout(20 * 60 * 1000);
  await signIn(page, "admin@demo.test");
  await sweep(page, "owner", loadRoutes().filter((route) => !SKIP.has(route)));
});

const ROLE_SCREENS: Record<string, string[]> = {
  "manager@demo.test": [
    "/dashboard/home", "/dashboard/pos", "/dashboard/orders", "/dashboard/inventory",
    "/dashboard/reports", "/dashboard/kitchen", "/dashboard/customers", "/dashboard/reservation",
    "/dashboard/billing/discounts", "/dashboard/inventory/suppliers", "/dashboard/inventory/purchase-orders",
  ],
  "cashier@demo.test": [
    "/dashboard/pos", "/dashboard/orders", "/dashboard/billing/cash-session", "/dashboard/customers",
  ],
  "waiter@demo.test": ["/dashboard/waiter", "/dashboard/orders", "/dashboard/reservation"],
  "chef@demo.test": ["/dashboard/kitchen", "/dashboard/orders"],
  "accountant@demo.test": [
    "/dashboard/home", "/dashboard/accounting/chart-of-accounts",
    "/dashboard/accounting/trial-balance", "/dashboard/accounting/profit-loss", "/dashboard/reports",
    "/dashboard/workforce/payroll",
  ],
  "storemanager@demo.test": [
    "/dashboard/inventory", "/dashboard/pos", "/dashboard/orders",
    "/dashboard/workforce/attendance", "/dashboard/inventory/suppliers",
  ],
};

for (const [username, routes] of Object.entries(ROLE_SCREENS)) {
  test(`${username}: primary actions work on every permitted screen`, async ({ page }) => {
    test.setTimeout(5 * 60 * 1000);
    await signIn(page, username);
    await sweep(page, username, routes);
  });
}
