/**
 * Supplier quotations: the lifecycle, validity and the comparison ranking
 * (price / lead time / terms).
 *
 * Pure logic only — no database is needed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  QUOTATION_STATUSES,
  canTransitionQuotation,
  assertQuotationTransition,
  isQuotationValid,
  scorePaymentTerms,
  priceQuotationAgainstSet,
  compareQuotations,
} = require("../../src/services/quotation.service");

/* -------------------------------------------------------------------------- */
/* The lifecycle                                                               */
/* -------------------------------------------------------------------------- */

test("the quotation statuses are the documented ones", () => {
  assert.deepEqual([...QUOTATION_STATUSES].sort(), [
    "awarded",
    "draft",
    "expired",
    "received",
    "rejected",
    "submitted",
  ]);
});

test("a quotation follows draft -> submitted -> received -> awarded", () => {
  assert.equal(canTransitionQuotation("draft", "submitted"), true);
  assert.equal(canTransitionQuotation("submitted", "received"), true);
  assert.equal(canTransitionQuotation("received", "awarded"), true);
  assert.equal(canTransitionQuotation("draft", "awarded"), false);
  assert.throws(
    () => assertQuotationTransition("awarded", "rejected"),
    (error) => error.status === 409 && error.code === "INVALID_QUOTATION_TRANSITION"
  );
});

/* -------------------------------------------------------------------------- */
/* Validity + terms                                                            */
/* -------------------------------------------------------------------------- */

test("a quotation without a validity date never expires", () => {
  assert.equal(isQuotationValid(null), true);
});

test("an expired quotation is not valid", () => {
  assert.equal(isQuotationValid("2020-01-01", new Date("2026-10-23")), false);
  assert.equal(isQuotationValid("2026-10-23", new Date("2026-10-23T12:00:00")), true); // end of day
  assert.equal(isQuotationValid("2026-10-22", new Date("2026-10-23")), false);
});

test("payment terms score from advance (0) to net 60 (5)", () => {
  assert.equal(scorePaymentTerms("100% advance"), 0);
  assert.equal(scorePaymentTerms("COD"), 1);
  assert.equal(scorePaymentTerms("net 7"), 2);
  assert.equal(scorePaymentTerms("net 15"), 3);
  assert.equal(scorePaymentTerms("net 30"), 4);
  assert.equal(scorePaymentTerms("net 60"), 5);
  assert.equal(scorePaymentTerms(null), 2);
});

/* -------------------------------------------------------------------------- */
/* Pricing against a reference set                                             */
/* -------------------------------------------------------------------------- */

test("the total price uses the quoted unit prices", () => {
  const { total_price, missing_items } = priceQuotationAgainstSet(
    [
      { inventory_item_id: 1, unit_price: 2 },
      { inventory_item_id: 2, unit_price: 5 },
    ],
    [
      { inventory_item_id: 1, quantity: 10 },
      { inventory_item_id: 2, quantity: 4 },
    ]
  );
  assert.equal(total_price, 40);
  assert.deepEqual(missing_items, []);
});

test("a quotation that misses an item cannot be priced", () => {
  const { total_price, missing_items } = priceQuotationAgainstSet(
    [{ inventory_item_id: 1, unit_price: 2 }],
    [
      { inventory_item_id: 1, quantity: 10 },
      { inventory_item_id: 2, quantity: 4 },
    ]
  );
  assert.equal(total_price, null);
  assert.deepEqual(missing_items, [2]);
});

/* -------------------------------------------------------------------------- */
/* Comparison ranking                                                          */
/* -------------------------------------------------------------------------- */

const REFERENCE = [
  { inventory_item_id: 1, quantity: 10 },
  { inventory_item_id: 2, quantity: 4 },
];

function makeQuotation(id, overrides = {}) {
  return {
    supplier_quotation_id: id,
    supplier_id: id,
    supplier_name: `Supplier ${id}`,
    status: "received",
    valid_until: "2099-12-31",
    lead_time_days: 3,
    payment_terms: "net 30",
    items: [
      { inventory_item_id: 1, unit_price: 2 },
      { inventory_item_id: 2, unit_price: 5 },
    ],
    ...overrides,
  };
}

test("the cheapest quotation ranks first", () => {
  const { ranking, best_quotation_id } = compareQuotations(
    [
      makeQuotation(1),
      makeQuotation(2, {
        items: [
          { inventory_item_id: 1, unit_price: 1.8 },
          { inventory_item_id: 2, unit_price: 4.5 },
        ],
      }),
    ],
    REFERENCE
  );
  assert.equal(best_quotation_id, 2);
  assert.equal(ranking[0].rank, 1);
  assert.equal(ranking[0].total_price, 36);
  assert.equal(ranking[1].total_price, 40);
});

test("a faster lead time beats a marginally dearer quote", () => {
  const { ranking } = compareQuotations(
    [
      makeQuotation(1, { lead_time_days: 1, payment_terms: "net 30" }),
      makeQuotation(2, { lead_time_days: 14, payment_terms: "net 30" }),
    ],
    REFERENCE
  );
  /* same price, same terms: the 1-day lead time wins */
  assert.equal(ranking[0].supplier_quotation_id, 1);
});

test("better payment terms can overtake on equal price and lead time", () => {
  const { ranking } = compareQuotations(
    [
      makeQuotation(1, { payment_terms: "100% advance" }),
      makeQuotation(2, { payment_terms: "net 60" }),
    ],
    REFERENCE
  );
  assert.equal(ranking[0].supplier_quotation_id, 2);
});

test("an expired quotation can never rank first", () => {
  const { ranking } = compareQuotations(
    [
      makeQuotation(1, { valid_until: "2020-01-01" }),
      makeQuotation(2),
    ],
    REFERENCE,
    { now: new Date("2026-10-23") }
  );
  assert.equal(ranking[0].supplier_quotation_id, 2);
  assert.equal(ranking[1].valid, false);
});

test("a quotation missing an item is penalised in the ranking", () => {
  const { ranking } = compareQuotations(
    [
      makeQuotation(1, {
        items: [{ inventory_item_id: 1, unit_price: 0.5 }],
      }),
      makeQuotation(2),
    ],
    REFERENCE
  );
  assert.equal(ranking[0].supplier_quotation_id, 2);
  assert.deepEqual(ranking[1].missing_items, [2]);
});

test("an empty comparison has no winner", () => {
  const { ranking, best_quotation_id } = compareQuotations([], REFERENCE);
  assert.deepEqual(ranking, []);
  assert.equal(best_quotation_id, null);
});
