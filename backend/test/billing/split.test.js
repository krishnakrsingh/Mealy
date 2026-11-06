const test = require("node:test");
const assert = require("node:assert/strict");

const { planSplit, reconcileToTarget, SPLIT_MODES } = require("../../src/services/split.service");
const { allocate, toMinor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* planSplit                                                                   */
/* -------------------------------------------------------------------------- */

test("an equal split gives every child a share and the shares add up", () => {
  const plan = planSplit({ parentTotalMinor: 10000, mode: "equal", allocations: [{}, {}, {}] });
  assert.equal(plan.children.length, 3);
  assert.equal(plan.children.reduce((a, c) => a + c.amount_minor, 0), 10000);
  assert.deepEqual(plan.children.map((c) => c.amount_minor), [3334, 3333, 3333]);
});

test("an amount split keeps the requested proportions but still adds up", () => {
  const plan = planSplit({
    parentTotalMinor: 10000,
    mode: "amount",
    allocations: [{ amount_minor: 3333 }, { amount_minor: 3333 }, { amount_minor: 3333 }],
  });
  const sum = plan.children.reduce((a, c) => a + c.amount_minor, 0);
  assert.equal(sum, 10000);
});

test("an amount split of an odd total never loses a paisa", () => {
  const plan = planSplit({
    parentTotalMinor: 100,
    mode: "amount",
    allocations: [{ amount_minor: 33 }, { amount_minor: 33 }, { amount_minor: 33 }],
  });
  const sum = plan.children.reduce((a, c) => a + c.amount_minor, 0);
  assert.equal(sum, 100);
});

test("a split by item groups the lines and adds up to the parent", () => {
  const plan = planSplit({
    parentTotalMinor: 10000,
    mode: "item",
    lines: [
      { id: "L1", net_minor: 3000, allocation_key: "item_1" },
      { id: "L2", net_minor: 2000, allocation_key: "item_2" },
      { id: "L3", net_minor: 1000, allocation_key: "item_1" },
    ],
  });
  assert.equal(plan.children.length, 2);
  assert.equal(plan.children.reduce((a, c) => a + c.amount_minor, 0), 10000);
  const burger = plan.children.find((c) => c.key === "item_1");
  assert.equal(burger.line_ids.length, 2);
});

test("a split by seat groups the lines per seat", () => {
  const plan = planSplit({
    parentTotalMinor: 5000,
    mode: "seat",
    lines: [
      { id: "L1", net_minor: 2000, seat: "A" },
      { id: "L2", net_minor: 3000, seat: "B" },
    ],
  });
  assert.equal(plan.children.length, 2);
  assert.equal(plan.children.reduce((a, c) => a + c.amount_minor, 0), 5000);
});

test("an unknown split mode is rejected", () => {
  assert.throws(
    () => planSplit({ parentTotalMinor: 100, mode: "nope" }),
    (error) => error.status === 400
  );
});

test("the supported split modes are the documented ones", () => {
  assert.deepEqual([...SPLIT_MODES].sort(), ["amount", "equal", "item", "seat"]);
});

/* -------------------------------------------------------------------------- */
/* the leakage test: 1000 random splits must sum EXACTLY to the parent         */
/* -------------------------------------------------------------------------- */

test("1000 random splits never leak or create a single paisa", () => {
  let seed = 20260501;
  const random = () => {
    // deterministic PRNG so a failure is always reproducible
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  for (let i = 0; i < 1000; i++) {
    const total = Math.floor(random() * 5_000_000) + 1;
    const shares = 1 + Math.floor(random() * 12);

    const weights = [];
    for (let w = 0; w < shares; w++) {
      weights.push(Math.floor(random() * 1_000_000));
    }

    const parts = allocate(total, weights);
    const sum = parts.reduce((a, b) => a + b, 0);
    assert.equal(sum, total, `allocate leaked on iteration ${i} (total ${total})`);

    const reconciled = reconcileToTarget(weights, total);
    const reconciledSum = reconciled.reduce((a, b) => a + b, 0);
    assert.equal(reconciledSum, total, `reconcile leaked on iteration ${i}`);
  }
});

test("a split of a random bill always adds up, whatever the mode", () => {
  let seed = 987654321;
  const random = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  const modes = ["amount", "equal", "item", "seat"];

  for (let i = 0; i < 1000; i++) {
    const total = Math.floor(random() * 1_000_000) + 1;
    const mode = modes[i % modes.length];
    const lines = [];
    const lineCount = 1 + Math.floor(random() * 8);
    for (let l = 0; l < lineCount; l++) {
      lines.push({
        id: `L${l}`,
        net_minor: Math.floor(random() * 100_000),
        allocation_key: `item_${l % 3}`,
        seat: `S${l % 2}`,
      });
    }

    const allocations =
      mode === "amount"
        ? lines.map(() => ({ amount_minor: Math.floor(random() * 50_000) }))
        : mode === "equal"
          ? lines.slice(0, 1 + Math.floor(random() * 4)).map(() => ({}))
          : null;

    const plan = planSplit({ parentTotalMinor: total, mode, allocations, lines });
    const sum = plan.children.reduce((a, c) => a + c.amount_minor, 0);
    assert.equal(sum, total, `${mode} split leaked on iteration ${i}`);
  }
});

/* -------------------------------------------------------------------------- */
/* money.allocate invariants                                                   */
/* -------------------------------------------------------------------------- */

test("allocate always sums back to the total, even with zero weights", () => {
  const parts = allocate(1000, [0, 0, 0]);
  assert.equal(parts.reduce((a, b) => a + b, 0), 1000);
});

test("allocate of an empty list is empty", () => {
  assert.deepEqual(allocate(1000, []), []);
});

test("minor units convert without losing a paisa", () => {
  assert.equal(toMinor("1234.56"), 123456);
  assert.equal(toMinor("0.01"), 1);
  assert.equal(toMinor(99.99), 9999);
});
