/**
 * The chart of accounts: the tree, the 17 account types and the postable gate.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const chart = require("../../src/services/chart_of_accounts.service");

test("there are 17 account types and 5 root types", () => {
  assert.equal(chart.ACCOUNT_TYPES.length, 17);
  assert.deepEqual(chart.ROOT_TYPES, ["Asset", "Liability", "Equity", "Income", "Expense"]);

  const types = new Set(chart.ACCOUNT_TYPES.map((item) => item.type));
  assert.equal(types.size, 17, "the account types must be unique");
});

test("every account type belongs to a known root type", () => {
  for (const item of chart.ACCOUNT_TYPES) {
    assert.ok(chart.ROOT_TYPES.includes(item.rootType), `${item.type} has an unknown root type`);
  }
});

test("the default chart of accounts is a realistic restaurant chart", () => {
  const codes = new Set();
  const systemKeys = new Set();

  for (const account of chart.DEFAULT_CHART_OF_ACCOUNTS) {
    assert.ok(!codes.has(account.code), `duplicate code ${account.code}`);
    codes.add(account.code);

    assert.ok(chart.isKnownAccountType(account.account_type), `unknown type ${account.account_type}`);
    assert.ok(chart.ROOT_TYPES.includes(account.root_type), `unknown root ${account.root_type}`);

    if (account.parent_code) {
      assert.ok(codes.has(account.parent_code), `${account.code} has an unknown parent`);
    }
    if (account.system_key) {
      assert.ok(!systemKeys.has(account.system_key), `duplicate system key ${account.system_key}`);
      systemKeys.add(account.system_key);
    }
  }

  for (const key of [
    "cash_in_hand",
    "bank_primary",
    "card_settlement_receivable",
    "upi_receivable",
    "accounts_receivable",
    "inventory",
    "gst_input_receivable",
    "gst_output_payable",
    "accounts_payable",
    "food_sales",
    "food_cost",
    "rent_expense",
    "salary_expense",
  ]) {
    assert.ok(systemKeys.has(key), `the default chart is missing "${key}"`);
  }
});

test("the account tree nests the children under their parent", () => {
  const accounts = [
    { id: 1, code: "1000", name: "Assets", parent_id: null },
    { id: 2, code: "1100", name: "Current Assets", parent_id: 1 },
    { id: 3, code: "1110", name: "Cash in Hand", parent_id: 2 },
    { id: 4, code: "4000", name: "Income", parent_id: null },
  ];

  const tree = chart.buildAccountTree(accounts);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].children.length, 1);
  assert.equal(tree[0].children[0].children.length, 1);
  assert.equal(tree[0].children[0].children[0].name, "Cash in Hand");
});

test("an account whose parent is missing is attached to the root", () => {
  const tree = chart.buildAccountTree([{ id: 9, code: "9999", name: "Orphan", parent_id: 404 }]);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].name, "Orphan");
});

test("the flat list of a tree carries the depth of every node", () => {
  const accounts = [
    { id: 1, code: "1000", name: "Assets", parent_id: null },
    { id: 2, code: "1100", name: "Current Assets", parent_id: 1 },
  ];
  const flat = chart.flattenAccountTree(chart.buildAccountTree(accounts));
  assert.equal(flat[0].depth, 0);
  assert.equal(flat[1].depth, 1);
});

test("a group account cannot receive a posting", () => {
  const group = { id: 1, name: "Assets", is_group: 1, is_postable: 0, is_active: 1 };
  assert.equal(chart.isPostableAccount(group), false);
  assert.throws(
    () => chart.assertPostableAccount(group),
    (error) => error.code === "ACCOUNT_NOT_POSTABLE"
  );
});

test("an inactive account cannot receive a posting", () => {
  const inactive = { id: 1, name: "Cash", is_group: 0, is_postable: 1, is_active: 0 };
  assert.throws(
    () => chart.assertPostableAccount(inactive),
    (error) => error.code === "ACCOUNT_INACTIVE"
  );
});

test("a postable account passes the gate", () => {
  const account = { id: 1, name: "Cash", is_group: 0, is_postable: 1, is_active: 1 };
  assert.equal(chart.isPostableAccount(account), true);
  assert.equal(chart.assertPostableAccount(account), account);
});

test("the system keys index the accounts of the chart", () => {
  const index = chart.indexBySystemKey([
    { id: 1, system_key: "cash_in_hand" },
    { id: 2, system_key: null },
    { id: 3, system_key: "food_sales" },
  ]);
  assert.equal(index.cash_in_hand.id, 1);
  assert.equal(index.food_sales.id, 3);
});

test("an amount is reported in minor units and as a readable string", () => {
  const formatted = chart.formatAmount(1234.5);
  assert.equal(formatted.amount, 1234.5);
  assert.equal(formatted.amount_minor, 123450);
  assert.ok(formatted.amount_formatted.includes("1,234.50"));
});
