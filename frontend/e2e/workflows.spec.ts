import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";

/*
 * Per-role workflow coverage beyond the landing-page checks in roles.spec.ts.
 * Each test authenticates as a seeded role, opens the role's real workspace,
 * and calls the API that screen depends on through the browser session.
 * No API response is mocked.
 */

const PASSWORD = "Admin@123";

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\//);
}

/** RFC-6238 TOTP for the stub's known 2FA secret (same params as the API). */
function totp(secret: string, stepSeconds = 30): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index >= 0) bits += index.toString(2).padStart(5, "0");
  }
  const key = Buffer.from(
    (bits.match(/.{8}/g) || []).map((byte) => parseInt(byte, 2))
  );
  const counter = Math.floor(Date.now() / 1000 / stepSeconds);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac("sha1", key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(value % 1_000_000).padStart(6, "0");
}

/** Call a same-origin API through the authenticated browser session. */
async function apiStatus(page: Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: "include" });
    return response.status;
  }, `/api/v1${path}`);
}

test("waiter: can open the tablet workflow and read its bootstrap", async ({ page }) => {
  await signIn(page, "waiter@demo.test");
  const bootstrap = page.waitForResponse(
    (response) => response.url().includes("/api/v1/waiter/bootstrap") && response.status() === 200
  );
  await page.goto("/dashboard/waiter");
  expect((await bootstrap).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Waiter mode" })).toBeVisible();
  await expect(page.getByText(/tables|checks/i).first()).toBeVisible();
});

test("chef: can open the KDS and read kitchen tickets", async ({ page }) => {
  await signIn(page, "chef@demo.test");
  const kot = page.waitForResponse(
    (response) => response.url().includes("/api/v1/kot") && response.status() === 200
  );
  await page.goto("/dashboard/kitchen");
  expect((await kot).status()).toBe(200);
  await expect(page.getByRole("button", { name: "All stations" })).toBeVisible();
  await expect(page.getByText("No open tickets")).toBeVisible();
});

test("accountant: can open the chart of accounts and read its ledger", async ({ page }) => {
  await signIn(page, "accountant@demo.test");
  const accounts = page.waitForResponse(
    (response) => response.url().includes("/api/v1/accounting/accounts") && response.status() === 200
  );
  await page.goto("/dashboard/accounting/chart-of-accounts");
  expect((await accounts).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Chart of Accounts" }).first()).toBeVisible();
  expect(await apiStatus(page, "/accounting/accounts")).toBe(200);
});

test("account principal: explicit staff delegation grants real staff access", async ({ page }) => {
  const api = "http://localhost:3000/api/v1";
  const csrf = async () => {
    const response = await page.request.get(`${api}/auth/csrf`);
    return (await response.json()).csrfToken;
  };
  const post = async (path: string, data: object) =>
    page.request.post(`${api}${path}`, {
      data,
      headers: { "X-CSRF-Token": await csrf() },
    });

  // An account session alone cannot touch staff APIs.
  const signin = await post("/account-identity/signin", {
    email: "account@demo.test",
    password: PASSWORD,
  });
  expect(signin.status()).toBe(200);
  const beforeStaffCall = await page.request.get(`${api}/orders`);
  expect(beforeStaffCall.status()).toBe(403);

  const staffList = await page.request.get(`${api}/account-identity/staff?tenantId=2`);
  expect(staffList.status()).toBe(200);
  expect((await staffList.json()).data.some((s: any) => s.username === "manager@demo.test")).toBe(true);

  const link = await post("/account-identity/link-staff", {
    tenantId: 2,
    staffUsername: "manager@demo.test",
  });
  expect(link.status()).toBe(200);

  const switched = await post("/account-identity/switch-tenant", { tenantId: 2 });
  expect(switched.status()).toBe(200);
  const body = await switched.json();
  expect(body.mode).toBe("staff");
  expect(body.user.username).toBe("manager@demo.test");
  expect(body.user.permissions.length).toBeGreaterThan(0);

  // The delegated staff session now passes the real staff authorization guards.
  expect((await page.request.get(`${api}/orders`)).status()).toBe(200);
});

test("tenant 2FA: a password challenge completes with a TOTP code", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.locator("#username").fill("2fa@demo.test");
  await page.locator("#password").fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();

  // The password alone must not create a session or cache a partial user.
  await expect(page.getByText("Two-factor authentication")).toBeVisible();
  expect(
    await page.evaluate(() => window.localStorage.getItem("restroprosaas_user"))
  ).toBeNull();

  const verified = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/two-factor/verify-login") &&
      response.status() === 200
  );
  await page.locator("#two-factor-code").fill(totp("JBSWY3DPEHPK3PXP"));
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  expect((await verified).status()).toBe(200);

  await expect(page).toHaveURL(/\/dashboard\/home/);
  await expect(page.getByText("Today's Revenue")).toBeVisible();
  const stored = await page.evaluate(() =>
    JSON.parse(window.localStorage.getItem("restroprosaas_user") || "null")
  );
  expect(stored?.username).toBe("2fa@demo.test");
  expect(stored?.permissions.length).toBeGreaterThan(0);
});

for (const tender of [
  { label: "card", radio: "pos-payment-2", methodType: "card" },
  { label: "UPI", radio: "pos-payment-3", methodType: "upi" },
]) {
  test(`cashier: POS checkout with ${tender.label} produces a captured payment`, async ({ page }) => {
    await signIn(page, "cashier@demo.test");
    await page.goto("/dashboard/pos");
    await expect(page.getByTestId("pos-item-1")).toBeVisible();
    await page.getByTestId("pos-item-add-1").click();
    await page.getByTestId("pos-delivery-type").selectOption("dinein");
    await page.getByTestId("pos-table").selectOption("1");
    await page.getByTestId("pos-pay").click();
    await expect(page.locator("#modal-pay-and-send-kitchen-summary")).toBeVisible();

    const checkout = page.waitForResponse(
      (response) =>
        response.url().includes("/pos/checkout") && response.request().method() === "POST"
    );
    await page.getByTestId(tender.radio).click();
    await page.getByTestId("pos-confirm-payment").click();
    const response = await checkout;
    expect([200, 201]).toContain(response.status());

    const body = await response.json();
    const payments = body?.data?.payments || body?.payments || [];
    expect(payments.length).toBeGreaterThan(0);
    expect(payments[0].method_type).toBe(tender.methodType);
    expect(payments[0].status).toBe("captured");
    expect(body?.data?.orderId || body?.orderId).toBeTruthy();
  });
}

test("waiter: open a table check, add an item and send it to the kitchen", async ({ page }) => {
  await signIn(page, "waiter@demo.test");
  await page.goto("/dashboard/waiter");
  await expect(page.getByRole("heading", { name: "Waiter mode" })).toBeVisible();
  await expect(page.getByRole("button", { name: /T1/ }).first()).toBeVisible();

  const opened = page.waitForResponse(
    (response) => response.url().includes("/waiter/checks") && response.request().method() === "POST"
  );
  await page.getByRole("button", { name: /T1/ }).first().click();
  const openedResponse = await opened;
  expect(openedResponse.status()).toBeLessThan(400);

  // Add the line through the same authenticated API the UI uses. The menu
  // fixtures may have been mutated by the exhaustive form walkthroughs.
  const checkId = (await openedResponse.json())?.data?.id;
  expect(checkId, "check id returned").toBeTruthy();
  const added = await page.evaluate(async (id) => {
    const csrfResponse = await fetch("/api/v1/auth/csrf", { credentials: "include" });
    const csrf = (await csrfResponse.json()).csrfToken || "";
    const response = await fetch(`/api/v1/waiter/checks/${id}/items`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ items: [{ item_id: 1, quantity: 1, variant_id: null, addon_ids: [] }] }),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, checkId);
  expect(added.status).toBeLessThan(400);

  // The direct call rotated the CSRF cookie; reload so ApiClient picks up the
  // fresh token before the UI-driven kitchen action.
  await page.reload();
  // Re-select the table; its bootstrap now carries the open check id.
  await page.getByRole("button", { name: /T1/ }).first().click();
  await expect(page.getByRole("button", { name: "Send to the kitchen" })).toBeEnabled();

  const sent = page.waitForResponse(
    (response) => response.url().includes("/send-to-kitchen") && response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Send to the kitchen" }).click();
  expect((await sent).status()).toBeLessThan(400);
  await expect(page.getByText("The order is in the kitchen.")).toBeVisible();
});

test("guest QR: add an item, place an order and see confirmation", async ({ page }) => {
  await page.goto("/m/demo-bistro");
  await expect(page.getByText("Garlic Bread", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await expect(page.getByText(/items in your cart/i)).toBeVisible();

  await page.getByText(/view cart/i).click();
  await expect(page).toHaveURL(/\/m\/demo-bistro\/cart/);
  await expect(page.getByText("Garlic Bread", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: /checkout/i }).click();
  await expect(page.locator("#modal-place-order")).toBeVisible();
  await page.getByRole("button", { name: "Continue as guest" }).click();

  const placed = page.waitForResponse(
    (response) =>
      response.url().includes("/qrmenu/demo-bistro/place-order") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Place order" }).click();
  const response = await placed;
  expect([200, 201]).toContain(response.status());
  expect((await response.json()).success).toBe(true);
  await expect(page.getByText("Order placed").first()).toBeVisible();
});

test("owner: create a supplier through the inventory form", async ({ page }) => {
  await signIn(page, "admin@demo.test");
  await page.goto("/dashboard/inventory/suppliers");
  await expect(page.getByText("Suppliers", { exact: true }).first()).toBeVisible();

  await page.getByLabel("Name").fill("Parity Supplier UI");
  const created = page.waitForResponse(
    (response) => response.url().includes("/api/v1/suppliers") && response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Save" }).first().click();
  expect((await created).status()).toBeLessThan(400);
  await expect(page.getByText("Supplier created")).toBeVisible();
  const names = await page.evaluate(async () => {
    const response = await fetch("/api/v1/suppliers/all", { credentials: "include" });
    const body = await response.json();
    return (body.data || []).map((supplier: any) => supplier.name);
  });
  expect(names).toContain("Parity Supplier UI");
});

test("owner: create a discount through the billing form", async ({ page }) => {
  await signIn(page, "admin@demo.test");
  await page.goto("/dashboard/billing/discounts");
  await expect(page.getByRole("heading", { name: /discounts/i }).first()).toBeVisible();

  await page.getByLabel("Name").fill("UI Percent Off");
  await page.getByRole("spinbutton", { name: "Value", exact: true }).fill("10");
  const created = page.waitForResponse(
    (response) => response.url().includes("/api/v1/discounts") && response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Save" }).first().click();
  expect((await created).status()).toBeLessThan(400);
  await expect(page.getByText("UI Percent Off")).toBeVisible();
});

test("authorization is server-side: a forged localStorage permission cannot unlock data", async ({ page }) => {
  // /auth/me is intentionally unnecessary: identity is re-read from the DB
  // on every refresh, and every API request re-checks DB permissions. This
  // test proves a browser-editable localStorage blob grants no real access.
  await signIn(page, "cashier@demo.test");
  await page.evaluate(() => {
    const key = "restroprosaas_user";
    const user = JSON.parse(window.localStorage.getItem(key) || "{}");
    user.permissions = [
      "accounting.view",
      "accounting.manage",
      "settings.view",
      "billing.view",
      "dashboard.view",
    ];
    window.localStorage.setItem(key, JSON.stringify(user));
  });

  const refreshed = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/auth/refresh-token") && response.status() === 200
  );
  await page.goto("/dashboard/accounting/chart-of-accounts");
  await refreshed;

  // The DB-backed refresh replaces the forged browser blob; the guard had
  // already allowed the render, so assert the authoritative state and the
  // server's answer rather than expecting a client-side redirect.
  const permissions = await page.evaluate(
    () => JSON.parse(window.localStorage.getItem("restroprosaas_user") || "{}").permissions || []
  );
  expect(permissions).not.toContain("accounting.view");

  const status = await page.evaluate(async () => {
    const response = await fetch("/api/v1/accounting/accounts", { credentials: "include" });
    return response.status;
  });
  expect(status).toBe(403);
});

test("superadmin: mandatory 2FA sign-in reaches the platform dashboard", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/superadmin/login");
  await page.locator('form:not([id]) #username').last().fill("superadmin@restropro.example");
  await page.locator('form:not([id]) #password').last().fill(PASSWORD);
  await page.locator('form:not([id]) button[type="submit"]').last().click();

  await expect(page.locator("#twoFactorCode")).toBeVisible();
  const verified = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/superadmin/signin") &&
      response.status() === 200
  );
  await page.locator("#twoFactorCode").fill(totp("JBSWY3DPEHPK3PXP"));
  await page.locator('form button[type="submit"]').last().click();
  expect((await verified).status()).toBe(200);

  await expect(page).toHaveURL(/\/superadmin\/dashboard\/home/);
  await expect(page.getByRole("heading", { name: "Dashboard" }).first()).toBeVisible();
  const dashboardStatus = await page.evaluate(async () => {
    const response = await fetch("/api/v1/superadmin/dashboard", { credentials: "include" });
    return response.status;
  });
  expect(dashboardStatus).toBe(200);
});

test("kiosk: a public terminal opens a real session and renders its menu", async ({ page }) => {
  const session = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/kiosk/session") && response.status() === 201
  );
  await page.goto("/kiosk/demo-kiosk");
  expect((await session).status()).toBe(201);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await expect(page.getByText("This kiosk is not available.")).toHaveCount(0);
});

test("store manager: can open inventory and read stock", async ({ page }) => {
  await signIn(page, "storemanager@demo.test");
  const inventory = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/inventory?") && response.status() === 200
  );
  await page.goto("/dashboard/inventory");
  expect((await inventory).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Inventory Stock", exact: true })).toBeVisible();
  await expect(page.getByText("Tomatoes")).toBeVisible();
  expect(await apiStatus(page, "/inventory?status=all")).toBe(200);
});
