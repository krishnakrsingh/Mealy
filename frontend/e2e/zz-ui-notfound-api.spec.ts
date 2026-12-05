import { test, expect } from "@playwright/test";

test("unknown dashboard route renders not-found instead of blank", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill("admin@demo.test");
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);

  for (const url of [
    "/dashboard/customers/wallet",
    "/dashboard/customers/loyalty",
    "/dashboard/customers/gift-cards",
    "/dashboard/billing/invoices",
    "/dashboard/this-does-not-exist",
  ]) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Page not found", { exact: false })).toBeVisible({ timeout: 8000 });
  }
});

test("loyalty/customers + coupons/redemptions no longer 400/422", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill("admin@demo.test");
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
  const result = await page.evaluate(async () => {
    const call = async (p: string) => {
      const r = await fetch(p, { credentials: "include" });
      return { p, status: r.status };
    };
    return Promise.all([
      call("/api/v1/loyalty/customers"),
      call("/api/v1/coupons/redemptions?coupon_id=0"),
    ]);
  });
  console.log("API probe:", JSON.stringify(result));
  for (const r of result) expect(r.status, r.p).toBeLessThan(400);
});

test("split preview rejects a nonexistent invoice", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill("admin@demo.test");
  await page.locator("#password").fill("Admin@123");
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
  const status = await page.evaluate(async () => {
    // need CSRF token for POST; read it like the app does
    const csrf = await fetch("/api/v1/auth/csrf", { credentials: "include" })
      .then((r) => r.json())
      .then((j) => j?.data?.csrfToken || j?.csrfToken || null)
      .catch(() => null);
    const r = await fetch("/api/v1/payments/splits/preview", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) },
      body: JSON.stringify({ invoice_id: 999999, mode: "equal", total_minor: 100, allocations: [{ label: "a" }] }),
    });
    return r.status;
  });
  console.log("split preview status for missing invoice:", status);
  expect(status).toBe(404);
});
