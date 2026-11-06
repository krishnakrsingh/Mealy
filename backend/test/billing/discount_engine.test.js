const test = require("node:test");
const assert = require("node:assert/strict");

const {
  evaluateDiscounts,
  isWithinSchedule,
  allocateUnits,
  REJECTION_REASONS,
} = require("../../src/services/discount_engine.service");

/* -------------------------------------------------------------------------- */
/* helpers                                                                     */
/* -------------------------------------------------------------------------- */

const line = (over = {}) => ({
  id: over.id ?? "L1",
  item_id: over.item_id ?? 10,
  category_id: over.category_id ?? 5,
  table_id: over.table_id ?? 2,
  order_type: over.order_type ?? "dine_in",
  payment_type_id: over.payment_type_id ?? 7,
  quantity: over.quantity ?? 1,
  unit_price_minor: over.unit_price_minor ?? 10000,
  tax_rate: over.tax_rate ?? 5,
  tax_type: over.tax_type ?? "exclusive",
});

const discount = (over = {}) => ({
  id: over.id ?? 1,
  name: over.name ?? "Test discount",
  type: over.type ?? "percentage",
  value: over.value ?? 10,
  value_minor: over.value_minor,
  scope: over.scope ?? "order",
  application: over.application ?? "manual",
  stacking_mode: over.stacking_mode ?? "allow",
  priority: over.priority ?? 100,
  tax_treatment: over.tax_treatment ?? "tax_after_discount",
  max_discount_amount_minor: over.max_discount_amount_minor ?? null,
  min_order_amount_minor: over.min_order_amount_minor ?? null,
  valid_from: over.valid_from ?? null,
  valid_to: over.valid_to ?? null,
  valid_days: over.valid_days ?? null,
  valid_from_time: over.valid_from_time ?? null,
  valid_to_time: over.valid_to_time ?? null,
  requires_approval: over.requires_approval ?? false,
  is_active: over.is_active ?? true,
  targets: over.targets ?? [],
  conditions: over.conditions ?? [],
  buy_x_quantity: over.buy_x_quantity ?? null,
  get_y_quantity: over.get_y_quantity ?? null,
  buy_x_get_y_discount_percent: over.buy_x_get_y_discount_percent ?? 100,
});

/* -------------------------------------------------------------------------- */
/* percentage                                                                  */
/* -------------------------------------------------------------------------- */

test("percentage discount reduces the total by the right amount", () => {
  const result = evaluateDiscounts({
    lines: [line({ quantity: 2, unit_price_minor: 10000 })],
    discounts: [discount({ type: "percentage", value: 10 })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].amount_minor, 2000); // 10% of 20000
  assert.equal(result.totals.gross_minor, 20000);
  assert.equal(result.totals.discount_minor, 2000);
  assert.equal(result.totals.net_minor, 18000);
  // 5% tax on the discounted value
  assert.equal(result.totals.tax_minor, 900);
  assert.equal(result.totals.total_minor, 18900);
});

test("a 100% percentage discount is reported as complimentary", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 5000 })],
    discounts: [discount({ type: "percentage", value: 100 })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied[0].type, "complimentary");
  assert.equal(result.applied[0].complimentary, true);
  assert.equal(result.lines[0].is_complimentary, true);
  assert.equal(result.totals.discount_minor, 5000);
  assert.equal(result.totals.net_minor, 0);
});

/* -------------------------------------------------------------------------- */
/* fixed + allocation                                                          */
/* -------------------------------------------------------------------------- */

test("a fixed discount is split across the lines and the parts sum exactly", () => {
  const result = evaluateDiscounts({
    lines: [
      line({ id: "A", unit_price_minor: 3333 }),
      line({ id: "B", unit_price_minor: 3334 }),
      line({ id: "C", unit_price_minor: 3333 }),
    ],
    discounts: [discount({ type: "fixed", value_minor: 1000 })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  const allocations = result.applied[0].allocations;
  const sum = allocations.reduce((acc, a) => acc + a.amount_minor, 0);
  assert.equal(sum, 1000);
  assert.equal(result.totals.discount_minor, 1000);
});

test("a fixed discount never exceeds the discountable base", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 1000 })],
    discounts: [discount({ type: "fixed", value_minor: 99999 })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.totals.discount_minor, 1000);
  assert.equal(result.totals.net_minor, 0);
});

test("a fixed discount is capped by max_discount_amount", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [discount({ type: "fixed", value_minor: 5000, max_discount_amount_minor: 1200 })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.totals.discount_minor, 1200);
});

/* -------------------------------------------------------------------------- */
/* stacking                                                                    */
/* -------------------------------------------------------------------------- */

test("stacking_mode allow applies every discount", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [
      discount({ id: 1, type: "percentage", value: 10, stacking_mode: "allow" }),
      discount({ id: 2, type: "percentage", value: 10, stacking_mode: "allow" }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1", "2"] },
  });

  assert.equal(result.applied.length, 2);
  // 10% of 10000 = 1000, then 10% of the remaining 9000 = 900
  assert.equal(result.totals.discount_minor, 1900);
});

test("stacking_mode highest_wins keeps only the most valuable discount", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [
      discount({ id: 1, type: "percentage", value: 10, stacking_mode: "highest_wins" }),
      discount({ id: 2, type: "percentage", value: 30, stacking_mode: "highest_wins" }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1", "2"] },
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].discount_id, 2);
  assert.equal(result.totals.discount_minor, 3000);
  assert.ok(result.rejected.some((r) => r.reason === REJECTION_REASONS.STACKED));
});

test("stacking_mode prevent isolates the discount", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [
      discount({ id: 1, type: "percentage", value: 10, stacking_mode: "prevent" }),
      discount({ id: 2, type: "percentage", value: 30, stacking_mode: "allow" }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1", "2"] },
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].discount_id, 1);
  assert.equal(result.totals.discount_minor, 1000);
});

test("stacking_mode priority applies only the highest priority discount", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [
      discount({ id: 1, type: "percentage", value: 10, priority: 50, stacking_mode: "priority" }),
      discount({ id: 2, type: "percentage", value: 30, priority: 10, stacking_mode: "priority" }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1", "2"] },
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].discount_id, 2);
});

/* -------------------------------------------------------------------------- */
/* scope                                                                       */
/* -------------------------------------------------------------------------- */

test("an item-scoped discount only touches the matching lines", () => {
  const result = evaluateDiscounts({
    lines: [
      line({ id: "A", item_id: 1, unit_price_minor: 10000 }),
      line({ id: "B", item_id: 2, unit_price_minor: 10000 }),
    ],
    discounts: [
      discount({
        id: 1,
        type: "percentage",
        value: 10,
        scope: "item",
        targets: [{ target_type: "menu_item", target_id: "2" }],
      }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.applied[0].allocations.length, 1);
  assert.equal(result.applied[0].allocations[0].line_id, "B");
  assert.equal(result.totals.discount_minor, 1000);
});

test("a scoped discount without targets is rejected", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, scope: "category", targets: [] })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected[0].reason, REJECTION_REASONS.NO_TARGETS);
});

/* -------------------------------------------------------------------------- */
/* schedule + conditions                                                       */
/* -------------------------------------------------------------------------- */

test("a discount outside its validity window is rejected", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [
      discount({
        id: 1,
        valid_from: "2026-06-01T00:00:00",
        valid_to: "2026-06-30T23:59:59",
      }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected[0].reason, REJECTION_REASONS.NOT_STARTED);
});

test("valid_days restricts the discount to the listed weekdays", () => {
  // 2026-05-01 is a Friday (weekday 5)
  const friday = new Date("2026-05-01T12:00:00");
  assert.equal(friday.getDay(), 5);

  const allowed = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, valid_days: "[5,6]" })],
    now: friday,
    context: { manualDiscountIds: ["1"] },
  });
  assert.equal(allowed.applied.length, 1);

  const notAllowed = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, valid_days: "[0,1]" })],
    now: friday,
    context: { manualDiscountIds: ["1"] },
  });
  assert.equal(notAllowed.applied.length, 0);
  assert.equal(notAllowed.rejected[0].reason, REJECTION_REASONS.INVALID_DAY);
});

test("a time window that crosses midnight is honoured", () => {
  const at = new Date("2026-05-01T23:30:00");
  const inside = isWithinSchedule(
    discount({ id: 1, valid_from_time: "22:00:00", valid_to_time: "02:00:00" }),
    at
  );
  assert.equal(inside.ok, true);

  const outside = isWithinSchedule(
    discount({ id: 1, valid_from_time: "09:00:00", valid_to_time: "17:00:00" }),
    at
  );
  assert.equal(outside.ok, false);
  assert.equal(outside.reason, REJECTION_REASONS.OUTSIDE_TIME_WINDOW);
});

test("the min_amount condition is evaluated against the order total", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [
      discount({
        id: 1,
        conditions: [{ condition_type: "min_amount", operator: "gte", value: "200.00" }],
      }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected[0].reason, REJECTION_REASONS.CONDITION_FAILED);
});

/* -------------------------------------------------------------------------- */
/* approval + limits                                                           */
/* -------------------------------------------------------------------------- */

test("a discount that requires approval is flagged", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, requires_approval: true })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.needs_approval, true);
  assert.equal(result.approver_required, "manager");
  assert.equal(result.applied[0].needs_approval, true);
});

test("a manager satisfies an approval requirement", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, requires_approval: true })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"], isManager: true },
  });

  assert.equal(result.needs_approval, true, "the discount still needs a recorded approval");
  assert.equal(result.approver_required, "manager");
});

test("the reason max_percent caps the percentage that may be granted", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [discount({ id: 1, type: "percentage", value: 50 })],
    now: new Date("2026-05-01T12:00:00"),
    context: {
      manualDiscountIds: ["1"],
      reason: { id: 1, reason: "Manager goodwill", max_percent: 20, max_amount: null },
    },
  });

  assert.equal(result.totals.discount_minor, 2000);
  assert.equal(result.applied[0].capped, true);
});

test("the reason max_amount caps a fixed discount", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000 })],
    discounts: [discount({ id: 1, type: "fixed", value_minor: 5000 })],
    now: new Date("2026-05-01T12:00:00"),
    context: {
      manualDiscountIds: ["1"],
      reason: { id: 1, reason: "Manager goodwill", max_percent: null, max_amount: 1500 },
    },
  });

  assert.equal(result.totals.discount_minor, 1500);
});

test("a reason that requires a manager escalates the approval", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1 })],
    now: new Date("2026-05-01T12:00:00"),
    context: {
      manualDiscountIds: ["1"],
      reason: { id: 1, reason: "Wrong item", requires_manager: true },
      isManager: false,
    },
  });

  assert.equal(result.needs_approval, true);
  assert.equal(result.approver_required, "manager");
});

/* -------------------------------------------------------------------------- */
/* buy x get y                                                                 */
/* -------------------------------------------------------------------------- */

test("buy x get y makes the extra unit free", () => {
  const result = evaluateDiscounts({
    lines: [line({ id: "A", item_id: 3, quantity: 3, unit_price_minor: 2500 })],
    discounts: [
      discount({
        id: 1,
        type: "buy_x_get_y",
        buy_x_quantity: 2,
        get_y_quantity: 1,
        value: 0,
      }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 1);
  assert.equal(result.totals.discount_minor, 2500);
  assert.equal(result.totals.net_minor, 5000);
});

test("buy x get y does nothing when the block is not complete", () => {
  const result = evaluateDiscounts({
    lines: [line({ id: "A", item_id: 3, quantity: 2, unit_price_minor: 2500 })],
    discounts: [
      discount({ id: 1, type: "buy_x_get_y", buy_x_quantity: 2, get_y_quantity: 1, value: 0 }),
    ],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.totals.discount_minor, 0);
});

/* -------------------------------------------------------------------------- */
/* tax treatment                                                               */
/* -------------------------------------------------------------------------- */

test("tax_after_discount taxes the discounted value", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000, tax_rate: 10 })],
    discounts: [discount({ id: 1, type: "percentage", value: 50, tax_treatment: "tax_after_discount" })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.totals.net_minor, 5000);
  assert.equal(result.totals.tax_minor, 500);
  assert.equal(result.totals.total_minor, 5500);
});

test("tax_before_discount keeps the tax on the pre-discount value", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 10000, tax_rate: 10 })],
    discounts: [discount({ id: 1, type: "percentage", value: 50, tax_treatment: "tax_before_discount" })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  assert.equal(result.totals.net_minor, 5000);
  assert.equal(result.totals.tax_minor, 1000);
  assert.equal(result.totals.total_minor, 6000);
});

test("inclusive pricing extracts the tax instead of adding it", () => {
  const result = evaluateDiscounts({
    lines: [line({ unit_price_minor: 11000, tax_rate: 10, tax_type: "inclusive" })],
    discounts: [discount({ id: 1, value: 0, tax_treatment: "inclusive" })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"] },
  });

  // no discount applied, but the tax is extracted from the inclusive price
  assert.equal(result.totals.net_minor, 11000);
  assert.equal(result.totals.tax_minor, 1000);
  assert.equal(result.totals.total_minor, 11000);
});

/* -------------------------------------------------------------------------- */
/* manual vs automatic                                                         */
/* -------------------------------------------------------------------------- */

test("a manual discount is ignored when it was not requested", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, application: "manual" })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: [] },
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected[0].reason, REJECTION_REASONS.NOT_REQUESTED);
});

test("an automatic discount is applied without being requested", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1, application: "automatic" })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: [] },
  });

  assert.equal(result.applied.length, 1);
});

test("an already applied discount is not applied twice", () => {
  const result = evaluateDiscounts({
    lines: [line()],
    discounts: [discount({ id: 1 })],
    now: new Date("2026-05-01T12:00:00"),
    context: { manualDiscountIds: ["1"], appliedDiscountIds: ["1"] },
  });

  assert.equal(result.applied.length, 0);
  assert.equal(result.rejected[0].reason, REJECTION_REASONS.ALREADY_APPLIED);
});

/* -------------------------------------------------------------------------- */
/* allocation helpers                                                          */
/* -------------------------------------------------------------------------- */

test("allocateUnits never hands out more units than a line holds", () => {
  const units = allocateUnits(5, [2, 3]);
  assert.equal(units.reduce((a, b) => a + b, 0), 5);
  assert.ok(units[0] <= 2);
  assert.ok(units[1] <= 3);
});

test("allocateUnits clamps the request to the available capacity", () => {
  const units = allocateUnits(10, [2, 3]);
  assert.equal(units.reduce((a, b) => a + b, 0), 5);
});
