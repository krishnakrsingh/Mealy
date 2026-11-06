/**
 * FEA-06: QR -> receipt -> feedback -> loyalty join -> win-back -> repeat
 * attribution without staff. Fakes only.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const billDelivery = require("../../src/services/bill_delivery.service");
const loyalty = require("../../src/services/loyalty.service");
const campaigns = require("../../src/services/campaign.service");
const crm = require("../../src/services/crm.service");

test("the auto bill message carries the feedback link and loyalty CTA", () => {
  const msg = billDelivery.buildBillMessage(
    { id: 9, bill_number: "INV-009", created_at: "2026-04-01", items: [], total_minor: 5000, paid_minor: 5000 },
    { storeName: "Demo", feedbackLink: "https://x/feedback/9", loyaltyJoinUrl: "https://x/loyalty/join" }
  );
  assert.match(msg, /Rate your meal: https:\/\/x\/feedback\/9/);
  assert.match(msg, /loyalty/);
  assert.match(msg, /https:\/\/x\/loyalty\/join/);
});

test("order.paid auto-sends the bill (fake sender)", async () => {
  const calls = [];
  const result = await billDelivery.handleOrderPaidAutoBill(
    { tenant_id: 2, invoice_id: 9, customer_phone: "+919876543210", amount: 100 },
    {
      send: async (tenantId, invoiceId, opts) => {
        calls.push({ tenantId, invoiceId, opts });
        return { status: "queued", provider: "sandbox" };
      },
    }
  );
  assert.equal(result.sent, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].invoiceId, 9);
});

test("order.paid without an invoice or phone is skipped silently", async () => {
  assert.deepEqual(await billDelivery.handleOrderPaidAutoBill({ tenant_id: 2 }), { skipped: "NO_INVOICE" });
  assert.deepEqual(
    await billDelivery.handleOrderPaidAutoBill({ tenant_id: 2, invoice_id: 9 }),
    { skipped: "NO_CUSTOMER" }
  );
});

test("guest feedback auto-joins loyalty and backfills earn (NO_MEMBERSHIP path)", async () => {
  const joined = [];
  const earned = [];
  const handler = loyalty.createFeedbackLoyaltyJoiner({
    find: async () => null, // NO_MEMBERSHIP
    join: async (tenantId, payload) => {
      joined.push({ tenantId, payload });
      return { id: 77, phone: payload.phone };
    },
    earn: async (payload) => {
      earned.push(payload);
      return { earned: true, points: 10, membership_id: 77 };
    },
  });
  const result = await handler({
    tenant_id: 2,
    phone: "+919876543210",
    name: "Guest",
    order_id: 5,
    invoice_id: 9,
    amount_minor: 10000,
  });
  assert.equal(result.joined, true);
  assert.equal(joined.length, 1, "public join path must run");
  assert.equal(earned.length, 1, "earn must be backfilled for the just-paid order");
  assert.equal(earned[0].invoice_id, 9);
  assert.equal(result.earn.earned, true);
});

test("an existing member is not re-joined but still earns", async () => {
  let joinCalls = 0;
  const handler = loyalty.createFeedbackLoyaltyJoiner({
    find: async () => ({ id: 3, phone: "+919876543210" }),
    join: async () => { joinCalls += 1; return { id: 3 }; },
    earn: async () => ({ earned: true, points: 5 }),
  });
  const result = await handler({ tenant_id: 2, phone: "+919876543210", invoice_id: 1, amount_minor: 5000 });
  assert.equal(result.joined, false);
  assert.equal(joinCalls, 0);
});

test("win-back selects only idle opted-in guests (pure)", () => {
  const now = new Date("2026-05-01T00:00:00Z");
  const customers = [
    { phone: "1", marketing_opt_in: 1, last_visit_at: "2026-04-10T00:00:00Z" }, // 21 days — idle at 14
    { phone: "2", marketing_opt_in: 1, last_visit_at: "2026-04-28T00:00:00Z" }, // fresh
    { phone: "3", marketing_opt_in: 0, last_visit_at: "2026-04-10T00:00:00Z" }, // no consent
    { phone: "4", marketing_opt_in: 1, last_visit_at: null }, // never returned
  ];
  const picked = campaigns.selectWinBackRecipientsFromList(customers, { idleDays: 14, now });
  assert.deepEqual(picked.map((c) => c.phone).sort(), ["1", "4"]);
});

test("per-campaign repeat attribution counts subsequent orders", () => {
  const stats = campaigns.computeCampaignRepeatStats({
    recipients: [{ recipient_key: "111" }, { recipient_key: "222" }, { recipient_key: "333" }, { recipient_key: "444" }],
    visits: [
      { phone: "111", visited_at: "2026-04-20T00:00:00Z" }, // after send -> repeat
      { phone: "222", visited_at: "2026-04-01T00:00:00Z" }, // before send -> no
      { phone: "333", visited_at: "2026-04-25T00:00:00Z" }, // after send -> repeat
    ],
    sentAt: "2026-04-15T00:00:00Z",
  });
  assert.equal(stats.recipients, 4);
  assert.equal(stats.repeats, 2);
  assert.equal(stats.repeat_rate, 50);
});

test("win-back + royalty job handlers are scheduler-registerable exports", () => {
  assert.equal(typeof campaigns.winBackJobHandler, "function");
  assert.equal(typeof campaigns.runWinBackJob, "function");
  assert.equal(typeof campaigns.selectWinBackRecipientsDB, "function");
  assert.equal(typeof campaigns.getCampaignRepeatReportDB, "function");
});

test("crm visit payload normalisation stays intact for attribution", () => {
  const v = crm.normalizeVisitPayload({ tenant_id: 2, phone: "999", invoice_id: 1, amount: 50 });
  assert.equal(v.phone, "999");
  assert.equal(v.amountMinor, 5000);
});
