/**
 * Marketing consent register (feature 11.12) — pure unit tests.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const consent = require("../../src/services/consent.service");

test("a consent request is normalised", () => {
  const normalised = consent.normaliseConsent({
    channel: "marketing_whatsapp",
    granted: "1",
    source: "qr-menu",
    policy_version: "2026-01",
  });
  assert.deepEqual(normalised, {
    channel: "marketing_whatsapp",
    granted: true,
    source: "qr-menu",
    policy_version: "2026-01",
  });
});

test("an unknown consent channel is rejected", () => {
  assert.throws(() => consent.normaliseConsent({ channel: "telepathy" }), /channel must be one of/);
});

test("an unticked box is a withdrawal, not a grant", () => {
  assert.equal(consent.normaliseConsent({ channel: "marketing_sms", granted: 0 }).granted, false);
  assert.equal(consent.normaliseConsent({ channel: "marketing_sms" }).granted, false);
});

test("missing consent rows deny every channel", () => {
  const summary = consent.summariseConsents([]);
  for (const channel of consent.CHANNELS) {
    assert.equal(summary[channel].granted, false);
    assert.equal(consent.isMarketingAllowed(summary, channel), false);
  }
});

test("a granted row allows exactly that channel", () => {
  const summary = consent.summariseConsents([
    { channel: "marketing_email", granted: 1, granted_at: "2026-01-01T00:00:00Z" },
    { channel: "marketing_sms", granted: 0, revoked_at: "2026-02-01T00:00:00Z" },
  ]);
  assert.equal(consent.isMarketingAllowed(summary, "marketing_email"), true);
  assert.equal(consent.isMarketingAllowed(summary, "marketing_sms"), false);
  assert.equal(consent.isMarketingAllowed(summary, "marketing_whatsapp"), false);
});

test("the aggregate opt-in mirrors the marketing channels", () => {
  const onlyEmail = consent.summariseConsents([{ channel: "marketing_email", granted: 1 }]);
  assert.equal(consent.aggregateOptIn(onlyEmail), 1);

  const onlyAnalytics = consent.summariseConsents([{ channel: "analytics", granted: 1 }]);
  assert.equal(consent.aggregateOptIn(onlyAnalytics), 0);
});

test("each campaign channel maps to the consent it needs", () => {
  assert.equal(consent.consentForCampaignChannel("email"), "marketing_email");
  assert.equal(consent.consentForCampaignChannel("sms"), "marketing_sms");
  assert.equal(consent.consentForCampaignChannel("whatsapp"), "marketing_whatsapp");
  assert.equal(consent.consentForCampaignChannel("carrier-pigeon"), null);
});
