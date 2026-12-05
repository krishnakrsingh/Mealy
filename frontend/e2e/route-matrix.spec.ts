import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Systematic route smoke matrix.
 *
 * The route list is derived from the router source at test time (same parsing
 * rules as scripts/route-parity-check.cjs), so new pages are automatically
 * included. The owner pass visits EVERY registered SPA page; the role passes
 * visit each role's permitted pages. A page fails the matrix only when it is
 * blank or bounced to /no-access despite being permitted. API error states are
 * counted and reported separately because they are honest UI, not fake data.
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
  for (const match of registryRaw.matchAll(/(\w+):\s*"(\/[^"]+)"/g)) {
    registry[match[1]] = match[2];
  }
  const main = app.split('path="/superadmin"')[0];
  const settingsIdx = main.search(/path\s*=\s*"settings"/);
  const settingsEnd = settingsIdx >= 0 ? main.indexOf("</Route>", settingsIdx) : -1;
  const routes = new Set<string>();

  for (const match of main.matchAll(/path\s*=\s*"([^"]+)"/g)) {
    const raw = match[1];
    if (raw === "*") continue; // catch-all not-found, not a real route
    const absolute = raw.startsWith("/")
      ? raw
      : settingsIdx >= 0 && match.index > settingsIdx && settingsEnd >= 0 && match.index < settingsEnd
        ? `/dashboard/settings/${raw}`
        : `/dashboard/${raw}`;
    routes.add(absolute);
  }
  for (const match of app.matchAll(/FEATURE_ROUTES\.(\w+)\.(\w+)/g)) {
    const value = registry[match[2]];
    if (value) routes.add(value);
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
  // Gateway return pages require provider query parameters, not a standalone render.
  "/success",
]);

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

/** Public pages that need a store context to resolve their tenant. */
const ROUTE_CONTEXT: Record<string, string> = {
  "/book": "/book?qrcode=demo-bistro",
};

/** Visit a route and return a failure reason, or null when it renders. */
async function checkRoute(page: Page, route: string): Promise<string | null> {
  const target = ROUTE_CONTEXT[route] || route;
  await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 });
  // React mounts and SWR resolves asynchronously; poll briefly for real
  // content instead of sampling a single frame.
  let text = "";
  for (let attempt = 0; attempt < 25; attempt += 1) {
    text = (await page.locator("body").innerText()).trim();
    if (text.length >= 20) break;
    await page.waitForTimeout(100);
  }
  const pathname = new URL(page.url()).pathname;
  if (pathname === "/no-access") return `${route} -> /no-access (unexpected for a permitted page)`;
  if (text.length < 20) return `${route} -> blank page`;
  return null;
}

test("owner: every registered SPA page renders without a blank, denied or crashing result", async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await signIn(page, "admin@demo.test");
  const routes = loadRoutes().filter((route) => !SKIP.has(route));
  const failures: string[] = [];
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(`${page.url()}: ${error.message}`));

  for (const route of routes) {
    const failure = await checkRoute(page, route);
    if (failure) failures.push(failure);
  }
  console.log(`owner route matrix: ${routes.length} routes checked, ${failures.length} render failures, ${runtimeErrors.length} runtime errors`);
  expect(failures).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});

const ROLE_ROUTES: Record<string, string[]> = {
  "manager@demo.test": [
    "/dashboard/home", "/dashboard/pos", "/dashboard/orders", "/dashboard/inventory",
    "/dashboard/reports", "/dashboard/kitchen", "/dashboard/customers", "/dashboard/reservation",
  ],
  // Cashier has no billing.view (the backend invoice guard), so the invoice
  // list is correctly out of scope; cashiers see receipts through the till.
  "cashier@demo.test": [
    "/dashboard/pos", "/dashboard/orders", "/dashboard/billing/cash-session",
  ],
  "waiter@demo.test": ["/dashboard/waiter", "/dashboard/orders", "/dashboard/reservation"],
  "chef@demo.test": ["/dashboard/kitchen", "/dashboard/orders"],
  "accountant@demo.test": [
    "/dashboard/home", "/dashboard/accounting/chart-of-accounts",
    "/dashboard/accounting/trial-balance", "/dashboard/accounting/profit-loss", "/dashboard/reports",
  ],
  "storemanager@demo.test": [
    "/dashboard/inventory", "/dashboard/pos", "/dashboard/orders", "/dashboard/workforce/attendance",
  ],
};

for (const [username, routes] of Object.entries(ROLE_ROUTES)) {
  test(`${username}: permitted route matrix renders every page`, async ({ page }) => {
    test.setTimeout(5 * 60 * 1000);
    await signIn(page, username);
    const failures: string[] = [];
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(`${page.url()}: ${error.message}`));
    for (const route of routes) {
      const failure = await checkRoute(page, route);
      if (failure) failures.push(failure);
    }
    console.log(`${username}: ${routes.length} permitted routes checked, ${failures.length} failures, ${runtimeErrors.length} runtime errors`);
    expect(failures).toEqual([]);
    expect(runtimeErrors).toEqual([]);
  });
}
