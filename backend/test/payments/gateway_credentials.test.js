/**
 * The gateway credentials.
 *
 * The rules:
 *   1. the secret material is encrypted at rest (AES-256-GCM),
 *   2. no read endpoint ever returns the secret material,
 *   3. every query is scoped to the tenant.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const credentialCrypto = require("../../src/utils/crypto");
const service = require("../../src/services/gateway_credential.service");
const controller = require("../../src/controllers/gateway.controller");

const { createDbStub, installStub, uninstallStub, fakeRequest, fakeResponse } = require("./_stub");

const TENANT_ID = 42;
const SECRET_KEY = "sk_live_this-is-the-secret-value";
const WEBHOOK_SECRET = "whsec_this-is-the-webhook-secret";

/** The AAD binding a stripe credential blob to this tenant and gateway. */
function stripeCredentialAad() {
  return credentialCrypto.buildCredentialAad(TENANT_ID, "stripe");
}

/** The encrypted payload of a stored credential row. */
function encryptedCredentials(credentials) {
  return JSON.stringify(
    credentialCrypto.encryptCredential(JSON.stringify(credentials), stripeCredentialAad())
  );
}

test("the credentials are encrypted before they touch the database", async () => {
  const stub = createDbStub({
    rules: [{ match: "FROM gateway_credentials", rows: [] }],
  });
  installStub(stub);

  try {
    await service.saveGatewayCredentialsDB(
      TENANT_ID,
      "stripe",
      { secret_key: SECRET_KEY, publishable_key: "pk_test_x", webhook_secret: WEBHOOK_SECRET },
      "sandbox"
    );

    const insert = stub.callsMatching("INSERT INTO gateway_credentials");
    assert.equal(insert.length, 1, "the credentials must be written once");

    const stored = insert[0].params[2];
    assert.equal(typeof stored, "string");
    assert.ok(!stored.includes(SECRET_KEY), "the secret must not be stored in clear text");
    assert.ok(!stored.includes(WEBHOOK_SECRET), "the webhook secret must not be stored in clear text");

    /* the AAD-bound envelope decrypts back to the credentials */
    const decrypted = JSON.parse(
      credentialCrypto.decrypt(JSON.parse(stored), stripeCredentialAad())
    );
    assert.equal(decrypted.secret_key, SECRET_KEY);
    assert.equal(decrypted.publishable_key, "pk_test_x");

    /* a wrong domain (different tenant or gateway) cannot authenticate it */
    assert.throws(
      () =>
        credentialCrypto.decrypt(
          JSON.parse(stored),
          credentialCrypto.buildCredentialAad(TENANT_ID + 1, "stripe")
        ),
      /Unsupported state|authenticate/i
    );
    assert.throws(
      () =>
        credentialCrypto.decrypt(
          JSON.parse(stored),
          credentialCrypto.buildCredentialAad(TENANT_ID, "razorpay")
        ),
      /Unsupported state|authenticate/i
    );
    assert.throws(
      () => credentialCrypto.decrypt(JSON.parse(stored)),
      /Unsupported state|authenticate/i
    );
  } finally {
    uninstallStub();
  }
});

test("the read endpoint never returns the secret material", async () => {
  const stub = createDbStub({
    rules: [
      {
        match: "FROM gateway_credentials",
        rows: [
          {
            id: 1,
            gateway: "stripe",
            mode: "sandbox",
            is_active: 1,
            last_verified_at: null,
            created_at: null,
            updated_at: null,
            credentials: encryptedCredentials({
              secret_key: SECRET_KEY,
              publishable_key: "pk_test_x",
              webhook_secret: WEBHOOK_SECRET,
            }),
          },
        ],
      },
    ],
  });
  installStub(stub);

  try {
    const rows = await service.listGatewayCredentialsDB(TENANT_ID);
    const body = JSON.stringify(rows);

    assert.ok(rows.length === 1);
    assert.ok(!body.includes(SECRET_KEY), "the response must not carry the secret key");
    assert.ok(!body.includes(WEBHOOK_SECRET), "the response must not carry the webhook secret");

    /* the field names are reported, the values are not */
    assert.equal(rows[0].fields.secret_key.configured, true);
    assert.equal(rows[0].fields.publishable_key.configured, true);
    assert.equal(rows[0].fields.webhook_secret.configured, true);
  } finally {
    uninstallStub();
  }
});

test("the controller response carries no secret material", async () => {
  const stub = createDbStub({
    rules: [
      {
        match: "FROM gateway_credentials",
        rows: [
          {
            id: 1,
            gateway: "stripe",
            mode: "sandbox",
            is_active: 1,
            last_verified_at: null,
            created_at: null,
            updated_at: null,
            credentials: encryptedCredentials({
              secret_key: SECRET_KEY,
              publishable_key: "pk_test_x",
              webhook_secret: WEBHOOK_SECRET,
            }),
          },
        ],
      },
    ],
  });
  installStub(stub);

  try {
    const req = fakeRequest({ tenantId: TENANT_ID });
    const { res, captured } = fakeResponse();
    await controller.listCredentials(req, res);

    assert.equal(captured.statusCode, 200);
    const body = JSON.stringify(captured.body);
    assert.ok(!body.includes(SECRET_KEY), "the response body must not carry the secret key");
    assert.ok(!body.includes(WEBHOOK_SECRET), "the response body must not carry the webhook secret");
    assert.ok(captured.body.success === true);
  } finally {
    uninstallStub();
  }
});

test("every credential query is scoped to the tenant", async () => {
  const stub = createDbStub({
    rules: [{ match: "FROM gateway_credentials", rows: [] }],
  });
  installStub(stub);

  try {
    await service.listGatewayCredentialsDB(TENANT_ID);
    await service.readGatewayCredentials(TENANT_ID, "stripe");

    const calls = stub.callsMatching("gateway_credentials");
    assert.ok(calls.length >= 2);
    for (const call of calls) {
      assert.match(call.sql, /tenant_id\s*=/, "the query must filter on tenant_id");
      assert.ok(
        call.params.includes(TENANT_ID),
        "the tenant id must be bound to the query"
      );
    }
  } finally {
    uninstallStub();
  }
});

test("the credential payload is validated against the gateway", () => {
  assert.throws(
    () => service.validateCredentialPayload("stripe", { secret_key: "sk" }),
    (error) => error.code === "INVALID_CREDENTIALS"
  );
  assert.throws(
    () => service.validateCredentialPayload("not-a-gateway", {}),
    (error) => error.code === "UNKNOWN_GATEWAY"
  );

  const normalised = service.validateCredentialPayload("stripe", {
    secret_key: " sk_test ",
    publishable_key: "pk_test",
  });
  assert.equal(normalised.secret_key, "sk_test");
  assert.equal(normalised.publishable_key, "pk_test");
});

test("the catalogue lists every gateway with the tenant status", async () => {
  const stub = createDbStub({
    rules: [{ match: "FROM gateway_credentials", rows: [] }],
  });
  installStub(stub);

  try {
    const gateways = await service.listGatewaysDB(TENANT_ID);
    const ids = gateways.map((g) => g.gateway);

    for (const expected of ["cash", "stripe", "razorpay", "paypal", "mpesa", "jazzcash", "telebirr", "sandbox"]) {
      assert.ok(ids.includes(expected), `${expected} must be in the catalogue`);
    }

    const cash = gateways.find((g) => g.gateway === "cash");
    assert.equal(cash.requires_credentials, false);
    assert.equal(cash.configured, false);
    assert.equal(cash.is_active, true, "cash is always available");
  } finally {
    uninstallStub();
  }
});
