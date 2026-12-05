import { test, expect, type Page } from "@playwright/test";

/*
 * Role-by-role verification against the dev stub, which runs the REAL
 * Express routes/services with a seeded canonical RBAC fixture. Every tenant
 * role in backend/src/services/role.service.js DEFAULT_ROLES is covered.
 *
 * This suite proves: the role authenticates, resolves a non-empty permission
 * set, lands on its intended workspace, has a reachable nav entry, and is
 * rejected from a route outside its permission set.
 */

const PASSWORD = "Admin@123";

interface RoleCase {
  username: string;
  landing: RegExp;
  navHref: string;
  forbidden: string;
  marker?: RegExp;
}

const ROLES: RoleCase[] = [
  {
    username: "admin@demo.test",
    landing: /\/dashboard\/home$/,
    navHref: "/dashboard/home",
    forbidden: "/superadmin/dashboard/home",
    marker: /Today's Revenue/i,
  },
  {
    username: "manager@demo.test",
    landing: /\/dashboard\/home$/,
    navHref: "/dashboard/home",
    forbidden: "/dashboard/accounting/chart-of-accounts",
    marker: /Today's Revenue/i,
  },
  {
    username: "cashier@demo.test",
    landing: /\/dashboard\/pos$/,
    navHref: "/dashboard/pos",
    forbidden: "/dashboard/accounting/chart-of-accounts",
  },
  {
    username: "waiter@demo.test",
    landing: /\/dashboard\/waiter$/,
    navHref: "/dashboard/waiter",
    forbidden: "/dashboard/home",
  },
  {
    username: "chef@demo.test",
    landing: /\/dashboard\/kitchen$/,
    navHref: "/dashboard/kitchen",
    forbidden: "/dashboard/home",
  },
  {
    username: "accountant@demo.test",
    landing: /\/dashboard\/home$/,
    navHref: "/dashboard/home",
    forbidden: "/dashboard/pos",
    marker: /Today's Revenue/i,
  },
  {
    username: "storemanager@demo.test",
    landing: /\/dashboard\/inventory$/,
    navHref: "/dashboard/inventory",
    // This role holds dashboard.view, so /dashboard/home is legitimately
    // permitted; accounting is outside its permission set.
    forbidden: "/dashboard/accounting/chart-of-accounts",
  },
];

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

for (const role of ROLES) {
  test(`${role.username}: lands on its own workspace with real permissions`, async ({ page }) => {
    await signIn(page, role.username);

    await expect(page).toHaveURL(role.landing);

    const stored = await page.evaluate(() => {
      const raw = window.localStorage.getItem("restroprosaas_user");
      return raw ? JSON.parse(raw) : null;
    });
    expect(stored?.username).toBe(role.username);
    expect(Array.isArray(stored?.permissions)).toBe(true);
    expect(stored.permissions.length).toBeGreaterThan(0);

    await expect(page.locator(`a[href="${role.navHref}"]`).first()).toHaveCount(1);
    if (role.marker) {
      await expect(page.getByText(role.marker).first()).toBeVisible();
    }
  });

  test(`${role.username}: direct URL access to a forbidden route is denied`, async ({ page }) => {
    await signIn(page, role.username);
    await page.goto(role.forbidden);
    await expect(page).not.toHaveURL(role.forbidden);
    await expect(page.getByText(/access|permission|not allowed/i).first()).toBeVisible();
  });
}
