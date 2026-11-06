/**
 * The automatic draft-journal posting engine.
 *
 * Two rules are proven here:
 *   1. The engine NEVER posts — every entry it creates stays a draft.
 *   2. The engine is idempotent per source event — a repeated `order.paid`
 *      must not create a second journal entry.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const postingEngine = require("../../src/services/posting_engine.service");
const journal = require("../../src/services/journal.service");

const TENANT_ID = 7;

const ACCOUNTS = [
  { id: 101, tenant_id: TENANT_ID, code: "1110", name: "Cash in Hand", is_group: 0, is_postable: 1, is_active: 1 },
  { id: 201, tenant_id: TENANT_ID, code: "4100", name: "Food Sales", is_group: 0, is_postable: 1, is_active: 1 },
  { id: 202, tenant_id: TENANT_ID, code: "4110", name: "Beverage Sales", is_group: 0, is_postable: 1, is_active: 1 },
];

const RULES = [
  {
    id: 1,
    tenant_id: TENANT_ID,
    event_name: "order.paid",
    name: "Order paid",
    debit_account_key: "cash_in_hand",
    credit_account_key: "food_sales",
    tax_account_key: null,
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
    is_active: 1,
  },
];

const MAPPING = [
  { id: 1, tenant_id: TENANT_ID, logical_key: "cash_in_hand", account_id: 101, is_active: 1 },
  { id: 2, tenant_id: TENANT_ID, logical_key: "food_sales", account_id: 201, is_active: 1 },
];

/**
 * An in-memory stand-in for the MySQL pool that understands the handful of
 * statements the posting engine issues.
 */
function createFakePool() {
  const state = {
    journal_entries: [],
    journal_entry_lines: [],
    nextEntryId: 1,
    nextLineId: 1,
  };

  const run = (sql, params = []) => {
    const text = String(sql);

    if (/INSERT INTO journal_entries/i.test(text)) {
      const id = state.nextEntryId++;
      state.journal_entries.push({
        id,
        tenant_id: params[0],
        entry_no: params[1],
        entry_date: params[2],
        memo: params[3],
        reference: params[4],
        status: "draft",
        fiscal_year_id: params[5],
        period: params[6],
        total_debit: params[7],
        total_credit: params[8],
        source_type: params[9],
        source_id: params[10],
        source_event_key: params[11],
        attachment: params[12],
        created_by: params[13],
      });
      return { insertId: id, affectedRows: 1 };
    }

    if (/UPDATE journal_entries SET entry_no/i.test(text)) {
      const row = state.journal_entries.find(
        (entry) => entry.id === params[1] && entry.tenant_id === params[2]
      );
      if (row) row.entry_no = params[0];
      return { affectedRows: 1 };
    }

    if (/INSERT INTO journal_entry_lines/i.test(text)) {
      const id = state.nextLineId++;
      state.journal_entry_lines.push({
        id,
        tenant_id: params[0],
        journal_entry_id: params[1],
        line_no: params[2],
        account_id: params[3],
        description: params[4],
        debit: params[5],
        credit: params[6],
        tax_amount: params[7],
        tax_code: params[8],
        outlet_id: params[9],
        party_type: params[10],
        party_id: params[11],
      });
      return { insertId: id, affectedRows: 1 };
    }

    if (/FROM posting_rules/i.test(text)) {
      return RULES.filter(
        (rule) => rule.tenant_id === params[0] && rule.event_name === params[1]
      );
    }

    if (/FROM account_mapping/i.test(text)) {
      return MAPPING.filter((row) => row.tenant_id === params[0]);
    }

    if (/FROM chart_of_accounts/i.test(text)) {
      return ACCOUNTS.filter((row) => row.id === params[0] && row.tenant_id === params[1]);
    }

    if (/FROM accounting_periods/i.test(text)) return [];

    if (/FROM journal_entries/i.test(text)) {
      if (/source_event_key/.test(text)) {
        return state.journal_entries.filter(
          (entry) => entry.tenant_id === params[0] && entry.source_event_key === params[1]
        );
      }
      return state.journal_entries.filter(
        (entry) => entry.id === params[0] && entry.tenant_id === params[1]
      );
    }

    if (/FROM journal_entry_lines/i.test(text)) {
      return state.journal_entry_lines.filter(
        (row) => row.tenant_id === params[0] && row.journal_entry_id === params[1]
      );
    }

    return [];
  };

  const connection = {
    async query(sql, params = []) {
      return [run(sql, params), []];
    },
    async execute(sql, params = []) {
      return [run(sql, params), []];
    },
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
  };

  return {
    state,
    async query(sql, params = []) {
      const result = run(sql, params);
      if (result && !Array.isArray(result) && typeof result === "object") return [];
      return result;
    },
    async queryOne(sql, params = []) {
      const rows = await this.query(sql, params);
      return rows.length ? rows[0] : null;
    },
    async withTransaction(fn) {
      return fn(connection);
    },
  };
}

test("the engine creates a draft journal entry for a paid order", async (t) => {
  const fake = createFakePool();
  pool.setPool(fake);
  t.after(() => pool.setPool(null));

  const created = await postingEngine.handleDomainEvent("order.paid", {
    tenant_id: TENANT_ID,
    order_id: 42,
    amount_minor: 123456,
    invoice_id: 900,
  });

  assert.equal(created.length, 1);
  const entry = created[0];
  assert.equal(entry.status, "draft", "the engine must never post an entry");
  assert.equal(entry.source_type, "order.paid");
  assert.equal(entry.source_event_key, "order.paid:42:1");
  assert.equal(entry.lines.length, 2);

  const totals = journal.computeEntryTotals(entry.lines);
  assert.equal(totals.balanced, true);
  assert.equal(totals.debitMinor, 123456);
  assert.equal(totals.creditMinor, 123456);

  assert.equal(entry.lines[0].account_id, 101);
  assert.equal(entry.lines[1].account_id, 201);
});

test("a repeated order.paid does not create a second journal entry", async (t) => {
  const fake = createFakePool();
  pool.setPool(fake);
  t.after(() => pool.setPool(null));

  const payload = { tenant_id: TENANT_ID, order_id: 42, amount_minor: 123456 };

  const first = await postingEngine.handleDomainEvent("order.paid", payload);
  const second = await postingEngine.handleDomainEvent("order.paid", payload);
  const third = await postingEngine.handleDomainEvent("order.paid", { ...payload });

  assert.equal(first.length, 1);
  assert.equal(second.length, 0, "the second event must be ignored");
  assert.equal(third.length, 0, "the third event must be ignored");
  assert.equal(fake.state.journal_entries.length, 1, "only one entry may exist");
});

test("a different order creates its own journal entry", async (t) => {
  const fake = createFakePool();
  pool.setPool(fake);
  t.after(() => pool.setPool(null));

  await postingEngine.handleDomainEvent("order.paid", {
    tenant_id: TENANT_ID,
    order_id: 42,
    amount_minor: 100,
  });
  await postingEngine.handleDomainEvent("order.paid", {
    tenant_id: TENANT_ID,
    order_id: 43,
    amount_minor: 200,
  });

  assert.equal(fake.state.journal_entries.length, 2);
});

test("an event without a rule is ignored", async (t) => {
  const fake = createFakePool();
  pool.setPool(fake);
  t.after(() => pool.setPool(null));

  const created = await postingEngine.handleDomainEvent("payroll.posted", {
    tenant_id: TENANT_ID,
    payroll_run_id: 5,
    amount_minor: 5000,
  });

  assert.equal(created.length, 0);
  assert.equal(fake.state.journal_entries.length, 0);
});

test("an event without an amount is ignored", async (t) => {
  const fake = createFakePool();
  pool.setPool(fake);
  t.after(() => pool.setPool(null));

  const created = await postingEngine.handleDomainEvent("order.paid", {
    tenant_id: TENANT_ID,
    order_id: 77,
  });

  assert.equal(created.length, 0);
});

test("the idempotency key is derived from the event and the entity", () => {
  assert.equal(
    postingEngine.buildEventKey("order.paid", { order_id: 42 }),
    "order.paid:42"
  );
  assert.equal(
    postingEngine.buildEventKey("payment.captured", { payment_id: 7, order_id: 42 }),
    "payment.captured:7"
  );
  assert.equal(
    postingEngine.buildEventKey("order.paid", { order_id: 42 }, 3),
    "order.paid:42:3"
  );
  assert.equal(postingEngine.buildEventKey("order.paid", {}), null);
});

test("the amount basis picks the right field of the payload", () => {
  const payload = { total_minor: 1000, tax_minor: 180, tip_minor: 50, sub_total_minor: 820 };
  assert.equal(postingEngine.resolveAmount(payload, "total"), 1000);
  assert.equal(postingEngine.resolveAmount(payload, "tax"), 180);
  assert.equal(postingEngine.resolveAmount(payload, "tip"), 50);
  assert.equal(postingEngine.resolveAmount(payload, "net"), 820);
});

test("a major-unit amount in the payload is converted to the paisa", () => {
  assert.equal(postingEngine.resolveAmount({ total: 123.45 }, "total"), 12345);
});

test("the draft journal of a rule is always balanced", () => {
  const rule = {
    id: 1,
    event_name: "order.paid",
    name: "Order paid",
    debit_account_key: "cash_in_hand",
    credit_account_key: "food_sales",
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  };
  const mapping = { cash_in_hand: 101, food_sales: 201 };

  const draft = postingEngine.buildDraftJournalForEvent(
    rule,
    { order_id: 1, amount_minor: 999 },
    mapping
  );

  assert.ok(draft);
  assert.equal(draft.debit_minor, draft.credit_minor);
  assert.equal(draft.debit_minor, 999);
});

test("a tax line is added and the entry still balances", () => {
  const rule = {
    id: 1,
    event_name: "order.paid",
    name: "Order paid with tax",
    debit_account_key: "cash_in_hand",
    credit_account_key: "food_sales",
    tax_account_key: "gst_output_payable",
    amount_basis: "total",
    tax_treatment: "on_gross",
    tax_percent: 5,
  };
  const mapping = { cash_in_hand: 101, food_sales: 201, gst_output_payable: 301 };

  const draft = postingEngine.buildDraftJournalForEvent(
    rule,
    { order_id: 1, amount_minor: 10000 },
    mapping
  );

  assert.equal(draft.lines.length, 3);
  assert.equal(draft.debit_minor, draft.credit_minor);
  assert.equal(draft.debit_minor, 10500);
  assert.equal(draft.lines[2].credit_minor, 500);
});

test("without an account mapping no entry is produced", () => {
  const rule = {
    id: 1,
    event_name: "order.paid",
    name: "Order paid",
    debit_account_key: "cash_in_hand",
    credit_account_key: "food_sales",
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  };

  const draft = postingEngine.buildDraftJournalForEvent(
    rule,
    { order_id: 1, amount_minor: 100 },
    {}
  );

  assert.equal(draft, null);
});
