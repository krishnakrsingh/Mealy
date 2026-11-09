import { test, expect, type Page } from "@playwright/test";

const DEMO_USER = process.env.E2E_USERNAME || "admin@demo.test";
const DEMO_PASSWORD = process.env.E2E_PASSWORD || "Admin@123";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator("#username").fill(DEMO_USER);
  await page.locator("#password").fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard\/home/);
  await expect(page.getByText("Today's Revenue")).toBeVisible();
}

test.describe("restropro smoke", () => {
  test("signs in with the seeded demo tenant", async ({ page }) => {
    await signIn(page);

    const user = await page.evaluate(() => {
      const raw = window.localStorage.getItem("restroprosaas_user");
      return raw ? JSON.parse(raw) : null;
    });
    expect(user?.username).toBe(DEMO_USER);
    expect(user?.role).toBe("admin");
  });

  test("completes a POS cash checkout and prints the token", async ({ page }) => {
    await signIn(page);

    await page.goto("/dashboard/pos");
    await expect(page.getByTestId("pos-item-1")).toBeVisible();

    await page.getByTestId("pos-item-add-1").click();
    await expect(page.getByText(/Garlic Bread x 1/)).toBeVisible();

    await page.getByTestId("pos-delivery-type").selectOption("dinein");
    await page.getByTestId("pos-table").selectOption("1");

    await page.getByTestId("pos-pay").click();
    await expect(page.locator("#modal-pay-and-send-kitchen-summary")).toBeVisible();

    await page.getByTestId("pos-payment-1").click();

    const checkout = page.waitForResponse(
      (response) =>
        response.url().includes("/pos/checkout") &&
        response.request().method() === "POST"
    );
    await page.getByTestId("pos-confirm-payment").click();
    // Fresh sales answer 201; an idempotent replay answers 200.
    expect([200, 201]).toContain((await checkout).status());

    const tokenDialog = page.locator("#modal-print-token");
    await expect(tokenDialog).toBeVisible();
    await expect(tokenDialog).toContainText("Order sent to Kitchen!");

    await page.keyboard.press("Escape");
    await expect(page.getByText(/Garlic Bread x 1/)).toHaveCount(0);
  });

  test("opens the core operational screens", async ({ page }) => {
    await signIn(page);

    await page.goto("/dashboard/orders");
    await expect(page.getByRole("heading", { name: "Orders", exact: true })).toBeVisible();

    await page.goto("/dashboard/inventory");
    await expect(page.getByRole("heading", { name: "Inventory Stock", exact: true })).toBeVisible();
    await expect(page.getByText("Tomatoes")).toBeVisible();

    await page.goto("/dashboard/reports");
    await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();

    await page.goto("/dashboard/kitchen");
    await expect(page.getByRole("button", { name: "All stations" })).toBeVisible();
    await expect(page.getByText("No open tickets")).toBeVisible();
  });
});
