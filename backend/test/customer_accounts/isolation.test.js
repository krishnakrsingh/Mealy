/**
 * Customer isolation.
 *
 * The rule under test: a signed-in customer can NEVER read the data of
 * another customer. The portal is exercised through its store contract, so
 * the test runs without a database.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const portal = require("../../src/services/customer_portal.service");

const TENANT = 42;

/**
 * An in-memory portal store with two customers.
 */
function createMemoryStore() {
  const accounts = [
    {
      id: 1,
      tenant_id: TENANT,
      email: "alice@example.com",
      phone: "9000000001",
      name: "Alice",
      status: "active",
      email_verified_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    },
    {
      id: 2,
      tenant_id: TENANT,
      email: "bob@example.com",
      phone: "9000000002",
      name: "Bob",
      status: "active",
      email_verified_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    },
  ];

  const orders = [
    {
      id: 101,
      tenant_id: TENANT,
      customer_id: "9000000001",
      token_no: 11,
      status: "completed",
      payment_status: "paid",
      order_type: "dine_in",
      delivery_type: null,
      invoice_id: 501,
      table_id: 3,
      outlet_id: 7,
      source: "pos",
      date: "2026-10-20T19:00:00Z",
    },
    {
      id: 102,
      tenant_id: TENANT,
      customer_id: "9000000002",
      token_no: 12,
      status: "completed",
      payment_status: "paid",
      order_type: "dine_in",
      delivery_type: null,
      invoice_id: 502,
      table_id: 4,
      outlet_id: 7,
      source: "pos",
      date: "2026-10-21T19:00:00Z",
    },
  ];

  const items = {
    101: [{ id: 1, title: "Masala Dosa", quantity: 2, price: 120, notes: null, status: "completed" }],
    102: [{ id: 2, title: "Butter Chicken", quantity: 1, price: 320, notes: null, status: "completed" }],
  };

  const invoices = {
    501: { id: 501, sub_total: 240, tax_total: 43.2, total: 283.2, discount_total: 0 },
    502: { id: 502, sub_total: 320, tax_total: 57.6, total: 377.6, discount_total: 0 },
  };

  const giftCards = [
    { id: 71, card_number: "GC-AAA", balance: 500, currency: "INR", status: "active", customer_phone: "9000000001" },
    { id: 72, card_number: "GC-BBB", balance: 900, currency: "INR", status: "active", customer_phone: "9000000002" },
  ];

  const reservations = [
    { id: 81, customer_id: "9000000001", booking_date: "2026-10-25", people_count: 2, status: "confirmed" },
    { id: 82, customer_id: "9000000002", booking_date: "2026-10-26", people_count: 4, status: "confirmed" },
  ];

  const favourites = [{ id: 91, menu_item_id: 5, title: "Dosa", price: 120, customer_account_id: 1 }];

  return {
    accounts,
    orders,
    items,
    invoices,
    giftCards,
    reservations,
    favourites,
    async getAccount(tenantId, accountId) {
      return (
        this.accounts.find(
          (account) => Number(account.id) === Number(accountId) && Number(account.tenant_id) === Number(tenantId)
        ) || null
      );
    },
    async listOrders(tenantId, phone) {
      const rows = this.orders.filter(
        (order) => order.tenant_id === Number(tenantId) && order.customer_id === String(phone)
      );
      return {
        orders: rows,
        pagination: { page: 1, perPage: 10, total: rows.length, totalPages: 1 },
      };
    },
    async findOrder(tenantId, phone, orderId) {
      return (
        this.orders.find(
          (order) =>
            order.tenant_id === Number(tenantId) &&
            order.customer_id === String(phone) &&
            Number(order.id) === Number(orderId)
        ) || null
      );
    },
    async listOrderItems(tenantId, orderId) {
      return this.items[Number(orderId)] || [];
    },
    async getInvoice(tenantId, invoiceId) {
      return this.invoices[Number(invoiceId)] || null;
    },
    async listGiftCards(tenantId, phone) {
      return this.giftCards.filter((card) => card.customer_phone === String(phone));
    },
    async listLoyaltyMembership(tenantId, phone) {
      if (String(phone) === "9000000001") {
        return {
          id: 31,
          points_balance: 120,
          stamps_balance: 2,
          lifetime_points: 400,
          loyalty_tier_id: 1,
          referral_code: "ABCD1234",
        };
      }
      return null;
    },
    async listTiers() {
      return [
        { id: 1, name: "Silver", min_lifetime_points: 0 },
        { id: 2, name: "Gold", min_lifetime_points: 500 },
      ];
    },
    async listFavourites(tenantId, accountId) {
      return this.favourites.filter(
        (row) => Number(row.customer_account_id) === Number(accountId)
      );
    },
    async addFavourite(tenantId, accountId, menuItemId) {
      this.favourites.push({
        id: this.favourites.length + 100,
        menu_item_id: Number(menuItemId),
        customer_account_id: Number(accountId),
        title: "New item",
        price: 100,
      });
      return true;
    },
    async removeFavourite(tenantId, accountId, menuItemId) {
      const before = this.favourites.length;
      this.favourites = this.favourites.filter(
        (row) =>
          !(Number(row.customer_account_id) === Number(accountId) && Number(row.menu_item_id) === Number(menuItemId))
      );
      return this.favourites.length < before;
    },
    async listReservations(tenantId, phone) {
      return this.reservations.filter((row) => row.customer_id === String(phone));
    },
  };
}

const ALICE = { tenantId: TENANT, accountId: 1 };
const BOB = { tenantId: TENANT, accountId: 2 };

test("a customer only sees their own orders", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });
  const result = await service.listOrders(ALICE);

  assert.equal(result.orders.length, 1);
  assert.equal(Number(result.orders[0].id), 101);
  assert.equal(result.orders[0].totals.total_minor, 28320);
});

test("a customer cannot read the order of another customer", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });

  await assert.rejects(
    () => service.getOrder(ALICE, 102),
    (error) => {
      assert.equal(error.status, 404);
      assert.equal(error.code, "ORDER_NOT_FOUND");
      return true;
    }
  );
});

test("a customer cannot read the gift cards of another customer", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });

  const aliceCards = await service.listGiftCards(ALICE);
  const bobCards = await service.listGiftCards(BOB);

  assert.equal(aliceCards.length, 1);
  assert.equal(aliceCards[0].card_number, "GC-AAA");
  assert.equal(bobCards.length, 1);
  assert.equal(bobCards[0].card_number, "GC-BBB");
  assert.notEqual(aliceCards[0].id, bobCards[0].id);
});

test("a customer only sees their own reservations", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });

  const alice = await service.listReservations(ALICE);
  const bob = await service.listReservations(BOB);

  assert.equal(alice.length, 1);
  assert.equal(Number(alice[0].id), 81);
  assert.equal(bob.length, 1);
  assert.equal(Number(bob[0].id), 82);
});

test("the favourites are scoped by the account", async () => {
  const store = createMemoryStore();
  const service = portal.createPortalService({ store });

  const alice = await service.listFavourites(ALICE);
  const bob = await service.listFavourites(BOB);

  assert.equal(alice.length, 1);
  assert.equal(bob.length, 0);

  await service.addFavourite(BOB, 9);
  assert.equal((await service.listFavourites(BOB)).length, 1);
  assert.equal((await service.listFavourites(ALICE)).length, 1);
});

test("a favourite of another customer cannot be removed", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });

  await assert.rejects(
    () => service.removeFavourite(BOB, 5),
    (error) => {
      assert.equal(error.status, 404);
      return true;
    }
  );
});

test("the profile of a customer holds the loyalty balance and the tier", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });
  const profile = await service.getProfile(ALICE);

  assert.equal(profile.account.email, "alice@example.com");
  assert.equal(profile.loyalty.points, 120);
  assert.equal(profile.loyalty.tier.name, "Silver");
  assert.equal(profile.gift_cards.length, 1);
});

test("an unknown account cannot open the portal", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });

  await assert.rejects(
    () => service.getProfile({ tenantId: TENANT, accountId: 999 }),
    (error) => {
      assert.equal(error.status, 401);
      return true;
    }
  );
});

test("a request without an account cannot open the portal", async () => {
  const service = portal.createPortalService({ store: createMemoryStore() });

  await assert.rejects(
    () => service.getProfile({}),
    (error) => {
      assert.equal(error.status, 401);
      assert.equal(error.code, "CUSTOMER_AUTH_REQUIRED");
      return true;
    }
  );
});
