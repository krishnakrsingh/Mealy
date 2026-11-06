/**
 * WhatsApp notifications (12.4) — receipts, reminders and bill links travel
 * over the notification channels.
 *
 * The WhatsApp provider is a sandbox by default (it records, never delivers)
 * and upgrades to the Twilio Business API only with live credentials. Both
 * paths are tested here; the HTTP call is stubbed with a fake fetch.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const channels = require("../../src/services/notification_channel.service");

/* -------------------------------------------------------------------------- */
/* Provider registry                                                          */
/* -------------------------------------------------------------------------- */

test("every documented channel has a provider", () => {
  assert.deepEqual([...channels.CHANNELS].sort(), ["email", "in_app", "push", "sms", "whatsapp"]);
  for (const channel of channels.CHANNELS) {
    assert.ok(channels.getProvider(channel), `${channel} has a provider`);
  }
  assert.equal(channels.getProvider("carrier_pigeon"), null);
});

test("the whatsapp provider is honest about being a sandbox by default", () => {
  const provider = channels.getProvider("whatsapp");
  assert.equal(provider.isSandbox, true);
  assert.equal(provider.id, "sandbox_whatsapp");
});

/* -------------------------------------------------------------------------- */
/* Dispatch guard rails                                                       */
/* -------------------------------------------------------------------------- */

test("an unknown channel fails with a clear error and never throws", async () => {
  const result = await channels.dispatch({ tenantId: 1, channel: "smoke_signals", to: "+91123" });
  assert.equal(result.status, "failed");
  assert.equal(result.error, "UNSUPPORTED_CHANNEL:smoke_signals");
});

test("a message without a destination is suppressed, not failed", async () => {
  const result = await channels.dispatch({ tenantId: 1, channel: "whatsapp", to: null });
  assert.equal(result.status, "suppressed");
  assert.equal(result.error, "NO_DESTINATION");
});

/* -------------------------------------------------------------------------- */
/* WhatsApp: sandbox vs live                                                  */
/* -------------------------------------------------------------------------- */

function stubCredentials(row) {
  pool.setPool({
    query: async (sql) => {
      if (sql.includes("FROM gateway_credentials")) return row ? [row] : [];
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });
}

test("without live credentials the whatsapp message is queued, never 'sent'", async () => {
  stubCredentials(null);
  try {
    const result = await channels.dispatch({
      tenantId: 1,
      channel: "whatsapp",
      to: "+919876543210",
      body: "Your receipt: https://app.test/bill/17",
    });

    assert.equal(result.status, "queued");
    assert.equal(result.provider, "sandbox_whatsapp");
    assert.equal(result.meta.sandbox, true);
    assert.match(result.meta.note, /NOT delivered/i);
    assert.equal(result.meta.destination, "+919876543210");
  } finally {
    pool.setPool(null);
  }
});

test("with live twilio credentials the message goes through the Business API", async () => {
  stubCredentials({
    credentials: JSON.stringify({ account_sid: "AC123", auth_token: "tok", from: "+15550001" }),
    mode: "live",
    is_active: 1,
  });

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return {
      ok: true,
      status: 201,
      json: async () => ({ sid: "SMabc123" }),
    };
  };

  try {
    const result = await channels.dispatch({
      tenantId: 1,
      channel: "whatsapp",
      to: "+919876543210",
      body: "Reminder: your table is ready",
    });

    assert.equal(result.status, "sent");
    assert.equal(result.provider, "twilio_whatsapp");
    assert.equal(result.providerMessageId, "SMabc123");

    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes("/Accounts/AC123/Messages.json"));
    const body = calls[0].options.body;
    assert.ok(body.includes("whatsapp%3A%2B15550001"), "sent from the configured number");
    assert.ok(body.includes("whatsapp%3A%2B919876543210"), "sent to the guest");
    assert.ok(body.includes("Reminder"));
  } finally {
    globalThis.fetch = originalFetch;
    pool.setPool(null);
  }
});

test("a twilio rejection is reported as a failed delivery", async () => {
  stubCredentials({
    credentials: JSON.stringify({ account_sid: "AC123", auth_token: "tok", from: "+15550001" }),
    mode: "live",
    is_active: 1,
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({}) });

  try {
    const result = await channels.dispatch({
      tenantId: 1,
      channel: "whatsapp",
      to: "+919876543210",
      body: "Bill link",
    });
    assert.equal(result.status, "failed");
    assert.match(result.error, /HTTP 400/);
  } finally {
    globalThis.fetch = originalFetch;
    pool.setPool(null);
  }
});

test("a network error is reported as failed, never thrown", async () => {
  stubCredentials({
    credentials: JSON.stringify({ account_sid: "AC123", auth_token: "tok", from: "+15550001" }),
    mode: "live",
    is_active: 1,
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("ECONNREFUSED");
  };

  try {
    const result = await channels.dispatch({
      tenantId: 1,
      channel: "whatsapp",
      to: "+919876543210",
      body: "Bill link",
    });
    assert.equal(result.status, "failed");
    assert.match(result.error, /ECONNREFUSED/);
  } finally {
    globalThis.fetch = originalFetch;
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Available channels                                                         */
/* -------------------------------------------------------------------------- */

test("the channel report flags the whatsapp sandbox honestly", async () => {
  stubCredentials(null);
  try {
    const available = await channels.getAvailableChannels(1);
    const whatsapp = available.find((c) => c.channel === "whatsapp");

    assert.equal(whatsapp.available, true, "the sandbox channel still accepts messages");
    assert.equal(whatsapp.isSandbox, true);
    assert.match(whatsapp.note, /never delivered/i);

    const sms = available.find((c) => c.channel === "sms");
    assert.equal(sms.isSandbox, true);

    const inApp = available.find((c) => c.channel === "in_app");
    assert.equal(inApp.available, true);
    assert.equal(inApp.isSandbox, false);
  } finally {
    pool.setPool(null);
  }
});
