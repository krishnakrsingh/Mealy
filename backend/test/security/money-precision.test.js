/**
 * Money-precision regression test.
 *
 * The platform stores money as DECIMAL(14,2) and does arithmetic in INTEGER
 * MINOR UNITS (paise) through `src/utils/money.js`. Raw float arithmetic on a
 * money value is a rounding bug waiting to happen Ã¢â‚¬â€ `0.1 + 0.2 !== 0.3`.
 *
 * This test:
 *   1. unit-tests `src/utils/money.js` (the only place float money math is
 *      allowed), and
 *   2. statically scans every other module for float arithmetic on a
 *      money-named value that is NOT rounded and NOT routed through the money
 *      helpers.
 *
 * The static scan keeps an explicit allow-list of legacy NON-critical sites.
 * High-risk money modules (payments, refunds, pos, coupons, wallet, gift_card,
 * discount_engine) are never exempted as a whole: every line of them is
 * scanned, with only narrowly-scoped, justified per-line exceptions honoured.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { BACKEND_ROOT, SRC_DIR, walkFiles, rel } = require("./_scanner");

const MONEY_JS = path.join(SRC_DIR, "utils", "money.js");
const money = require(MONEY_JS);

/* -------------------------------------------------------------------------- */
/* 1. Unit tests for the money helper                                          */
/* -------------------------------------------------------------------------- */

test("money.toMinor / money.toMajor round-trip", () => {
  assert.equal(money.toMinor(123.45), 12345);
  assert.equal(money.toMinor("123.45"), 12345);
  assert.equal(money.toMinor("Ã¢â€šÂ¹1,234.50"), 123450);
  assert.equal(money.toMajor(12345), 123.45);
  assert.equal(money.toMinor(0.1) + money.toMinor(0.2), money.toMinor(0.3));
});

test("money.toMinor honours zero-decimal currencies", () => {
  assert.equal(money.minorUnits("JPY"), 1);
  assert.equal(money.toMinor(500, "JPY"), 500);
  assert.equal(money.toMinor(500, "INR"), 50000);
});

test("money.percentOf rounds to whole minor units", () => {
  assert.equal(money.percentOf(1000, 10), 100);
  assert.equal(money.percentOf(333, 10), 33);
  assert.equal(money.percentOf(333, 12.5), 42);
  assert.equal(money.percentOf(0, 50), 0);
});

test("money.discountAmount never exceeds the amount and never goes negative", () => {
  assert.equal(money.discountAmount(1000, 10), 100);
  assert.equal(money.discountAmount(1000, 150), 1000);
  assert.equal(money.discountAmount(-100, 10), 0);
  assert.equal(money.discountAmount(1000, -10), 0);
});

test("money.allocate never creates or destroys a minor unit", () => {
  const cases = [
    [100, [1, 1, 1]],
    [101, [1, 1, 1]],
    [10, [1, 2, 3, 4]],
    [999, [7, 11, 13]],
    [1000, [0, 0, 1]],
  ];
  for (const [total, weights] of cases) {
    const parts = money.allocate(total, weights);
    const sum = parts.reduce((a, b) => a + b, 0);
    assert.equal(sum, total, `allocate(${total}, ${weights}) lost money`);
    assert.ok(
      parts.every((p) => Number.isInteger(p)),
      `allocate(${total}, ${weights}) produced a fraction`
    );
  }
});

/* -------------------------------------------------------------------------- */
/* 2. Static scan                                                              */
/* -------------------------------------------------------------------------- */

/** Variable names that hold a monetary amount. */
const MONEY_NAMES = [
  "price",
  "sub_?total",
  "subtotal",
  "total",
  "grand_?total",
  "net_?price",
  "gross_?sales",
  "amount",
  "tax_?total",
  "tax_?amount",
  "tip_?total",
  "tip_?amount",
  "discount_?total",
  "discount_?amount",
  "balance",
  "revenue",
  "payable",
  "paid_?amount",
  "refunded_?amount",
  "rate_?minor",
  "amount_?minor",
];

/** `money * x` / `money / x` Ã¢â‚¬â€ the money value is the left operand. */
const MONEY_LEFT = new RegExp(`\\b(${MONEY_NAMES.join("|")})\\b\\s*\\)?\\s*[*/]\\s*[^=]`, "i");

/** `x * money` / `x / money` Ã¢â‚¬â€ the money value is the right operand. */
const MONEY_RIGHT = new RegExp(`[*/]\\s*\\b(${MONEY_NAMES.join("|")})\\b`, "i");

/**
 * Modules whose float money arithmetic is a known, documented limitation.
 * Every entry is reviewed with the same care as the module itself.
 */
const ALLOWED_FLOAT_MONEY_MODULES = new Set([
  "src/controllers/orders.controller.js", // legacy kitchen payment summary
  "src/services/orders.service.js",
  "src/services/split.service.js",
  "src/services/tip.service.js",
  "src/services/reports.service.js",
  "src/services/reports/community.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/sales.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/items.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/customers.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/operations.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/inventory.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/gst.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/hr.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/accounting.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/reports/forecast.js", // ARC-03 split; verbatim from reports.service.js (known limitation)
  "src/services/margin_cockpit.service.js", // FEA-04 avg-price derivation (a ratio, not an amount)
  "src/services/franchise.service.js", // FEA-08 food-cost share + margin % (rounded percentages, not amounts)
  "src/services/kot.service.js",
  "src/services/gst.service.js",
  "src/services/gst/pure.js", // verbatim move from gst.service.js (god-file split)
  "src/services/plans.service.js",
  "src/services/pricing.service.js",
  "src/services/recipe_cost.service.js",
  "src/services/purchase.service.js",
  "src/services/valuation.service.js",
  "src/services/labour_report.service.js",
  "src/services/loyalty.service.js",
  "src/services/payroll.service.js",
  "src/services/print_job.service.js",
  "src/services/void.service.js", // rounds a DECIMAL total to 2 dp
  "src/services/inventory.service.js",
  "src/services/dashboard.service.js", // revenue / target ratio (a percentage, not an amount)
  "src/services/dashboard/pure.js", // revenue / target ratio (a percentage, not an amount)
  "src/services/ops.service.js", // failed / total ratio (a percentage, not an amount)
  "src/controllers/qrmenu.controller.js",
  "src/controllers/guest.controller.js",
]);

/**
 * High-risk money modules. They are never exempted as a whole; a regression
 * test below fails if one ever reappears in ALLOWED_FLOAT_MONEY_MODULES.
 * Every line of these modules is scanned, with only the narrow exceptions
 * defined immediately below.
 */
function isHighRiskMoneyModule(key) {
  return /(?:^|[/._-])(?:apply|to)?(?:payment|refund|pos|coupon|wallet|gift[_-]?card|discount|stripe)s?(?=$|[/._-]|[A-Z])/i.test(key);
}

/**
 * Narrow, per-line exceptions inside high-risk modules. The key is the exact
 * (trimmed) source line, so an exception can never hide a different expression
 * and becomes stale the moment that line changes. Every entry must be justified.
 */
const NARROW_FLOAT_MONEY_EXCEPTIONS = {
  "src/services/refund.service.js": new Map([
    [
      "[paymentId, tenantId, amount / 100, reason, username, client_request_id]",
      "legacy minor-to-major conversion at the refund persistence boundary",
    ],
    [
      "(amount / amount paid) of each line, so successive partial refunds",
      "text inside a block comment, not executable code (false positive)",
    ],
    [
      "const fraction = paid > 0 ? Math.min(amount / paid, 1) : 1;",
      "pro-rata fraction is a ratio (0..1), not a money amount",
    ],
    [
      "-(amount / 100),",
      "legacy minor-to-major conversion for credit-note DECIMAL columns (two sites)",
    ],
  ]),
  "src/services/reports/payments.js": new Map([
    [
      'share: total ? `${((money(row.total) / total) * 100).toFixed(2)}%` : "0.00%",',
      "percentage share of a total, rounded with toFixed; not a money amount",
    ],
    [
      '{ label: "Discount % of Revenue", value: revenue > 0 ? Number(((discountTotal / revenue) * 100).toFixed(2)) : 0, type: "number" },',
      "percentage of revenue, rounded with toFixed; not a money amount",
    ],
  ]),
  "src/utils/applyDiscount.js": new Map([
    [
      "const finalAmount = amount - (amount * safeDiscount) / 100;",
      "legacy percentage-discount float math; return value is rounded with Math.round (known limitation)",
    ],
  ]),
  "src/services/discount/pure.js": new Map([
    [
      "const base = Math.round((amount * 100) / (100 + rate));",
      "inclusive-tax base derivation; the x100 is the percentage scale, result is rounded to whole minor units",
    ],
  ]),
  "src/utils/toStripeAmount.js": new Map([
    [
      "return Math.round(amount * 100);",
      "dedicated major-to-minor conversion helper at the Stripe boundary, rounded to whole minor units",
    ],
  ]),
};

/** Is this exact line exempt, by legacy module or by a narrow, justified exception? */
function isMoneyLineExempt(key, text) {
  if (ALLOWED_FLOAT_MONEY_MODULES.has(key)) return true;
  const narrow = NARROW_FLOAT_MONEY_EXCEPTIONS[key];
  return Boolean(narrow && narrow.has(text));
}

/**
 * Yield every source line that is real JavaScript (not inside a template
 * literal) together with its 1-based line number.
 *
 * @param {string} source
 * @returns {Array<{line:number, text:string}>}
 */
function codeLines(source) {
  const out = [];
  const lines = source.split(/\r?\n/);
  let inTemplate = false;

  lines.forEach((raw, index) => {
    const text = raw.trim();
    // Count unescaped backticks to know whether we are inside a template.
    const ticks = (raw.match(/(?<!\\)`/g) || []).length;
    if (!inTemplate) {
      out.push({ line: index + 1, text });
    }
    if (ticks % 2 === 1) inTemplate = !inTemplate;
  });

  return out;
}

/**
 * Is this line exempt because it rounds or uses the money helpers?
 * @param {string} text
 * @returns {boolean}
 */
function isRoundedOrHelper(text) {
  return (
    /Math\.(round|floor|ceil)\s*\(/.test(text) ||
    /\bmoney\./.test(text) ||
    /\btoMinor\s*\(/.test(text) ||
    /\btoMajor\s*\(/.test(text) ||
    /\bpercentOf\s*\(/.test(text) ||
    /\bdiscountAmount\s*\(/.test(text) ||
    /\ballocate\s*\(/.test(text)
  );
}

/** Lines that are clearly not money arithmetic. */
function isNoise(text) {
  if (!text) return true;
  if (text.startsWith("//") || text.startsWith("*") || text.startsWith("/*")) return true;
  if (/^\s*\*\//.test(text)) return true;
  // A bare string literal (a route path, a message) is never arithmetic.
  if (/^["'`].*["'`],?$/.test(text)) return true;
  return false;
}

test("money arithmetic outside src/utils/money.js is reviewed", () => {
  const violations = [];

  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    if (key === "src/utils/money.js") continue;

    const source = fs.readFileSync(file, "utf8");
    for (const { line, text } of codeLines(source)) {
      if (isNoise(text)) continue;
      if (isRoundedOrHelper(text)) continue;
      if (!MONEY_LEFT.test(text) && !MONEY_RIGHT.test(text)) continue;
      if (isMoneyLineExempt(key, text)) continue;
      violations.push(`${key}:${line} Ã¢â‚¬â€ ${text}`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Float arithmetic on a money value outside src/utils/money.js:\n${violations.join("\n")}\n\n` +
      "Use integer minor units (src/utils/money.js), or add a NON-critical module " +
      "to ALLOWED_FLOAT_MONEY_MODULES with a comment. High-risk money modules " +
      "require a narrow, justified entry in NARROW_FLOAT_MONEY_EXCEPTIONS."
  );
});

test("the money allow-list has no stale entries", () => {
  const known = new Set(walkFiles(SRC_DIR).map(rel));
  const stale = [...ALLOWED_FLOAT_MONEY_MODULES].filter((f) => !known.has(f));
  assert.deepEqual(stale, [], `Stale entries in ALLOWED_FLOAT_MONEY_MODULES:\n${stale.join("\n")}`);
});

test("src/utils/money.js is the only sanctioned minor/major converter", () => {
  // `amount * 100` / `amount / 100` is an ad-hoc conversion. The contract
  // requires `money.toMinor` / `money.toMajor` at the persistence boundary.
  const offenders = [];
  for (const file of walkFiles(SRC_DIR)) {
    const key = rel(file);
    if (key === "src/utils/money.js") continue;
    const source = fs.readFileSync(file, "utf8");
    for (const { line, text } of codeLines(source)) {
      if (isNoise(text)) continue;
      if (!/[*/]\s*100\b/.test(text)) continue;
      if (!MONEY_LEFT.test(text) && !MONEY_RIGHT.test(text)) continue;
      if (isMoneyLineExempt(key, text)) continue;
      offenders.push(`${key}:${line} Ã¢â‚¬â€ ${text}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Ad-hoc minor/major conversion outside src/utils/money.js:\n${offenders.join("\n")}`
  );
});

test("high-risk money modules are never module-level allow-listed", () => {
  // A blanket exemption would make the scan inert for exactly the code that
  // moves real money. Those modules must be checked line by line instead.
  const blanket = [...ALLOWED_FLOAT_MONEY_MODULES].filter(isHighRiskMoneyModule);
  assert.deepEqual(
    blanket,
    [],
    `High-risk money modules must not be in ALLOWED_FLOAT_MONEY_MODULES:\n${blanket.join("\n")}`
  );
});

test("narrow money exceptions are justified, scoped and current", () => {
  const known = new Set(walkFiles(SRC_DIR).map(rel));
  const problems = [];

  for (const [file, lines] of Object.entries(NARROW_FLOAT_MONEY_EXCEPTIONS)) {
    if (!known.has(file)) {
      problems.push(`${file}: unknown source file`);
      continue;
    }
    if (!isHighRiskMoneyModule(file)) {
      problems.push(`${file}: not a high-risk module (use the module allow-list instead)`);
    }

    const code = new Set(codeLines(fs.readFileSync(path.join(BACKEND_ROOT, file), "utf8")).map((l) => l.text));
    for (const [text, reason] of lines) {
      if (!reason || !reason.trim()) problems.push(`${file}: "${text}" has no justification`);
      if (!code.has(text)) problems.push(`${file}: "${text}" is no longer in the source (stale exception)`);
    }
  }

  assert.deepEqual(problems, [], `Invalid narrow money exceptions:\n${problems.join("\n")}`);
});
