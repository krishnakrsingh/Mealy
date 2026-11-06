/**
 * Natural-language report page.
 *
 * A question is matched to one of the existing report builders, the builder is
 * executed, and the standard report envelope (`summary[]`, `tables[]`,
 * `charts[]`) is returned so the existing report renderer can display it.
 *
 * The model only writes the narrative. Every figure in that narrative is
 * checked against the envelope, exactly like in the assistant — an untraceable
 * number is never shown.
 */

const { AppError } = require("../utils/errors");
const provider = require("./ai_provider.service");
const reports = require("./reports.service");
const { validateAnswerFigures } = require("./ai_assistant.service");

/* -------------------------------------------------------------------------- */
/* Report matching                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The keyword catalogue used to match a question to a report.
 *
 * The first keyword of a group wins the tie, so the order matters.
 */
const REPORT_KEYWORDS = {
  "sales-summary": ["sales summary", "how much did we sell", "total sales", "overview of sales", "sales overview"],
  "gross-sales": ["gross sales", "before discount"],
  "net-sales": ["net sales", "after discount"],
  "sales-by-hour": ["by hour", "hourly sales", "busiest hour", "peak hour", "hour wise"],
  "sales-by-day": ["by day", "daily sales", "day wise"],
  "sales-by-month": ["by month", "monthly sales", "month wise"],
  "sales-by-order-type": ["delivery type", "order type", "dine in", "takeaway", "delivery vs"],
  "sales-by-table": ["by table", "table sales", "per table"],
  "invoice-detail": ["invoice detail", "invoice list", "bill detail"],
  "voids-cancellations": ["void", "cancellation", "cancelled"],
  "average-order-value": ["average order value", "average ticket", "aov", "average bill"],
  "payment-summary": ["payment summary", "payments by method", "payment mix", "how people paid"],
  "cash-report": ["cash report", "cash collection", "cash sales"],
  "card-report": ["card report", "card collection", "card sales"],
  "unpaid-orders": ["unpaid order", "pending payment", "not paid"],
  "payment-type-mix": ["payment type mix", "payment mix"],
  "top-selling-items": ["top selling", "best selling", "best seller", "most popular item", "highest selling"],
  "low-selling-items": ["low selling", "worst selling", "slow moving", "least popular"],
  "item-sales": ["item sales", "dish sales", "product sales"],
  "category-sales": ["category sales", "by category"],
  "variant-sales": ["variant sales", "size sales"],
  "addon-sales": ["addon sales", "extra sales"],
  "menu-price-audit": ["price audit", "menu price", "price difference"],
  "customer-summary": ["customer summary", "customer performance", "how many customers", "how many guests", "guest count"],
  "new-customers": ["new customer", "first time customer"],
  "returning-customers": ["returning customer", "repeat customer"],
  "top-customers": ["top customer", "best customer", "vip customer", "who spent the most"],
  "customer-birthdays": ["birthday"],
  "member-customers": ["member customer", "membership"],
  "order-status": ["order status", "status of orders"],
  "kitchen-performance": ["kitchen performance", "prep time", "kitchen"],
  "token-report": ["token report", "token"],
  "qr-order-report": ["qr order"],
  "table-turnover": ["table turnover", "how often tables", "table usage"],
  "staff-created-orders": ["staff created", "which waiter", "who created"],
  "inventory-summary": ["inventory summary", "stock summary"],
  "low-stock": ["low stock", "running out", "running low", "shortage", "below minimum"],
  "stock-movements": ["stock movement", "stock history"],
  "wastage": ["wastage", "waste", "spoilage"],
  "recipe-usage": ["recipe usage", "ingredient consumption", "ingredient usage"],
  "stock-reorder": ["reorder", "restock", "what to order"],
  "tax-summary": ["tax summary", "tax collected", "gst collected", "total tax"],
  "tax-by-item": ["tax by item", "tax per item"],
  "service-charge": ["service charge"],
  "daily-close": ["daily close", "day close", "closing"],
  "invoice-register": ["invoice register", "invoice ledger"],
  "reservation-summary": ["reservation summary", "reservation performance"],
  "upcoming-reservations": ["upcoming reservation", "next reservation", "booking today"],
  "reservation-no-show": ["no show", "no-show"],
  "feedback-summary": ["feedback summary", "rating", "reviews", "customer rating"],
  "negative-feedback": ["negative feedback", "bad review", "complaint"],
  "recommendation-score": ["recommendation score", "would recommend"],
  "discount-audit": ["discount audit", "discount usage", "who gave discount"],
  "void-audit": ["void audit"],
  "refund-report": ["refund", "money returned"],
  "payment-method-summary": ["payment method summary", "tender mix", "split payment"],
  "tips-report": ["tips", "gratuity", "tip distribution"],
  "labour-cost": ["labour cost", "labor cost", "staff cost", "wages"],
  "overtime-report": ["overtime"],
  "attendance-summary": ["attendance", "present", "absent"],
  "menu-engineering": ["menu engineering", "star", "plowhorse", "popularity and profitability"],
  "food-cost": ["food cost", "recipe cost"],
  "wastage-analysis": ["wastage analysis"],
  "stock-valuation": ["stock valuation", "inventory value"],
  "reorder-suggestions": ["reorder suggestion", "what to order"],
  "table-turnover-extended": ["table turnover extended", "dwell time"],
  "waiter-performance": ["waiter performance", "server performance"],
  "peak-hours-staffing": ["peak hours", "staffing", "headcount"],
  "crm-retention": ["retention", "repeat rate", "lifetime value"],
  "gift-card-liability": ["gift card"],
  "daily-close-summary": ["day close summary", "z report"],
  "gst-summary": ["gst summary", "cgst", "sgst", "igst", "hsn"],
};

/**
 * Match a question to a report id.
 *
 * Pure: the same question always picks the same report.
 *
 * @param {string} question
 * @returns {{reportId:string, confidence:number, matched:?string}}
 */
function pickReport(question) {
  const text = String(question || "").toLowerCase().trim();
  if (!text) return { reportId: "sales-summary", confidence: 0, matched: null };

  let best = { reportId: "sales-summary", confidence: 0, matched: null };

  for (const [reportId, keywords] of Object.entries(REPORT_KEYWORDS)) {
    for (const keyword of keywords) {
      if (!text.includes(keyword)) continue;
      // Longer keywords are more specific, so they score higher.
      const confidence = keyword.length;
      if (confidence > best.confidence) {
        best = { reportId, confidence, matched: keyword };
      }
    }
  }

  return best;
}

/* -------------------------------------------------------------------------- */
/* The report                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Run a report builder.
 * @param {string} reportId
 * @param {object} options { type, from, to, tenantId }
 * @param {object} [deps] { runner } — injectable for the tests
 * @returns {Promise<object>} the report envelope
 */
async function runReportBuilder(reportId, options = {}, deps = {}) {
  const runner = deps.runner || reports.getReportByIdDB;
  const { type = "today", from = null, to = null, tenantId } = options;
  return runner(reportId, type, from, to, tenantId);
}

/**
 * The system prompt that turns a report envelope into a short narrative.
 * @param {object} envelope
 * @returns {string}
 */
function buildReportPrompt(envelope) {
  return [
    "You are the RestroPro business analyst for a restaurant POS.",
    "You are given the result of one report. Write a short, factual summary.",
    "",
    "RULES",
    "1. Only use numbers that appear in the report data below.",
    "2. Never invent, estimate or extrapolate a figure.",
    "3. If the report is empty, say that there is no data for this period.",
    "4. Answer in at most 4 sentences.",
    "",
    "REPORT DATA (JSON):",
    JSON.stringify(envelope),
  ].join("\n");
}

/**
 * Answer a business question with a report.
 *
 * @param {object} options
 * @param {number} options.tenantId
 * @param {string} options.username
 * @param {string} options.question
 * @param {string} [options.type] the period
 * @param {string} [options.from]
 * @param {string} [options.to]
 * @param {object} [deps] { runner, fetchImpl }
 * @returns {Promise<object>} the report envelope plus the narrative
 */
async function answerReportQuestion(options = {}) {
  const { tenantId, username, question, type = "today", from = null, to = null } = options;

  const text = String(question || "").trim();
  if (!text) throw AppError.badRequest("AI_EMPTY_QUESTION", "Please ask a question.");

  // Fails with a clear "not configured" error when no key is available.
  const profile = await provider.assertConfigured(tenantId, "reporting");
  await provider.assertTenantEnabled(tenantId);
  await provider.assertQuota(tenantId);

  const match = pickReport(text);
  const envelope = await runReportBuilder(
    match.reportId,
    { type, from, to, tenantId },
    { runner: options.runner }
  );

  const response = await provider.chat({
    tenantId,
    task: "analysis",
    username,
    messages: [
      { role: "system", content: buildReportPrompt(envelope) },
      { role: "user", content: text },
    ],
    fetchImpl: options.fetchImpl,
  });

  const validation = validateAnswerFigures(response.content || "", [{ tool: "report", data: envelope }], {
    allowedNumbers: [],
  });

  return {
    ...envelope,
    reportId: match.reportId,
    question: text,
    answer: validation.ok ? response.content || "" : validation.sanitizedAnswer,
    verified: validation.ok,
    violations: validation.violations,
    model: response.model || profile.model,
    profile: profile.name,
    totalTokens: response.usage.totalTokens,
    ai: {
      matchedKeyword: match.matched,
      confidence: match.confidence,
      citations: [{ tool: "report", reportId: match.reportId }],
    },
  };
}

module.exports = {
  REPORT_KEYWORDS,
  pickReport,
  buildReportPrompt,
  runReportBuilder,
  answerReportQuestion,
};
