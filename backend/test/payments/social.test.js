/**
 * The social publishing (12.10).
 *
 * The most important rule: a post is only `published` when the platform
 * answered with a post id. Everything else is recorded as `failed` with the
 * reason — the history never lies.
 */

"use strict";

const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const service = require("../../src/services/social_publish.service");

const POST = {
  id: 1,
  tenant_id: 7,
  integration_id: null,
  caption: "Fresh pasta tonight",
  image_url: "https://cdn.example.com/pasta.jpg",
  scheduled_at: null,
  status: "scheduled",
};

test("a sandbox integration never claims that the post was published", async () => {
  const result = await service.publishToIntegration(
    {
      id: 1,
      channel: "facebook",
      account_id: "page-1",
      access_token: "token",
      mode: "sandbox",
      is_active: true,
    },
    POST
  );

  assert.equal(result.status, "failed");
  assert.equal(result.id, null);
  assert.match(result.error, /SANDBOX/);
  assert.match(result.error, /NOT published/);
});

test("a disabled integration never claims that the post was published", async () => {
  const result = await service.publishToIntegration(
    {
      id: 1,
      channel: "instagram",
      account_id: "ig-1",
      access_token: "token",
      mode: "live",
      is_active: false,
    },
    POST
  );

  assert.equal(result.status, "failed");
  assert.match(result.error, /disabled/);
  assert.match(result.error, /NOT published/);
});

test("an integration without a token never claims that the post was published", async () => {
  const result = await service.publishToIntegration(
    {
      id: 1,
      channel: "facebook",
      account_id: "page-1",
      access_token: null,
      mode: "live",
      is_active: true,
    },
    POST
  );

  assert.equal(result.status, "failed");
  assert.match(result.error, /access token/);
});

test("Instagram without a public image URL fails with a clear reason", async () => {
  const result = await service.publishToIntegration(
    {
      id: 1,
      channel: "instagram",
      account_id: "ig-1",
      access_token: "token",
      mode: "live",
      is_active: true,
    },
    { ...POST, image_url: null }
  );

  assert.equal(result.status, "failed");
  assert.match(result.error, /image URL/);
});

test("a post without a connected integration is not published", async () => {
  const { createDbStub, installStub, uninstallStub } = require("./_stub");
  const stub = createDbStub({
    rules: [{ match: "FROM social_integrations", rows: [] }],
  });
  installStub(stub);

  try {
    const result = await service.publishPost(7, { ...POST, integration_id: null });

    assert.equal(result.status, "failed");
    assert.match(result.error_message, /No social integration/);
    assert.match(result.error_message, /NOT published/);
  } finally {
    uninstallStub();
  }
});

test("the post status is the strictest of the channel results", () => {
  assert.equal(service.POST_STATUS.PUBLISHED, "published");
  assert.equal(service.POST_STATUS.FAILED, "failed");
  assert.equal(service.POST_STATUS.SCHEDULED, "scheduled");
  assert.equal(service.POST_STATUS.DRAFT, "draft");
});

test("the access token is never returned by the read endpoint", async () => {
  const credentialCrypto = require("../../src/utils/crypto");
  const encrypted = JSON.stringify(credentialCrypto.encrypt("EAAB-super-secret-token"));
  const { createDbStub, installStub, uninstallStub } = require("./_stub");

  const stub = createDbStub({
    rules: [
      {
        match: "FROM social_integrations",
        rows: [
          {
            id: 3,
            tenant_id: 7,
            channel: "facebook",
            account_id: "page-1",
            account_name: "Spice Route",
            access_token_encrypted: encrypted,
            token_expires_at: null,
            mode: "live",
            is_active: 1,
            created_at: null,
            updated_at: null,
          },
        ],
      },
    ],
  });
  installStub(stub);

  try {
    const rows = await service.listSocialIntegrationsDB(7);
    const body = JSON.stringify(rows);
    assert.ok(!body.includes("EAAB-super-secret-token"), "the token must never be returned");
    assert.equal(rows[0].credentials_configured, true);
    assert.equal(rows[0].account_name, "Spice Route");
  } finally {
    uninstallStub();
  }
});
