/**
 * Loyalty: the earn maths, the tier resolution and the idempotent earn hook.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const events = require("../../src/services/events.service");
const loyalty = require("../../src/services/loyalty.service");

/**
 * An in-memory store with the same contract as the MySQL one.
 */
function createMemoryStore({ program, tiers, membership }) {
  const transactions = [];
  const members = new Map([[membership.phone, { ...membership }]]);

  return {
    transactions,
    members,
    async findMembership(tenantId, phone) {
      const member = members.get(String(phone));
      return member ? { ...member } : null;
    },
    async getProgram() {
      return program;
    },
    async listTiers() {
      return tiers;
    },
    async hasTransaction(tenantId, idempotencyKey) {
      return transactions.some((entry) => entry.idempotencyKey === idempotencyKey);
    },
    async insertTransaction(entry) {
      transactions.push(entry);
      return { id: transactions.length };
    },
    async updateMembership(tenantId, membershipId, patch) {
      for (const member of members.values()) {
        if (Number(member.id) === Number(membershipId)) Object.assign(member, patch);
      }
    },
  };
}

const PROGRAM = {
  id: 1,
  mode: "points",
  earn_rate: 1,
  redeem_rate: 1,
  min_redemption_points: 100,
  is_active: 1,
};

const TIERS = [
  { id: 1, name: "Silver", min_lifetime_points: 0, earn_multiplier: 1, redeem_rate: 1 },
  { id: 2, name: "Gold", min_lifetime_points: 500, earn_multiplier: 2, redeem_rate: 0.5 },
];

const MEMBER = {
  id: 7,
  phone: "9999900000",
  points_balance: 0,
  stamps_balance: 0,
  lifetime_points: 0,
  loyalty_tier_id: null,
  status: "active",
};

test("a paid order earns the points of the spent amount", () => {
  const { points, stamps } = loyalty.computeEarnPoints({
    mode: "points",
    earnRate: 1,
    earnMultiplier: 1,
    amountMinor: 1000, // 10.00
  });

  assert.equal(points, 10);
  assert.equal(stamps, 0);
});

test("the tier multiplier multiplies the earned points", () => {
  const { points } = loyalty.computeEarnPoints({
    mode: "points",
    earnRate: 1,
    earnMultiplier: 2,
    amountMinor: 1000,
  });

  assert.equal(points, 20);
});

test("the stamp mode earns one stamp per bill", () => {
  const { points, stamps } = loyalty.computeEarnPoints({
    mode: "stamps",
    earnRate: 1,
    amountMinor: 1000,
  });

  assert.equal(points, 0);
  assert.equal(stamps, 1);
});

test("an order without an amount earns nothing", () => {
  const { points, stamps } = loyalty.computeEarnPoints({ amountMinor: 0 });
  assert.equal(points, 0);
  assert.equal(stamps, 0);
});

test("the redemption value follows the redeem rate", () => {
  const result = loyalty.computeRedeemValue({ points: 100, redeemRate: 0.5 });

  assert.equal(result.allowed, true);
  assert.equal(result.amountMinor, 5000); // 50.00
});

test("a redemption below the minimum is refused", () => {
  const result = loyalty.computeRedeemValue({
    points: 10,
    redeemRate: 1,
    minRedemptionPoints: 100,
  });

  assert.equal(result.allowed, false);
  assert.equal(result.reason, "BELOW_MINIMUM_REDEMPTION");
});

test("the tier is the highest one the lifetime points reach", () => {
  assert.equal(loyalty.resolveTier(TIERS, 0).name, "Silver");
  assert.equal(loyalty.resolveTier(TIERS, 499).name, "Silver");
  assert.equal(loyalty.resolveTier(TIERS, 500).name, "Gold");
  assert.equal(loyalty.resolveTier(TIERS, 5000).name, "Gold");
  assert.equal(loyalty.resolveTier([], 500), null);
});

test("the paid order payload is read from every known alias", () => {
  const payload = loyalty.normalizePaidOrderPayload({
    tenant_id: 4,
    invoice_id: 91,
    order_id: 12,
    customer_phone: "9876543210",
    total: 250.5,
  });

  assert.equal(payload.tenantId, 4);
  assert.equal(payload.invoiceId, 91);
  assert.equal(payload.orderId, 12);
  assert.equal(payload.phone, "9876543210");
  assert.equal(payload.amountMinor, 25050);
});

test("the same invoice never earns twice", async () => {
  const store = createMemoryStore({ program: PROGRAM, tiers: TIERS, membership: MEMBER });
  const engine = loyalty.createLoyaltyEngine({ store });

  const first = await engine.earnOnPaidOrder({
    tenant_id: 1,
    invoice_id: 55,
    customer_phone: "9999900000",
    amount_minor: 1000,
  });
  const second = await engine.earnOnPaidOrder({
    tenant_id: 1,
    invoice_id: 55,
    customer_phone: "9999900000",
    amount_minor: 1000,
  });

  assert.equal(first.earned, true);
  assert.equal(first.points, 10);
  assert.equal(second.skipped, "ALREADY_EARNED");
  assert.equal(store.transactions.length, 1);
  assert.equal(store.members.get("9999900000").points_balance, 10);
  assert.equal(store.members.get("9999900000").lifetime_points, 10);
});

test("a duplicate order.paid event does not earn twice", async () => {
  const store = createMemoryStore({ program: PROGRAM, tiers: TIERS, membership: MEMBER });
  const engine = loyalty.createLoyaltyEngine({ store });

  events.reset();
  loyalty.registerLoyaltySubscriber({ engine });

  const event = {
    tenant_id: 1,
    invoice_id: 77,
    customer_phone: "9999900000",
    amount_minor: 2500,
  };

  events.emit("order.paid", event);
  await new Promise((resolve) => setTimeout(resolve, 20));
  events.emit("order.paid", event);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(store.transactions.length, 1);
  assert.equal(store.members.get("9999900000").points_balance, 25);

  events.reset();
});

test("a non member earns nothing", async () => {
  const store = createMemoryStore({ program: PROGRAM, tiers: TIERS, membership: MEMBER });
  const engine = loyalty.createLoyaltyEngine({ store });

  const result = await engine.earnOnPaidOrder({
    tenant_id: 1,
    invoice_id: 78,
    customer_phone: "9000000000",
    amount_minor: 1000,
  });

  assert.equal(result.skipped, "NO_MEMBERSHIP");
  assert.equal(store.transactions.length, 0);
});

test("the tier multiplier is used when the points are earned", async () => {
  const store = createMemoryStore({
    program: PROGRAM,
    tiers: TIERS,
    membership: { ...MEMBER, lifetime_points: 600, loyalty_tier_id: 2 },
  });
  const engine = loyalty.createLoyaltyEngine({ store });

  const result = await engine.earnOnPaidOrder({
    tenant_id: 1,
    invoice_id: 79,
    customer_phone: "9999900000",
    amount_minor: 1000,
  });

  assert.equal(result.points, 20); // 10 spent x the gold multiplier of 2
  assert.equal(result.tier_id, 2);
});
