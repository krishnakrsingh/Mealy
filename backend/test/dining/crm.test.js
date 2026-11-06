/**
 * CRM: the visit statistics are maintained by the order.paid subscriber and
 * must never count the same invoice twice.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const events = require("../../src/services/events.service");
const crm = require("../../src/services/crm.service");

/**
 * An in-memory store with the same contract as the MySQL one.
 */
function createMemoryStore() {
  const visits = [];
  const customers = new Map();

  return {
    visits,
    customers,
    async findCustomer(tenantId, phone) {
      return customers.get(String(phone)) || null;
    },
    async upsertCustomer(tenantId, data) {
      const customer = customers.get(String(data.phone)) || {
        phone: String(data.phone),
        name: data.name || data.phone,
        email: data.email || null,
        total_visits: 0,
        total_spend: 0,
        last_visit_at: null,
      };
      customer.name = data.name || customer.name;
      customer.email = data.email || customer.email;
      customers.set(String(data.phone), customer);
      return customer;
    },
    async hasVisit(tenantId, invoiceId) {
      return visits.some((visit) => Number(visit.invoiceId) === Number(invoiceId));
    },
    async insertVisit(entry) {
      visits.push(entry);
      const customer = customers.get(String(entry.phone));
      customer.total_visits += 1;
      customer.total_spend += Number(entry.amount || 0);
      customer.last_visit_at = new Date().toISOString();
      return { id: visits.length };
    },
    async refreshStats() {},
  };
}

test("the visit payload is read from every known alias", () => {
  const payload = crm.normalizeVisitPayload({
    tenant_id: 3,
    invoice_id: 12,
    order_id: 34,
    customer_phone: "9876500000",
    amount: 100,
    source: "pos",
  });

  assert.equal(payload.tenantId, 3);
  assert.equal(payload.invoiceId, 12);
  assert.equal(payload.orderId, 34);
  assert.equal(payload.phone, "9876500000");
  assert.equal(payload.amountMinor, 10000);
  assert.equal(payload.source, "pos");
});

test("a paid order records one visit", async () => {
  const store = createMemoryStore();
  const engine = crm.createCrmEngine({ store });

  const result = await engine.recordVisit({
    tenant_id: 1,
    invoice_id: 5,
    customer_phone: "9876500000",
    amount: 250,
  });

  assert.equal(result.recorded, true);
  assert.equal(store.visits.length, 1);
  assert.equal(store.customers.get("9876500000").total_visits, 1);
});

test("a duplicate order.paid event does not count the visit twice", async () => {
  const store = createMemoryStore();
  const engine = crm.createCrmEngine({ store });

  events.reset();
  crm.registerCrmSubscriber({ engine });

  const event = {
    tenant_id: 1,
    invoice_id: 9,
    customer_phone: "9876500000",
    amount: 250,
  };

  events.emit("order.paid", event);
  await new Promise((resolve) => setTimeout(resolve, 20));
  events.emit("order.paid", event);
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(store.visits.length, 1);
  assert.equal(store.customers.get("9876500000").total_visits, 1);
  assert.equal(store.customers.get("9876500000").total_spend, 250);

  events.reset();
});

test("a guest without a phone number is ignored", async () => {
  const store = createMemoryStore();
  const engine = crm.createCrmEngine({ store });

  const result = await engine.recordVisit({ tenant_id: 1, invoice_id: 11, amount: 100 });

  assert.equal(result.skipped, "NO_CUSTOMER");
  assert.equal(store.visits.length, 0);
});
