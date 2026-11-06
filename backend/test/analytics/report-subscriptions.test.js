/**
 * The scheduled report digests: due-date logic and rendering.
 * Pure logic only — no database, no SMTP.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const subscriptions = require("../../src/services/report_subscription.service");

const base = {
  id: 1,
  recipient_email: "owner@example.com",
  report_ids: "sales-summary,daily-close",
  frequency: "daily",
  send_time: "07:00:00",
  weekday: null,
  day_of_month: null,
  is_active: 1,
  last_sent_at: null,
};

test("a time is parsed into minutes since midnight", () => {
  assert.equal(subscriptions.parseTimeToMinutes("00:00:00"), 0);
  assert.equal(subscriptions.parseTimeToMinutes("07:30:00"), 450);
  assert.equal(subscriptions.parseTimeToMinutes("23:59:00"), 1439);
  assert.equal(subscriptions.parseTimeToMinutes(""), 0);
  assert.equal(subscriptions.parseTimeToMinutes(null), 0);
});

test("a daily subscription is due once the send time passed", () => {
  const now = new Date(2026, 9, 22, 8, 0, 0);
  assert.equal(subscriptions.isSubscriptionDue(base, now), true);
});

test("a daily subscription is not due before the send time", () => {
  const now = new Date(2026, 9, 22, 6, 0, 0);
  assert.equal(subscriptions.isSubscriptionDue(base, now), false);
});

test("a daily subscription that already ran today is not due again", () => {
  const subscription = { ...base, last_sent_at: new Date(2026, 9, 22, 7, 30, 0) };
  const now = new Date(2026, 9, 22, 8, 0, 0);
  assert.equal(subscriptions.isSubscriptionDue(subscription, now), false);
});

test("a daily subscription is due again the next day", () => {
  const subscription = { ...base, last_sent_at: new Date(2026, 9, 21, 7, 30, 0) };
  const now = new Date(2026, 9, 22, 8, 0, 0);
  assert.equal(subscriptions.isSubscriptionDue(subscription, now), true);
});

test("an inactive subscription is never due", () => {
  const subscription = { ...base, is_active: 0 };
  assert.equal(subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 22, 8, 0, 0)), false);
});

test("a weekly subscription is only due on its weekday", () => {
  const subscription = { ...base, frequency: "weekly", weekday: 3 }; // Wednesday
  assert.equal(
    subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 21, 8, 0, 0)),
    true
  );
  assert.equal(
    subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 22, 8, 0, 0)),
    false
  );
});

test("a weekly subscription that already ran this week is not due again", () => {
  const subscription = {
    ...base,
    frequency: "weekly",
    weekday: 3,
    last_sent_at: new Date(2026, 9, 16, 7, 30, 0),
  };
  assert.equal(
    subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 21, 8, 0, 0)),
    false
  );
});

test("a monthly subscription is only due on its day of the month", () => {
  const subscription = { ...base, frequency: "monthly", day_of_month: 1 };
  assert.equal(
    subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 1, 8, 0, 0)),
    true
  );
  assert.equal(
    subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 2, 8, 0, 0)),
    false
  );
});

test("a monthly subscription that already ran this month is not due again", () => {
  const subscription = {
    ...base,
    frequency: "monthly",
    day_of_month: 1,
    last_sent_at: new Date(2026, 9, 1, 7, 30, 0),
  };
  assert.equal(
    subscriptions.isSubscriptionDue(subscription, new Date(2026, 9, 1, 8, 0, 0)),
    false
  );
});

test("the report ids of a subscription are read from the comma separated list", () => {
  assert.deepEqual(subscriptions.resolveReportIds({ report_ids: "a, b ,c" }), ["a", "b", "c"]);
  assert.deepEqual(subscriptions.resolveReportIds({ report_ids: "" }), []);
  assert.deepEqual(subscriptions.resolveReportIds({ report_ids: null }), []);
  assert.deepEqual(subscriptions.resolveReportIds({ report_ids: ["x", "y"] }), ["x", "y"]);
});

test("each frequency maps to a report date range", () => {
  assert.equal(subscriptions.REPORT_TYPE_BY_FREQUENCY.daily, "yesterday");
  assert.equal(subscriptions.REPORT_TYPE_BY_FREQUENCY.weekly, "last_7days");
  assert.equal(subscriptions.REPORT_TYPE_BY_FREQUENCY.monthly, "last_month");
});

test("a report renders to HTML with the summary and the tables", () => {
  const html = subscriptions.renderReportHtml({
    reportId: "sales-summary",
    title: "Sales Summary",
    currency: "INR",
    store: { name: "RestroPro Demo" },
    dateRange: { type: "today" },
    summary: [{ label: "Orders", value: 12 }],
    tables: [
      {
        title: "Top Items",
        columns: [{ key: "item", label: "Item" }],
        rows: [{ item: "Paneer Tikka" }],
      },
    ],
  });

  assert.ok(html.includes("Sales Summary"));
  assert.ok(html.includes("RestroPro Demo"));
  assert.ok(html.includes("Orders"));
  assert.ok(html.includes("Paneer Tikka"));
});

test("the HTML rendering escapes the values", () => {
  const html = subscriptions.renderReportHtml({
    title: "<script>alert(1)</script>",
    summary: [{ label: "x", value: "<b>" }],
    tables: [],
  });

  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});

test("a report renders to plain text", () => {
  const text = subscriptions.renderReportText({
    title: "Sales Summary",
    store: { name: "Demo" },
    dateRange: { type: "today" },
    summary: [{ label: "Orders", value: 12 }],
    tables: [
      {
        title: "Top Items",
        columns: [{ key: "item", label: "Item" }],
        rows: [{ item: "Paneer Tikka" }],
      },
    ],
  });

  assert.ok(text.includes("Sales Summary"));
  assert.ok(text.includes("Orders: 12"));
  assert.ok(text.includes("Paneer Tikka"));
});
