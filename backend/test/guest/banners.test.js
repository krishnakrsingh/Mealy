/**
 * Delivery banners (backlog 8.10) — the pure builders.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const banners = require("../../src/services/delivery_banner.service");

const NOW = new Date("2026-10-23T12:00:00.000Z");

test("an active banner inside its window is served to the guest menu", () => {
  assert.equal(
    banners.isBannerActiveNow(
      { is_active: 1, image_url: "https://cdn.example.com/a.png" },
      NOW
    ),
    true
  );
});

test("a banner outside its date window is not served", () => {
  assert.equal(
    banners.isBannerActiveNow(
      {
        is_active: 1,
        image_url: "https://cdn.example.com/a.png",
        starts_at: "2026-10-24T00:00:00Z",
      },
      NOW
    ),
    false
  );
  assert.equal(
    banners.isBannerActiveNow(
      {
        is_active: 1,
        image_url: "https://cdn.example.com/a.png",
        ends_at: "2026-10-22T00:00:00Z",
      },
      NOW
    ),
    false
  );
  assert.equal(
    banners.isBannerActiveNow(
      {
        is_active: 1,
        image_url: "https://cdn.example.com/a.png",
        starts_at: "2026-10-20T00:00:00Z",
        ends_at: "2026-10-25T00:00:00Z",
      },
      NOW
    ),
    true
  );
});

test("a switched-off or imageless banner is never served", () => {
  assert.equal(
    banners.isBannerActiveNow(
      { is_active: 0, image_url: "https://cdn.example.com/a.png" },
      NOW
    ),
    false
  );
  assert.equal(banners.isBannerActiveNow({ is_active: 1, image_url: "" }, NOW), false);
  assert.equal(banners.isBannerActiveNow({ is_active: 1 }, NOW), false);
  assert.equal(banners.isBannerActiveNow(null, NOW), false);
});

test("the carousel is ordered by position, then sort order, then id", () => {
  const order = banners.orderForCarousel([
    { id: 3, position: "top", sort_order: 50 },
    { id: 2, position: "top", sort_order: 10 },
    { id: 1, position: "hero", sort_order: 100 },
    { id: 4, position: "bottom", sort_order: 100 },
    { id: 5, position: "top", sort_order: 10 },
  ]);

  assert.deepEqual(
    order.map((banner) => banner.id),
    [1, 2, 5, 3, 4]
  );
});

test("the guest projection carries only the carousel fields", () => {
  const projection = banners.toGuestBanner({
    id: 12,
    title: "Diwali combo",
    image_url: "https://cdn.example.com/x.png",
    link_url: "https://example.com/deal",
    position: "top",
    sort_order: 7,
    tenant_id: 2,
    outlet_id: null,
    starts_at: null,
    ends_at: null,
    is_active: 1,
    created_at: "2026-10-01T00:00:00Z",
  });

  assert.deepEqual(projection, {
    id: 12,
    title: "Diwali combo",
    image_url: "https://cdn.example.com/x.png",
    link_url: "https://example.com/deal",
    position: "top",
    sort_order: 7,
  });
  assert.equal("tenant_id" in projection, false);
  assert.equal("is_active" in projection, false);
});

test("only the documented banner positions are accepted", () => {
  assert.ok(banners.POSITIONS.includes("top"));
  assert.ok(banners.POSITIONS.includes("bottom"));
  assert.ok(banners.POSITIONS.includes("hero"));
});
