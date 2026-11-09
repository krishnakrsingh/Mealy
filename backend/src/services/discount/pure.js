/**
 * PURE discount evaluation engine.
 *
 * This module NEVER touches the database. It takes an in-memory description of
 * the order lines + the candidate discounts and returns the discounts that apply,
 * the per-line allocation of every discount, and the resulting totals.
 *
 * MONEY RULE: every amount in this module is an INTEGER number of minor units
 * (paise for INR). Percentages are plain numbers (5 === 5%). `now` is a Date.
 *
 * ---------------------------------------------------------------------------
 * SEMANTICS (kept explicit so the behaviour is auditable)
 * ---------------------------------------------------------------------------
 *
 * Discount types
 *   percentage    `value` is a percent (0-100). Applied to the remaining
 *                 discountable base of every eligible line.
 *   fixed         `value` is a minor-unit amount. It is spread across the
 *                 eligible lines with `money.allocate`, so the parts always sum
 *                 back to the discount exactly (no lost paise).
 *   buy_x_get_y   For every group of eligible lines with the same item, each
 *                 full `buy_x + get_y` block gives `get_y` units free. The free
 *                 units are spread across the group with the same exact-split
 *                 allocator. `buy_x_get_y_discount_percent` < 100 turns the
 *                 offer into a partial discount instead of a free item.
 *
 * Target scopes
 *   order | item | category | table | order_type | payment_type
 *   A scoped discount only touches the lines matching one of its targets.
 *   `order` always matches every line.
 *
 * Stacking modes
 *   allow        every candidate is applied, in priority order, each one on the
 *                base that is left after the previous one.
 *   prevent      this discount must not be combined with anything. When any
 *                candidate uses `prevent`, only the most valuable `prevent`
 *                candidate is applied, on its own.
 *   highest_wins only the single most valuable candidate is applied.
 *   priority     candidates are sorted by `priority` (lowest number first) and
 *                only the first one that applies is used.
 *   When several candidates are present the strictest mode wins:
 *   prevent > highest_wins > priority > allow.
 *
 * Tax treatment (per line, decided by the discount, default `tax_after_discount`)
 *   tax_after_discount  tax is computed on the discounted value.
 *   tax_before_discount tax is computed on the pre-discount value, so the
 *                        discount does NOT reduce the tax.
 *   exclusive           tax is added on top of the (discounted) value.
 *   inclusive           the price already contains the tax; the tax is extracted
 *                        from the discounted value and not added again.
 *
 * Schedule / conditions
 *   valid_from / valid_to      absolute window (inclusive).
 *   valid_days                 JSON array or CSV of weekday numbers 0=Sunday.
 *   valid_from_time/valid_to_time  local time window; a window whose end is
 *                        smaller than its start crosses midnight.
 *   conditions                 min_amount, max_amount, day_of_week, time_window,
 *                        item_quantity (plus customer_segment).
 *
 * Approval + limits
 *   `requires_approval` on the discount  -> result.needs_approval = true and
 *                                           result.approver_required = "manager".
 *   `discount_reasons` limits (context.reason.max_percent / max_amount) cap the
 *   discount that may be granted for that reason; `requires_manager` on the
 *   reason escalates to a manager approval.
 *
 * A 100% percentage discount is reported as `complimentary`.
 */

const { percentOf, allocate, toMinor } = require("../../utils/money");

const DISCOUNT_TYPES = Object.freeze(["percentage", "fixed", "buy_x_get_y"]);
const SCOPES = Object.freeze([
  "order",
  "item",
  "category",
  "table",
  "order_type",
  "payment_type",
]);
const STACKING_MODES = Object.freeze(["allow", "prevent", "highest_wins", "priority"]);
const TAX_TREATMENTS = Object.freeze([
  "tax_before_discount",
  "tax_after_discount",
  "inclusive",
  "exclusive",
]);
const CONDITION_TYPES = Object.freeze([
  "min_amount",
  "max_amount",
  "day_of_week",
  "time_window",
  "item_quantity",
  "customer_segment",
]);

const REJECTION_REASONS = Object.freeze({
  INACTIVE: "INACTIVE",
  NOT_STARTED: "NOT_STARTED",
  EXPIRED: "EXPIRED",
  INVALID_DAY: "INVALID_DAY",
  OUTSIDE_TIME_WINDOW: "OUTSIDE_TIME_WINDOW",
  NOT_REQUESTED: "NOT_REQUESTED",
  ALREADY_APPLIED: "ALREADY_APPLIED",
  CONDITION_FAILED: "CONDITION_FAILED",
  MIN_ORDER_NOT_MET: "MIN_ORDER_NOT_MET",
  NO_TARGETS: "NO_TARGETS",
  NO_ELIGIBLE_LINES: "NO_ELIGIBLE_LINES",
  ZERO_VALUE: "ZERO_VALUE",
  LIMIT_EXCEEDED: "LIMIT_EXCEEDED",
  STACKED: "STACKED",
});

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

function int(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function sum(list, pick) {
  return list.reduce((acc, item) => acc + (pick ? pick(item) : item), 0);
}

/** Parse a `valid_days` column that may hold a JSON array or a CSV list. */
function parseDays(raw) {
  if (raw === null || raw === undefined || raw === "") return [];
  if (Array.isArray(raw)) return raw.map((d) => int(d)).filter((d) => d >= 0 && d <= 6);
  if (typeof raw === "object") return [];
  const text = String(raw).trim();
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((d) => int(d)).filter((d) => d >= 0 && d <= 6);
      }
    } catch (e) {
      /* fall through */
    }
  }
  return text
    .split(",")
    .map((d) => int(d.trim()))
    .filter((d) => d >= 0 && d <= 6);
}

/** Parse a `TIME` column ("14:30", "14:30:00") into minutes since midnight. */
function parseTime(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") return clamp(int(raw), 0, 1439);
  const text = String(raw).trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;
  return clamp(int(match[1]) * 60 + int(match[2]), 0, 1439);
}

function minutesOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}

/** Normalise a `time_window` condition value: "14:00-18:00" | "14:00,18:00". */
function parseWindow(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (Array.isArray(raw) && raw.length >= 2) {
    return { from: parseTime(raw[0]), to: parseTime(raw[1]) };
  }
  const text = String(raw).trim();
  const dash = text.split("-");
  if (dash.length === 2) {
    return { from: parseTime(dash[0]), to: parseTime(dash[1]) };
  }
  const comma = text.split(",");
  if (comma.length === 2) {
    return { from: parseTime(comma[0]), to: parseTime(comma[1]) };
  }
  return null;
}

/** Is `minutes` inside [from, to]? Supports windows that cross midnight. */
function withinWindow(minutes, from, to) {
  if (from === null && to === null) return true;
  if (from === null) return minutes <= to;
  if (to === null) return minutes >= from;
  if (from <= to) return minutes >= from && minutes <= to;
  // crosses midnight
  return minutes >= from || minutes <= to;
}

/** Accept "12.50", 12.5, "1250" (major units) and minor-unit numbers. */
function toMinorish(value) {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return int(n);
}

/**
 * Money stored in a DECIMAL column is in MAJOR units (rupees). The engine
 * works in minor units, so the DECIMAL columns are converted on the way in.
 */
function decimalToMinor(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return toMinor(n);
}

/* -------------------------------------------------------------------------- */
/* Normalisation                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Normalise one order line.
 * @param {object} line
 * @param {number} index
 */
function normalizeLine(line, index) {
  const quantity = Math.max(0, int(line?.quantity, 0));
  const unitPrice = int(line?.unit_price_minor, 0);
  const gross = unitPrice * quantity;
  return {
    id: line?.id ?? `line_${index}`,
    item_id: line?.item_id ?? null,
    category_id: line?.category_id ?? null,
    table_id: line?.table_id ?? null,
    order_type: line?.order_type ?? null,
    payment_type_id: line?.payment_type_id ?? null,
    seat: line?.seat ?? null,
    quantity,
    unit_price_minor: unitPrice,
    gross_minor: gross,
    tax_rate: num(line?.tax_rate, 0),
    tax_type: line?.tax_type === "inclusive" ? "inclusive" : "exclusive",
    // mutable during evaluation
    discount_minor: 0,
    remaining_minor: gross,
    net_minor: gross,
    tax_minor: 0,
    is_complimentary: false,
  };
}

/**
 * Normalise a discount definition coming from the DB.
 * Money-ish fields are converted to minor units here so the engine only ever
 * deals with integers.
 */
function normalizeDiscount(discount) {
  const targets = Array.isArray(discount?.targets) ? discount.targets : [];
  const conditions = Array.isArray(discount?.conditions) ? discount.conditions : [];
  const maxAmount =
    discount?.max_discount_amount_minor !== undefined &&
    discount?.max_discount_amount_minor !== null
      ? int(discount.max_discount_amount_minor)
      : decimalToMinor(discount?.max_discount_amount);

  return {
    id: discount?.id ?? null,
    name: discount?.name || `discount_${discount?.id ?? "unknown"}`,
    type: DISCOUNT_TYPES.includes(discount?.type) ? discount.type : "percentage",
    value: num(discount?.value, 0),
    value_minor:
      discount?.value_minor !== undefined && discount?.value_minor !== null
        ? int(discount.value_minor)
        : toMinor(num(discount?.value, 0)),
    buy_x_quantity: int(discount?.buy_x_quantity, 0),
    get_y_quantity: int(discount?.get_y_quantity, 0),
    buy_x_get_y_discount_percent: num(
      discount?.buy_x_get_y_discount_percent,
      100
    ),
    scope: SCOPES.includes(discount?.scope) ? discount.scope : "order",
    application: discount?.application === "automatic" ? "automatic" : "manual",
    stacking_mode: STACKING_MODES.includes(discount?.stacking_mode)
      ? discount.stacking_mode
      : "allow",
    priority: int(discount?.priority, 100),
    tax_treatment: TAX_TREATMENTS.includes(discount?.tax_treatment)
      ? discount.tax_treatment
      : "tax_after_discount",
    max_discount_amount_minor: maxAmount,
    min_order_amount_minor:
      discount?.min_order_amount_minor !== undefined &&
      discount?.min_order_amount_minor !== null
        ? int(discount.min_order_amount_minor)
        : decimalToMinor(discount?.min_order_amount),
    valid_from: discount?.valid_from || null,
    valid_to: discount?.valid_to || null,
    valid_days: discount?.valid_days ?? null,
    valid_from_time: discount?.valid_from_time ?? null,
    valid_to_time: discount?.valid_to_time ?? null,
    requires_approval: Boolean(discount?.requires_approval),
    is_active: discount?.is_active === undefined ? true : Boolean(discount.is_active),
    targets: targets.map((t) => ({
      target_type: String(t?.target_type || "").toLowerCase(),
      target_id: t?.target_id === null || t?.target_id === undefined ? null : String(t.target_id),
    })),
    conditions: conditions.map((c) => ({
      condition_type: c?.condition_type,
      operator: c?.operator || "eq",
      value: c?.value,
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* Schedule + conditions                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Validate the schedule window of a discount.
 * @returns {{ok:boolean, reason?:string}}
 */
function isWithinSchedule(discount, at) {
  if (discount.valid_from) {
    const from = new Date(discount.valid_from);
    if (!Number.isNaN(from.getTime()) && at < from) {
      return { ok: false, reason: REJECTION_REASONS.NOT_STARTED };
    }
  }
  if (discount.valid_to) {
    const to = new Date(discount.valid_to);
    if (!Number.isNaN(to.getTime()) && at > to) {
      return { ok: false, reason: REJECTION_REASONS.EXPIRED };
    }
  }
  const days = parseDays(discount.valid_days);
  if (days.length && !days.includes(at.getDay())) {
    return { ok: false, reason: REJECTION_REASONS.INVALID_DAY };
  }
  const fromTime = parseTime(discount.valid_from_time);
  const toTime = parseTime(discount.valid_to_time);
  if (!withinWindow(minutesOfDay(at), fromTime, toTime)) {
    return { ok: false, reason: REJECTION_REASONS.OUTSIDE_TIME_WINDOW };
  }
  return { ok: true };
}

/**
 * Evaluate the condition rows attached to a discount.
 * @param {object} discount normalised discount
 * @param {object} facts  { grossMinor, totalQuantity, itemQuantity, now, customerSegment }
 * @returns {{ok:boolean, reason?:string, failed?:object}}
 */
function evaluateConditions(discount, facts) {
  for (const condition of discount.conditions) {
    const type = condition.condition_type;
    const operator = condition.operator || "eq";
    let ok = true;

    switch (type) {
      case "min_amount": {
        const limit = decimalToMinor(condition.value) ?? 0;
        ok = facts.grossMinor >= limit;
        break;
      }
      case "max_amount": {
        const limit = decimalToMinor(condition.value) ?? 0;
        ok = facts.grossMinor <= limit;
        break;
      }
      case "day_of_week": {
        const days = parseDays(condition.value);
        ok = !days.length || days.includes(facts.now.getDay());
        break;
      }
      case "time_window": {
        const win = parseWindow(condition.value);
        if (!win) {
          ok = true;
          break;
        }
        ok = withinWindow(minutesOfDay(facts.now), win.from, win.to);
        break;
      }
      case "item_quantity": {
        const limit = toMinorish(condition.value);
        const actual = facts.itemQuantity ?? facts.totalQuantity;
        if (operator === "gte" || operator === "eq") ok = actual >= limit;
        else if (operator === "lte") ok = actual <= limit;
        else if (operator === "gt") ok = actual > limit;
        else if (operator === "lt") ok = actual < limit;
        else if (operator === "in") {
          const list = String(condition.value || "")
            .split(",")
            .map((v) => toMinorish(v.trim()));
          ok = list.includes(actual);
        } else ok = actual === limit;
        break;
      }
      case "customer_segment": {
        const wanted = String(condition.value || "")
          .split(",")
          .map((v) => v.trim().toLowerCase())
          .filter(Boolean);
        const actual = String(facts.customerSegment || "").toLowerCase();
        ok = !wanted.length || wanted.includes(actual);
        break;
      }
      default:
        ok = true;
    }

    if (!ok) {
      return { ok: false, reason: REJECTION_REASONS.CONDITION_FAILED, failed: condition };
    }
  }
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Scope matching                                                              */
/* -------------------------------------------------------------------------- */

function targetMatches(discount, targetType, targetValue) {
  if (targetValue === null || targetValue === undefined) return false;
  const wanted = String(targetValue);
  return discount.targets.some((t) => {
    if (t.target_id !== wanted) return false;
    if (!t.target_type) return true;
    const aliases = {
      item: ["menu_item", "item", "menuitem"],
      category: ["category", "categories"],
      table: ["table", "store_table"],
      order_type: ["order_type", "ordertype", "delivery_type"],
      payment_type: ["payment_type", "payment_method", "payment_method_id"],
    };
    const allowed = aliases[targetType] || [targetType];
    return allowed.includes(t.target_type);
  });
}

/**
 * Which lines may this discount touch?
 */
function eligibleLines(discount, lines) {
  switch (discount.scope) {
    case "order":
      return lines;
    case "item":
      return lines.filter((l) => targetMatches(discount, "item", l.item_id));
    case "category":
      return lines.filter((l) => targetMatches(discount, "category", l.category_id));
    case "table":
      return lines.filter((l) => targetMatches(discount, "table", l.table_id));
    case "order_type":
      return lines.filter((l) => targetMatches(discount, "order_type", l.order_type));
    case "payment_type":
      return lines.filter((l) => targetMatches(discount, "payment_type", l.payment_type_id));
    default:
      return [];
  }
}

/* -------------------------------------------------------------------------- */
/* Allocation                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Split `total` units across `quantities` so that the parts sum exactly to
 * `total` and no line receives more units than it holds.
 */
function allocateUnits(total, quantities) {
  const qty = quantities.map((q) => Math.max(0, int(q, 0)));
  const capacity = sum(qty);
  let units = Math.max(0, Math.min(int(total, 0), capacity));
  if (!qty.length) return [];

  const out = allocate(units, qty);
  // `allocate` distributes proportionally; clamp to the capacity and redistribute.
  let overflow = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] > qty[i]) {
      overflow += out[i] - qty[i];
      out[i] = qty[i];
    }
  }
  if (overflow > 0) {
    for (let i = 0; i < out.length && overflow > 0; i++) {
      const room = qty[i] - out[i];
      const take = Math.min(room, overflow);
      out[i] += take;
      overflow -= take;
    }
  }
  // Still short? Remove from the biggest lines (should not happen).
  let deficit = units - sum(out);
  while (deficit > 0) {
    let idx = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i] > 0 && (idx === -1 || out[i] > out[idx])) idx = i;
    }
    if (idx === -1) break;
    out[idx] -= 1;
    deficit -= 1;
  }
  units = sum(out);
  return out;
}

/**
 * Spread `total` minor units across the given lines proportionally to their
 * remaining base. The parts always sum back to `total`.
 */
function allocateOverLines(total, lines) {
  const weights = lines.map((l) => Math.max(0, l.remaining_minor));
  return allocate(Math.max(0, int(total, 0)), weights);
}

/* -------------------------------------------------------------------------- */
/* Discount computation                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Compute the discount a single candidate would produce on the current state
 * of the lines. Returns null when the discount produces nothing.
 *
 * @returns {{total:number, allocations:number[], complimentary:boolean}|null}
 */
function computeDiscount(discount, lines) {
  const eligible = eligibleLines(discount, lines).filter((l) => l.remaining_minor > 0);
  if (!eligible.length) return null;

  if (discount.type === "percentage") {
    let pct = clamp(discount.value, 0, 100);
    if (pct <= 0) return null;
    const raw = eligible.map((l) => percentOf(l.remaining_minor, pct));
    let total = sum(raw);
    if (total <= 0) return null;
    if (
      discount.max_discount_amount_minor !== null &&
      total > discount.max_discount_amount_minor
    ) {
      total = discount.max_discount_amount_minor;
    }
    const allocations = allocateOverLines(total, eligible);
    return {
      total: sum(allocations),
      allocations,
      complimentary: pct >= 100,
    };
  }

  if (discount.type === "fixed") {
    const base = sum(eligible, (l) => l.remaining_minor);
    let amount = discount.value_minor;
    if (amount <= 0) return null;
    if (amount > base) amount = base;
    if (
      discount.max_discount_amount_minor !== null &&
      amount > discount.max_discount_amount_minor
    ) {
      amount = discount.max_discount_amount_minor;
    }
    if (amount <= 0) return null;
    const allocations = allocateOverLines(amount, eligible);
    return { total: sum(allocations), allocations, complimentary: false };
  }

  if (discount.type === "buy_x_get_y") {
    const buyX = Math.max(1, discount.buy_x_quantity);
    const getY = Math.max(1, discount.get_y_quantity);
    const block = buyX + getY;

    // group the eligible lines by item
    const groups = new Map();
    for (const line of eligible) {
      const key = line.item_id === null || line.item_id === undefined
        ? `__line_${line.id}`
        : `item_${line.item_id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(line);
    }

    let total = 0;
    const perLine = new Map();
    let complimentary = false;

    for (const group of groups.values()) {
      const groupQty = sum(group, (l) => l.quantity);
      const freeUnits = Math.floor(groupQty / block) * getY;
      if (freeUnits <= 0) continue;
      const units = allocateUnits(freeUnits, group.map((l) => l.quantity));
      group.forEach((line, index) => {
        const unitsForLine = units[index] || 0;
        if (unitsForLine <= 0) return;
        const value = unitsForLine * line.unit_price_minor;
        const percent = clamp(discount.buy_x_get_y_discount_percent, 0, 100);
        let discounted = percent >= 100 ? value : percentOf(value, percent);
        /* BOGO cap (mono-money): never discount more than the line still
           owes. A stacked prior discount may have left less than the
           free-unit value, and an uncapped allocation would push
           discount_minor past gross / net below zero. */
        const alreadyAlloc = perLine.get(line.id) || 0;
        discounted = Math.min(discounted, Math.max(0, line.remaining_minor - alreadyAlloc));
        if (discounted <= 0) return;
        if (percent >= 100) complimentary = true;
        total += discounted;
        perLine.set(line.id, alreadyAlloc + discounted);
      });
    }

    if (total <= 0) return null;
    /* Global cap: the discount can never exceed the discountable base,
       hence never the order gross. */
    const base = sum(eligible, (l) => l.remaining_minor);
    if (total > base) {
      total = base;
      const allocations = allocateOverLines(total, eligible);
      if (total <= 0) return null;
      return { total: sum(allocations), allocations, complimentary };
    }
    if (
      discount.max_discount_amount_minor !== null &&
      total > discount.max_discount_amount_minor
    ) {
      total = discount.max_discount_amount_minor;
      const raw = eligible.map((l) => perLine.get(l.id) || 0);
      const scaled = allocate(total, raw);
      /* allocate() can push a part above a line's remaining base when
         raw weights are proportional — clamp and redistribute. */
      const capped = scaled.map((amt, i) =>
        Math.min(Math.max(0, amt), Math.max(0, eligible[i].remaining_minor))
      );
      const short = total - sum(capped);
      let allocations = capped;
      if (short !== 0) {
        if (short > 0) {
          /* top-up lines that still have headroom, in order */
          for (let i = 0; i < allocations.length && short > 0; i++) {
            const room = Math.max(0, eligible[i].remaining_minor - allocations[i]);
            const take = Math.min(room, short);
            allocations[i] += take;
            short -= take;
          }
        } else {
          allocations = allocateOverLines(total, eligible);
        }
      }
      return { total: sum(allocations), allocations, complimentary };
    }
    const allocations = eligible.map((l) => perLine.get(l.id) || 0);
    /* Final invariant: discount_minor must never exceed gross. */
    if (sum(allocations) > base) {
      const clamped = allocateOverLines(base, eligible);
      return { total: sum(clamped), allocations: clamped, complimentary };
    }
    return { total: sum(allocations), allocations, complimentary };
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Tax                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Extract the tax that is already contained in an inclusive price.
 * @returns {{base:number, tax:number}}
 */
function extractInclusiveTax(amountMinor, ratePercent) {
  const amount = int(amountMinor, 0);
  const rate = num(ratePercent, 0);
  if (amount <= 0 || rate <= 0) return { base: amount, tax: 0 };
  const base = Math.round((amount * 100) / (100 + rate));
  return { base, tax: amount - base };
}

/**
 * Compute the tax of one line according to the tax treatment.
 *
 * A line whose price already contains the tax (`tax_type = "inclusive"`) is
 * always treated as inclusive: the tax is extracted, never added.
 *
 * @returns {{tax:number, total:number}}
 */
function computeLineTax(line, treatment) {
  const rate = num(line.tax_rate, 0);
  const inclusive = line.tax_type === "inclusive" || treatment === "inclusive";
  const base = treatment === "tax_before_discount" ? line.gross_minor : line.net_minor;

  if (inclusive) {
    const { tax } = extractInclusiveTax(base, rate);
    return { tax, total: line.net_minor };
  }
  const tax = percentOf(base, rate);
  return { tax, total: line.net_minor + tax };
}

/* -------------------------------------------------------------------------- */
/* Engine                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Choose the effective stacking mode for a set of candidates.
 */
function resolveStackingMode(candidates) {
  if (candidates.some((d) => d.stacking_mode === "prevent")) return "prevent";
  if (candidates.some((d) => d.stacking_mode === "highest_wins")) return "highest_wins";
  if (candidates.some((d) => d.stacking_mode === "priority")) return "priority";
  return "allow";
}

/**
 * Apply the per-reason limits coming from `discount_reasons`.
 * Returns the (possibly reduced) discount and whether it was capped.
 */
function applyReasonLimits(discount, computed) {
  const reason = computed.context?.reason;
  let total = computed.total;
  let capped = false;
  let allocations = computed.allocations;

  if (!reason) return { total, allocations, capped };

  if (discount.type === "percentage" && reason.max_percent !== null && reason.max_percent !== undefined) {
    const limit = num(reason.max_percent, 100);
    const effectivePct = Math.min(discount.value, limit);
    if (effectivePct < discount.value) {
      const eligible = computed.eligible;
      const raw = eligible.map((l) => percentOf(l.remaining_minor, effectivePct));
      total = sum(raw);
      if (total > computed.total) total = computed.total;
      allocations = allocateOverLines(total, eligible);
      capped = true;
    }
  }

  if (
    (discount.type === "fixed" || discount.type === "buy_x_get_y") &&
    reason.max_amount !== null &&
    reason.max_amount !== undefined
  ) {
    const limit = int(reason.max_amount, 0);
    if (limit >= 0 && total > limit) {
      total = limit;
      allocations = allocateOverLines(total, computed.eligible);
      capped = true;
    }
  }

  return { total, allocations, capped };
}

/**
 * Evaluate every candidate discount against the order lines.
 *
 * @param {object} params
 * @param {Array} params.lines   order lines (minor units)
 * @param {Array} params.discounts candidate discounts
 * @param {Date}  [params.now]   evaluation instant
 * @param {object} [params.context]
 * @returns {object} evaluation result
 */
function evaluateDiscounts({ lines = [], discounts = [], now, context = {} } = {}) {
  const at = now instanceof Date ? now : new Date(now || Date.now());
  const ctx = {
    currency: context.currency || "INR",
    isManager: Boolean(context.isManager),
    role: context.role || null,
    reason: context.reason || null,
    manualDiscountIds: new Set(
      (context.manualDiscountIds || []).map((d) => String(d))
    ),
    appliedDiscountIds: new Set(
      (context.appliedDiscountIds || []).map((d) => String(d))
    ),
    customerSegment: context.customerSegment || null,
    stackable: context.stackable !== false,
    now: at,
  };

  const normLines = lines.map(normalizeLine);
  const grossMinor = sum(normLines, (l) => l.gross_minor);
  const totalQuantity = sum(normLines, (l) => l.quantity);
  const facts = {
    grossMinor,
    totalQuantity,
    itemQuantity: context.itemQuantity ?? totalQuantity,
    now: at,
    customerSegment: ctx.customerSegment,
  };

  const applied = [];
  const rejected = [];

  /* 1 — filter candidates --------------------------------------------- */
  const candidates = [];
  for (const raw of discounts || []) {
    const discount = normalizeDiscount(raw);
    const label = { discount_id: discount.id, name: discount.name };

    if (!discount.is_active) {
      rejected.push({ ...label, reason: REJECTION_REASONS.INACTIVE });
      continue;
    }
    if (discount.application === "manual" && !ctx.manualDiscountIds.has(String(discount.id))) {
      rejected.push({ ...label, reason: REJECTION_REASONS.NOT_REQUESTED });
      continue;
    }
    if (ctx.appliedDiscountIds.has(String(discount.id))) {
      rejected.push({ ...label, reason: REJECTION_REASONS.ALREADY_APPLIED });
      continue;
    }
    const schedule = isWithinSchedule(discount, at);
    if (!schedule.ok) {
      rejected.push({ ...label, reason: schedule.reason });
      continue;
    }
    const conditions = evaluateConditions(discount, facts);
    if (!conditions.ok) {
      rejected.push({ ...label, reason: conditions.reason, condition: conditions.failed });
      continue;
    }
    if (
      discount.min_order_amount_minor !== null &&
      grossMinor < discount.min_order_amount_minor
    ) {
      rejected.push({ ...label, reason: REJECTION_REASONS.MIN_ORDER_NOT_MET });
      continue;
    }
    if (discount.scope !== "order" && discount.targets.length === 0) {
      rejected.push({ ...label, reason: REJECTION_REASONS.NO_TARGETS });
      continue;
    }
    if (!eligibleLines(discount, normLines).length) {
      rejected.push({ ...label, reason: REJECTION_REASONS.NO_ELIGIBLE_LINES });
      continue;
    }
    candidates.push(discount);
  }

  /* 2 — resolve stacking ---------------------------------------------- */
  const stackingMode = resolveStackingMode(candidates);
  let selected = [];

  if (stackingMode === "allow") {
    selected = candidates
      .slice()
      .sort((a, b) => a.priority - b.priority || String(a.id).localeCompare(String(b.id)));
  } else if (stackingMode === "prevent" || stackingMode === "highest_wins") {
    // evaluate every candidate on the untouched lines and keep the best one
    const probe = normLines.map((l) => ({ ...l }));
    const scoped = candidates.filter(
      (d) => stackingMode === "highest_wins" || d.stacking_mode === "prevent"
    );
    const pool = scoped.length ? scoped : candidates;

    let best = null;
    for (const discount of pool) {
      const computed = computeDiscount(discount, probe);
      if (!computed) continue;
      if (!best || computed.total > best.computed.total) best = { discount, computed };
    }
    if (best) selected = [best.discount];
    for (const discount of candidates) {
      if (best && discount.id === best.discount.id) continue;
      rejected.push({
        discount_id: discount.id,
        name: discount.name,
        reason: REJECTION_REASONS.STACKED,
      });
    }
  } else {
    // priority: the first candidate (by priority) that yields a discount wins
    const ordered = candidates
      .slice()
      .sort((a, b) => a.priority - b.priority || String(a.id).localeCompare(String(b.id)));
    const probe = normLines.map((l) => ({ ...l }));
    for (const discount of ordered) {
      const computed = computeDiscount(discount, probe);
      if (!computed) {
        rejected.push({
          discount_id: discount.id,
          name: discount.name,
          reason: REJECTION_REASONS.ZERO_VALUE,
        });
        continue;
      }
      selected = [discount];
      for (const other of ordered) {
        if (other.id === discount.id) continue;
        rejected.push({
          discount_id: other.id,
          name: other.name,
          reason: REJECTION_REASONS.STACKED,
        });
      }
      break;
    }
  }

  /* 3 — apply ---------------------------------------------------------- */
  let needsApproval = false;
  let approverRequired = null;

  for (const discount of selected) {
    const eligible = eligibleLines(discount, normLines).filter((l) => l.remaining_minor > 0);
    if (!eligible.length) {
      rejected.push({
        discount_id: discount.id,
        name: discount.name,
        reason: REJECTION_REASONS.NO_ELIGIBLE_LINES,
      });
      continue;
    }

    const computed = computeDiscount(discount, normLines);
    if (!computed) {
      rejected.push({
        discount_id: discount.id,
        name: discount.name,
        reason: REJECTION_REASONS.ZERO_VALUE,
      });
      continue;
    }

    const limited = applyReasonLimits(discount, {
      total: computed.total,
      allocations: computed.allocations,
      eligible,
      context: ctx,
    });

    if (limited.total <= 0) {
      rejected.push({
        discount_id: discount.id,
        name: discount.name,
        reason: REJECTION_REASONS.ZERO_VALUE,
      });
      continue;
    }

    // write the allocation back on the lines
    eligible.forEach((line, index) => {
      const amount = limited.allocations[index] || 0;
      line.discount_minor += amount;
      line.remaining_minor = Math.max(0, line.remaining_minor - amount);
      if (computed.complimentary && amount > 0) line.is_complimentary = true;
    });

    const discountNeedsApproval = discount.requires_approval;
    const reasonNeedsManager = Boolean(ctx.reason?.requires_manager) && !ctx.isManager;
    if (discountNeedsApproval || reasonNeedsManager) {
      needsApproval = true;
      approverRequired = "manager";
    }

    applied.push({
      discount_id: discount.id,
      name: discount.name,
      type: computed.complimentary ? "complimentary" : discount.type,
      scope: discount.scope,
      stacking_mode: discount.stacking_mode,
      tax_treatment: discount.tax_treatment,
      value: discount.value,
      amount_minor: sum(limited.allocations),
      capped: limited.capped,
      complimentary: computed.complimentary,
      needs_approval: discountNeedsApproval || reasonNeedsManager,
      approver_required: discountNeedsApproval || reasonNeedsManager ? "manager" : null,
      allocations: eligible.map((line, index) => ({
        line_id: line.id,
        amount_minor: limited.allocations[index] || 0,
      })),
    });
  }

  /* 4 — totals --------------------------------------------------------- */
  for (const line of normLines) {
    line.net_minor = line.gross_minor - line.discount_minor;
  }

  // The tax treatment of the applied discounts decides how tax is computed.
  // The strictest treatment wins so the engine never over-collects tax.
  const taxTreatment = applied.length
    ? applied.reduce((acc, d) => {
        const order = ["exclusive", "tax_after_discount", "tax_before_discount", "inclusive"];
        return order.indexOf(d.tax_treatment) > order.indexOf(acc) ? d.tax_treatment : acc;
      }, "exclusive")
    : "tax_after_discount";

  for (const line of normLines) {
    const { tax, total } = computeLineTax(line, taxTreatment);
    line.tax_minor = tax;
    line.total_minor = total;
  }

  const discountMinor = sum(normLines, (l) => l.discount_minor);
  const netMinor = sum(normLines, (l) => l.net_minor);
  const taxMinor = sum(normLines, (l) => l.tax_minor);
  const totalMinor = sum(normLines, (l) => l.total_minor);

  return {
    evaluated_at: at.toISOString(),
    stacking_mode: stackingMode,
    applied,
    rejected,
    lines: normLines.map((l) => ({
      id: l.id,
      item_id: l.item_id,
      category_id: l.category_id,
      quantity: l.quantity,
      unit_price_minor: l.unit_price_minor,
      gross_minor: l.gross_minor,
      discount_minor: l.discount_minor,
      net_minor: l.net_minor,
      tax_minor: l.tax_minor,
      tax_rate: l.tax_rate,
      tax_type: l.tax_type,
      is_complimentary: l.is_complimentary,
    })),
    totals: {
      gross_minor: grossMinor,
      discount_minor: discountMinor,
      net_minor: netMinor,
      tax_minor: taxMinor,
      total_minor: totalMinor,
      quantity: totalQuantity,
    },
    needs_approval: needsApproval,
    approver_required: approverRequired,
  };
}

module.exports = {
  evaluateDiscounts,
  normalizeDiscount,
  normalizeLine,
  isWithinSchedule,
  evaluateConditions,
  computeDiscount,
  allocateUnits,
  allocateOverLines,
  extractInclusiveTax,
  computeLineTax,
  resolveStackingMode,
  DISCOUNT_TYPES,
  SCOPES,
  STACKING_MODES,
  TAX_TREATMENTS,
  CONDITION_TYPES,
  REJECTION_REASONS,
};
