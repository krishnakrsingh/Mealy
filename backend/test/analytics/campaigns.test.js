/**
 * Campaign audience rules — in particular the marketing consent check.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const campaigns = require("../../src/services/campaign.service");

test("only a customer with a marketing opt-in may be contacted", () => {
  assert.equal(campaigns.hasMarketingConsent({ marketing_opt_in: 1 }), true);
  assert.equal(campaigns.hasMarketingConsent({ marketing_opt_in: 0 }), false);
  assert.equal(campaigns.hasMarketingConsent({ marketing_opt_in: null }), false);
  assert.equal(campaigns.hasMarketingConsent({}), false);
  assert.equal(campaigns.hasMarketingConsent(null), false);
});

test("the campaign audiences are the supported ones", () => {
  assert.deepEqual([...campaigns.AUDIENCES].sort(), ["all", "manual", "segment", "table_list"]);
});

test("the campaign channels are the supported ones", () => {
  assert.deepEqual([...campaigns.CHANNELS].sort(), ["email", "push", "sms", "whatsapp"]);
});

test("the audience filter is parsed from the JSON column", () => {
  const parsed = campaigns.parseCampaign({ audience_filter: '{"phones":["999"]}' });
  assert.deepEqual(parsed.audience_filter, { phones: ["999"] });
});

test("a broken audience filter does not break the campaign", () => {
  const parsed = campaigns.parseCampaign({ audience_filter: "not json" });
  assert.equal(parsed.audience_filter, null);
});

test("a campaign without an audience filter keeps it null", () => {
  const parsed = campaigns.parseCampaign({ audience_filter: null });
  assert.equal(parsed.audience_filter, null);
});
