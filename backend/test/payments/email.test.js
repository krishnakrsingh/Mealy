/**
 * The e-mail services (12.9): the templates, the SMTP settings and the
 * truthful delivery log.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const credentialCrypto = require("../../src/utils/crypto");
const templateService = require("../../src/services/email_template.service");
const settingsService = require("../../src/services/tenant_email_settings.service");
const emailService = require("../../src/services/email_service.service");

const { createDbStub, installStub, uninstallStub } = require("./_stub");

const TENANT_ID = 3;
const SMTP_PASSWORD = "super-secret-smtp-password";

// Domain-separation label for tenant SMTP-password ciphertexts. Mirrors
// src/services/tenant_email_settings.service.js (SEC-07); the ciphertext is
// bound to this subsystem so it cannot be replayed in another credentials domain.
const SMTP_PASSWORD_AAD = JSON.stringify(["credential:v1", "tenant-email-settings", "smtp-password"]);

test("the placeholders of a template are substituted", () => {
  const rendered = templateService.renderTemplate("Hi {{name}}, order {{order_no}} is ready.", {
    name: "Asha",
    order_no: 42,
  });
  assert.equal(rendered, "Hi Asha, order 42 is ready.");
});

test("an unknown placeholder is left untouched", () => {
  assert.equal(templateService.renderTemplate("Hi {{name}} {{missing}}", { name: "Asha" }), "Hi Asha {{missing}}");
  assert.equal(templateService.renderTemplate("Hi {{ name }}", { name: "Asha" }), "Hi Asha");
  assert.equal(templateService.renderTemplate(null, {}), "");
});

test("the placeholders of a template are listed", () => {
  const list = templateService.extractPlaceholders("{{a}} {{b}} {{a}}");
  assert.deepEqual(list, ["a", "b"]);
});

test("the business details are merged into the variables but never overwrite them", () => {
  const merged = emailService.mergeVars(
    { business_name: "Spice Route", business_phone: null },
    { customer_name: "Asha", business_name: "Override" }
  );
  assert.equal(merged.business_name, "Override");
  assert.equal(merged.business_phone, null);
  assert.equal(merged.customer_name, "Asha");
});

test("the tenant SMTP settings are stored encrypted and returned without the password", async () => {
  const stub = createDbStub({
    rules: [{ match: "FROM tenant_email_settings", rows: [] }],
  });
  installStub(stub);

  try {
    await settingsService.saveTenantEmailSettingsDB(TENANT_ID, {
      host: "smtp.example.com",
      port: 587,
      username: "billing@example.com",
      password: SMTP_PASSWORD,
      from_name: "Spice Route",
    });

    const insert = stub.callsMatching("INSERT INTO tenant_email_settings")[0];
    const stored = insert.params[6];
    assert.ok(!String(stored).includes(SMTP_PASSWORD), "the password must not be stored in clear text");
    const decrypted = credentialCrypto.decrypt(JSON.parse(stored), SMTP_PASSWORD_AAD);
    assert.equal(decrypted, SMTP_PASSWORD);

    /* the envelope is AAD-bound: a wrong domain cannot authenticate it */
    assert.throws(
      () =>
        credentialCrypto.decrypt(
          JSON.parse(stored),
          JSON.stringify(["credential:v1", "wrong-subsystem", "smtp-password"])
        ),
      /Unsupported state|authenticate/i
    );
    assert.throws(
      () => credentialCrypto.decrypt(JSON.parse(stored)),
      /Unsupported state|authenticate/i
    );

    /* the read endpoint never returns the password */
    const withSecret = await settingsService.getTenantEmailSettingsWithSecretDB(TENANT_ID);
    assert.equal(withSecret, null);

    const stub2 = createDbStub({
      rules: [
        {
          match: "FROM tenant_email_settings",
          rows: [
            {
              id: 1,
              tenant_id: TENANT_ID,
              host: "smtp.example.com",
              port: 587,
              use_tls: 1,
              use_ssl: 0,
              username: "billing@example.com",
              password_encrypted: stored,
              from_name: "Spice Route",
              from_email: "billing@example.com",
              is_active: 1,
              last_verified_at: null,
              created_at: null,
              updated_at: null,
            },
          ],
        },
      ],
    });
    installStub(stub2);
    try {
      const masked = await settingsService.getTenantEmailSettingsDB(TENANT_ID);
      const body = JSON.stringify(masked);
      assert.ok(!body.includes(SMTP_PASSWORD), "the masked settings must not carry the password");
      assert.equal(masked.credentials_configured, true);
    } finally {
      uninstallStub();
    }
  } finally {
    uninstallStub();
  }
});

test("the from name is the tenant name, then the business name, then the platform", async () => {
  const stub = createDbStub({
    rules: [
      {
        match: "FROM tenant_email_settings",
        rows: [
          {
            id: 1,
            tenant_id: TENANT_ID,
            host: "smtp.example.com",
            port: 587,
            use_tls: 1,
            use_ssl: 0,
            username: "billing@example.com",
            password_encrypted: JSON.stringify(
              credentialCrypto.encrypt(SMTP_PASSWORD, SMTP_PASSWORD_AAD)
            ),
            from_name: "Spice Route",
            from_email: "billing@example.com",
            is_active: 1,
          },
        ],
      },
      { match: "FROM store_details", rows: [{ store_name: "Spice Route Kitchen" }] },
      { match: "FROM tenants", rows: [{ name: "Spice Route" }] },
    ],
  });
  installStub(stub);

  try {
    const from = await settingsService.resolveFromName(TENANT_ID);
    assert.equal(from.name, "Spice Route");
    assert.equal(from.source, "tenant");
  } finally {
    uninstallStub();
  }

  const businessStub = createDbStub({
    rules: [
      { match: "FROM tenant_email_settings", rows: [] },
      { match: "FROM store_details", rows: [{ store_name: "Spice Route Kitchen" }] },
      { match: "FROM tenants", rows: [{ name: "Spice Route" }] },
    ],
  });
  installStub(businessStub);
  try {
    const from = await settingsService.resolveFromName(TENANT_ID);
    assert.equal(from.name, "Spice Route Kitchen");
    assert.equal(from.source, "business");
  } finally {
    uninstallStub();
  }

  const platformStub = createDbStub({
    rules: [
      { match: "FROM tenant_email_settings", rows: [] },
      { match: "FROM store_details", rows: [] },
      { match: "FROM tenants", rows: [] },
    ],
  });
  installStub(platformStub);
  try {
    const from = await settingsService.resolveFromName(TENANT_ID);
    assert.equal(from.name, "RestroPro");
    assert.equal(from.source, "platform");
  } finally {
    uninstallStub();
  }
});

test("a message without an SMTP transport is suppressed, not sent", async () => {
  const stub = createDbStub({
    rules: [
      { match: "FROM tenant_email_settings", rows: [] },
      { match: "FROM store_details", rows: [] },
      { match: "FROM tenants", rows: [] },
      { match: "INSERT INTO notification_logs", rows: [] },
    ],
  });
  installStub(stub);

  try {
    const result = await emailService.sendEmail(TENANT_ID, {
      to: "guest@example.com",
      subject: "Hello",
      body: "World",
    });

    assert.equal(result.status, "suppressed", "nothing was sent — the status must say so");
    assert.equal(result.messageId, null);
    assert.ok(result.error);

    /* the delivery log records the truthful status */
    const log = stub.callsMatching("INSERT INTO notification_logs")[0];
    assert.ok(log.params.includes("suppressed"));
  } finally {
    uninstallStub();
  }
});

test("a message without a destination is suppressed", async () => {
  const stub = createDbStub({
    rules: [{ match: "INSERT INTO notification_logs", rows: [] }],
  });
  installStub(stub);

  try {
    const result = await emailService.sendEmail(TENANT_ID, { to: "" });
    assert.equal(result.status, "suppressed");
    assert.equal(result.error, "NO_DESTINATION");
  } finally {
    uninstallStub();
  }
});

test("the built-in catalogue is available for every event key", async () => {
  const stub = createDbStub({
    rules: [{ match: "FROM email_templates", rows: [] }],
  });
  installStub(stub);

  try {
    const template = await templateService.resolveEmailTemplateDB(TENANT_ID, "order.paid");
    assert.equal(template.source, "default");
    assert.match(template.subject, /\{\{order_no\}\}/);

    const catalogue = await templateService.listEmailCatalogueDB(TENANT_ID);
    assert.ok(catalogue.length >= templateService.DEFAULT_EVENT_KEYS.length);
  } finally {
    uninstallStub();
  }
});

test("a tenant template wins over the built-in one", async () => {
  const stub = createDbStub({
    rules: [
      {
        match: "FROM email_templates",
        rows: [
          {
            id: 4,
            tenant_id: TENANT_ID,
            template_key: "order.paid",
            name: "Our receipt",
            subject: "Thanks for your order",
            body: "Hi {{customer_name}}",
            is_active: 1,
          },
        ],
      },
    ],
  });
  installStub(stub);

  try {
    const template = await templateService.resolveEmailTemplateDB(TENANT_ID, "order.paid");
    assert.equal(template.source, "tenant");
    assert.equal(template.subject, "Thanks for your order");
  } finally {
    uninstallStub();
  }
});
