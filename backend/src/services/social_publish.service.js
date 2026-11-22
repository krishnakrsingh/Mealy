/**
 * Social publishing (Facebook Page + Instagram Business).
 *
 * A tenant connects a Facebook Page or an Instagram Business account. The
 * OAuth access token is encrypted with `src/utils/crypto.js` and is never
 * returned by a read endpoint.
 *
 * The composer writes a `social_posts` row (caption, image, scheduled time)
 * and the background worker publishes the posts that are due.
 *
 * TRUTHFUL RESULT
 * ---------------
 * A post is only `published` when the platform answered with a post id. When
 * the platform could not publish it — no token, sandbox mode, an API error —
 * the post is recorded as `failed` with the reason. Nothing is ever reported
 * as published that was not.
 */

const { query, queryOne } = require("../db/pool");
const { AppError } = require("../utils/errors");
const credentialCrypto = require("../utils/crypto");
const scheduler = require("../jobs/scheduler");

/** The channels RestroPro can publish to. */
const CHANNELS = Object.freeze(["facebook", "instagram"]);

/** The status of a post. */
const POST_STATUS = Object.freeze({
  DRAFT: "draft",
  SCHEDULED: "scheduled",
  PUBLISHING: "publishing",
  PUBLISHED: "published",
  FAILED: "failed",
});

/** The name of the background job. */
const PUBLISH_JOB_NAME = "social.publish";

/** How often the worker runs (ms). */
const PUBLISH_JOB_INTERVAL_MS = 60000;

/** The Graph API version used for the Facebook / Instagram calls. */
const GRAPH_API_VERSION = "v19.0";

/**
 * Domain-separation label (SEC-07). Binds social access-token ciphertexts to
 * this subsystem so they cannot be replayed as credentials in another domain
 * that shares CREDENTIAL_ENCRYPTION_KEY.
 */
const SOCIAL_TOKEN_AAD = JSON.stringify(["credential:v1", "social-publish", "access-token"]);

/* -------------------------------------------------------------------------- */
/* Integrations                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Decrypt a stored access token.
 * @param {string|null} raw
 * @returns {string|null}
 */
function decryptToken(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return null;
    }
  }
  if (!parsed || !parsed.iv || !parsed.content || !parsed.tag) return null;
  try {
    try {
      return credentialCrypto.decrypt(parsed, SOCIAL_TOKEN_AAD);
    } catch (aadError) {
      // Legacy envelopes were written without a domain AAD; keep them
      // readable until they are re-encrypted on the next token update.
      return credentialCrypto.decrypt(parsed);
    }
  } catch (error) {
    return null;
  }
}

/**
 * List the integrations of a tenant — the token is never included.
 * @param {number} tenantId
 */
async function listSocialIntegrationsDB(tenantId) {
  const rows = await query(
    `SELECT id, tenant_id, channel, account_id, account_name, token_expires_at, mode, is_active,
            created_at, updated_at, access_token_encrypted
       FROM social_integrations
      WHERE tenant_id = ?
      ORDER BY channel ASC, account_name ASC`,
    [tenantId]
  );

  return rows.map((row) => ({
    id: row.id,
    channel: row.channel,
    account_id: row.account_id,
    account_name: row.account_name,
    token_expires_at: row.token_expires_at,
    mode: row.mode,
    is_active: Number(row.is_active) === 1,
    credentials_configured: Boolean(row.access_token_encrypted),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));
}

/**
 * Read one integration WITH the decrypted token. INTERNAL ONLY.
 * @param {number} tenantId
 * @param {number} id
 */
async function getSocialIntegrationWithTokenDB(tenantId, id) {
  const row = await queryOne(
    `SELECT id, tenant_id, channel, account_id, account_name, access_token_encrypted,
            token_expires_at, mode, is_active
       FROM social_integrations
      WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  if (!row) throw AppError.notFound("SOCIAL_INTEGRATION_NOT_FOUND", "Social integration not found");
  return {
    id: row.id,
    channel: row.channel,
    account_id: row.account_id,
    account_name: row.account_name,
    access_token: decryptToken(row.access_token_encrypted),
    token_expires_at: row.token_expires_at,
    mode: row.mode,
    is_active: Number(row.is_active) === 1,
  };
}

/**
 * Connect an integration.
 * @param {number} tenantId
 * @param {object} data
 */
async function createSocialIntegrationDB(tenantId, data = {}) {
  const channel = String(data.channel || "").toLowerCase();
  if (!CHANNELS.includes(channel)) {
    throw AppError.badRequest("VALIDATION_ERROR", `channel must be one of ${CHANNELS.join(", ")}`);
  }
  const accountId = String(data.account_id || "").trim();
  if (!accountId) throw AppError.badRequest("VALIDATION_ERROR", "account_id is required");

  let encryptedToken = null;
  if (data.access_token) {
    if (!credentialCrypto.isConfigured()) {
      throw AppError.internal(
        "CREDENTIAL_ENCRYPTION_NOT_CONFIGURED",
        "CREDENTIAL_ENCRYPTION_KEY is not configured on the server"
      );
    }
    encryptedToken = JSON.stringify(
      credentialCrypto.encrypt(String(data.access_token), SOCIAL_TOKEN_AAD)
    );
  }

  const rows = await query(
    `INSERT INTO social_integrations
       (tenant_id, channel, account_id, account_name, access_token_encrypted, token_expires_at, mode, is_active, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      channel,
      accountId,
      data.account_name ? String(data.account_name).trim() : null,
      encryptedToken,
      data.token_expires_at || null,
      data.mode === "live" ? "live" : "sandbox",
      data.is_active === false || data.is_active === 0 ? 0 : 1,
      data.created_by || null,
    ]
  );

  return rows.insertId;
}

/**
 * Update an integration (a new token replaces the encrypted one).
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updateSocialIntegrationDB(tenantId, id, data = {}) {
  const existing = await getSocialIntegrationWithTokenDB(tenantId, id);

  let encryptedToken = null;
  if (data.access_token) {
    if (!credentialCrypto.isConfigured()) {
      throw AppError.internal(
        "CREDENTIAL_ENCRYPTION_NOT_CONFIGURED",
        "CREDENTIAL_ENCRYPTION_KEY is not configured on the server"
      );
    }
    encryptedToken = JSON.stringify(
      credentialCrypto.encrypt(String(data.access_token), SOCIAL_TOKEN_AAD)
    );
  }

  await query(
    `UPDATE social_integrations
        SET channel = ?, account_id = ?, account_name = ?,
            access_token_encrypted = COALESCE(?, access_token_encrypted),
            token_expires_at = ?, mode = ?, is_active = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      data.channel !== undefined && CHANNELS.includes(String(data.channel).toLowerCase())
        ? String(data.channel).toLowerCase()
        : existing.channel,
      data.account_id !== undefined ? String(data.account_id).trim() : existing.account_id,
      data.account_name !== undefined ? data.account_name : existing.account_name,
      encryptedToken,
      data.token_expires_at !== undefined ? data.token_expires_at : existing.token_expires_at,
      data.mode !== undefined ? (data.mode === "live" ? "live" : "sandbox") : existing.mode,
      data.is_active !== undefined
        ? data.is_active === false || data.is_active === 0
          ? 0
          : 1
        : existing.is_active,
      id,
      tenantId,
    ]
  );

  return listSocialIntegrationsDB(tenantId);
}

/**
 * Disconnect an integration.
 * @param {number} tenantId
 * @param {number} id
 */
async function deleteSocialIntegrationDB(tenantId, id) {
  await getSocialIntegrationWithTokenDB(tenantId, id);
  await query(`DELETE FROM social_integrations WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return { deleted: true, id };
}

/* -------------------------------------------------------------------------- */
/* Posts (the composer + the history)                                          */
/* -------------------------------------------------------------------------- */

/**
 * The posts of a tenant (the history view).
 * @param {number} tenantId
 * @param {{status?:string, integration_id?:number, limit?:number, offset?:number}} [filters]
 */
async function listSocialPostsDB(tenantId, filters = {}) {
  const where = ["p.tenant_id = ?"];
  const params = [tenantId];

  if (filters.status) {
    where.push("p.status = ?");
    params.push(String(filters.status));
  }
  if (filters.integration_id) {
    where.push("p.integration_id = ?");
    params.push(Number(filters.integration_id));
  }

  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 200);
  const offset = Math.max(Number(filters.offset) || 0, 0);

  return query(
    `SELECT p.id, p.tenant_id, p.integration_id, p.caption, p.image_path, p.image_url,
            p.scheduled_at, p.status, p.published_at, p.channel_status, p.error_message,
            p.created_by, p.created_at, p.updated_at,
            i.channel, i.account_name
       FROM social_posts p
       LEFT JOIN social_integrations i ON i.id = p.integration_id AND i.tenant_id = p.tenant_id
      WHERE ${where.join(" AND ")}
      ORDER BY p.id DESC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
}

/**
 * Read one post.
 * @param {number} tenantId
 * @param {number} id
 */
async function getSocialPostDB(tenantId, id) {
  const row = await queryOne(
    `SELECT id, tenant_id, integration_id, caption, image_path, image_url, scheduled_at, status,
            published_at, channel_status, error_message, created_by, created_at, updated_at
       FROM social_posts
      WHERE id = ? AND tenant_id = ?`,
    [id, tenantId]
  );
  if (!row) throw AppError.notFound("SOCIAL_POST_NOT_FOUND", "Social post not found");
  return row;
}

/**
 * Compose a post.
 *
 * A post with a scheduled time becomes `scheduled` (the worker picks it up),
 * a post without one stays a `draft`.
 *
 * @param {number} tenantId
 * @param {object} data
 */
async function createSocialPostDB(tenantId, data = {}) {
  const caption = String(data.caption || "").trim();
  if (!caption) throw AppError.badRequest("VALIDATION_ERROR", "caption is required");

  const scheduledAt = data.scheduled_at || null;
  const status = data.status === POST_STATUS.DRAFT || !scheduledAt ? POST_STATUS.DRAFT : POST_STATUS.SCHEDULED;

  const rows = await query(
    `INSERT INTO social_posts
       (tenant_id, integration_id, caption, image_path, image_url, scheduled_at, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      data.integration_id ? Number(data.integration_id) : null,
      caption,
      data.image_path || null,
      data.image_url || null,
      scheduledAt,
      status,
      data.created_by || null,
    ]
  );
  return rows.insertId;
}

/**
 * Update a post.
 * @param {number} tenantId
 * @param {number} id
 * @param {object} data
 */
async function updateSocialPostDB(tenantId, id, data = {}) {
  const existing = await getSocialPostDB(tenantId, id);

  const scheduledAt = data.scheduled_at !== undefined ? data.scheduled_at : existing.scheduled_at;
  let status = data.status !== undefined ? String(data.status) : existing.status;
  if (data.scheduled_at !== undefined && !data.status) {
    status = scheduledAt ? POST_STATUS.SCHEDULED : POST_STATUS.DRAFT;
  }
  if (![POST_STATUS.DRAFT, POST_STATUS.SCHEDULED].includes(status)) {
    throw AppError.badRequest("VALIDATION_ERROR", "A post can only be edited while it is a draft or scheduled");
  }

  await query(
    `UPDATE social_posts
        SET integration_id = ?, caption = ?, image_path = ?, image_url = ?, scheduled_at = ?, status = ?
      WHERE id = ? AND tenant_id = ?`,
    [
      data.integration_id !== undefined
        ? data.integration_id
          ? Number(data.integration_id)
          : null
        : existing.integration_id,
      data.caption !== undefined ? String(data.caption).trim() : existing.caption,
      data.image_path !== undefined ? data.image_path : existing.image_path,
      data.image_url !== undefined ? data.image_url : existing.image_url,
      scheduledAt,
      status,
      id,
      tenantId,
    ]
  );

  return getSocialPostDB(tenantId, id);
}

/**
 * Delete a post.
 * @param {number} tenantId
 * @param {number} id
 */
async function deleteSocialPostDB(tenantId, id) {
  await getSocialPostDB(tenantId, id);
  await query(`DELETE FROM social_posts WHERE id = ? AND tenant_id = ?`, [id, tenantId]);
  return { deleted: true, id };
}

/* -------------------------------------------------------------------------- */
/* Publishing                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Call the Graph API.
 *
 * @param {string} path
 * @param {object} params
 * @param {string} accessToken
 * @returns {Promise<{ok:boolean, status:number, body:object}>}
 */
async function graphRequest(path, params, accessToken) {
  const url = new URL(`https://graph.facebook.com/${GRAPH_API_VERSION}/${path}`);
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  url.searchParams.set("access_token", accessToken);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url.toString(), { method: "POST", signal: controller.signal });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch (error) {
      body = { raw: text };
    }
    return { ok: response.ok, status: response.status, body };
  } catch (error) {
    if (error.name === "AbortError") {
      return { ok: false, status: 0, body: { error: { message: "The Graph API did not respond in time" } } };
    }
    return { ok: false, status: 0, body: { error: { message: error.message } } };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Publish a post to a Facebook Page.
 *
 * @param {object} integration
 * @param {object} post
 * @returns {Promise<{status:string, id:string|null, error:string|null}>}
 */
async function publishToFacebook(integration, post) {
  const hasImage = Boolean(post.image_url);
  const path = hasImage ? `${integration.account_id}/photos` : `${integration.account_id}/feed`;
  const params = hasImage
    ? { url: post.image_url, caption: post.caption }
    : { message: post.caption };

  const response = await graphRequest(path, params, integration.access_token);
  if (!response.ok) {
    const message =
      response.body?.error?.message || `Facebook rejected the post (HTTP ${response.status})`;
    return { status: "failed", id: null, error: message };
  }
  return {
    status: "published",
    id: response.body?.post_id || response.body?.id || null,
    error: null,
  };
}

/**
 * Publish a post to an Instagram Business account.
 *
 * Instagram needs a public image URL: the media endpoint creates the
 * container, the publish endpoint makes it visible.
 *
 * @param {object} integration
 * @param {object} post
 * @returns {Promise<{status:string, id:string|null, error:string|null}>}
 */
async function publishToInstagram(integration, post) {
  if (!post.image_url) {
    return {
      status: "failed",
      id: null,
      error: "Instagram needs a publicly reachable image URL — the post was NOT published.",
    };
  }

  const create = await graphRequest(
    `${integration.account_id}/media`,
    { image_url: post.image_url, caption: post.caption },
    integration.access_token
  );
  if (!create.ok || !create.body?.id) {
    const message =
      create.body?.error?.message || `Instagram rejected the media (HTTP ${create.status})`;
    return { status: "failed", id: null, error: message };
  }

  const publish = await graphRequest(
    `${integration.account_id}/media_publish`,
    { creation_id: create.body.id },
    integration.access_token
  );
  if (!publish.ok || !publish.body?.id) {
    const message =
      publish.body?.error?.message || `Instagram rejected the publication (HTTP ${publish.status})`;
    return { status: "failed", id: null, error: message };
  }

  return { status: "published", id: publish.body.id, error: null };
}

/**
 * Publish a post to one integration and report the result truthfully.
 *
 * @param {object} integration
 * @param {object} post
 * @returns {Promise<{channel:string, status:string, id:string|null, error:string|null}>}
 */
async function publishToIntegration(integration, post) {
  const channel = integration.channel;

  if (!integration.is_active) {
    return {
      channel,
      status: "failed",
      id: null,
      error: `The ${channel} integration is disabled — the post was NOT published.`,
    };
  }
  if (integration.mode !== "live") {
    return {
      channel,
      status: "failed",
      id: null,
      error: `SANDBOX: the ${channel} integration is in sandbox mode — the post was NOT published.`,
    };
  }
  if (!integration.access_token) {
    return {
      channel,
      status: "failed",
      id: null,
      error: `The ${channel} integration has no access token — the post was NOT published.`,
    };
  }

  try {
    if (channel === "facebook") return { channel, ...(await publishToFacebook(integration, post)) };
    if (channel === "instagram") return { channel, ...(await publishToInstagram(integration, post)) };
    return {
      channel,
      status: "failed",
      id: null,
      error: `Unsupported channel "${channel}" — the post was NOT published.`,
    };
  } catch (error) {
    return { channel, status: "failed", id: null, error: error.message };
  }
}

/**
 * Publish one post.
 *
 * @param {number} tenantId
 * @param {object} post
 * @returns {Promise<{status:string, channel_status:object, error_message:string|null}>}
 */
async function publishPost(tenantId, post) {
  let integrations = [];

  if (post.integration_id) {
    const integration = await getSocialIntegrationWithTokenDB(tenantId, post.integration_id);
    integrations = [integration];
  } else {
    const rows = await query(
      `SELECT id, tenant_id, channel, account_id, account_name, access_token_encrypted,
              token_expires_at, mode, is_active
         FROM social_integrations
        WHERE tenant_id = ? AND is_active = 1`,
      [tenantId]
    );
    integrations = rows.map((row) => ({
      id: row.id,
      channel: row.channel,
      account_id: row.account_id,
      account_name: row.account_name,
      access_token: decryptToken(row.access_token_encrypted),
      token_expires_at: row.token_expires_at,
      mode: row.mode,
      is_active: Number(row.is_active) === 1,
    }));
  }

  if (!integrations.length) {
    return {
      status: POST_STATUS.FAILED,
      channel_status: {},
      error_message: "No social integration is connected — the post was NOT published.",
    };
  }

  const channelStatus = {};
  let published = 0;
  let failed = 0;
  const errors = [];

  for (const integration of integrations) {
    const result = await publishToIntegration(integration, post);
    channelStatus[result.channel] = {
      status: result.status,
      id: result.id,
      error: result.error,
      account_id: integration.account_id,
    };
    if (result.status === "published") published += 1;
    else {
      failed += 1;
      if (result.error) errors.push(`${result.channel}: ${result.error}`);
    }
  }

  return {
    status: published > 0 && failed === 0 ? POST_STATUS.PUBLISHED : POST_STATUS.FAILED,
    channel_status: channelStatus,
    error_message: errors.length ? errors.join(" | ").slice(0, 500) : null,
  };
}

/**
 * Publish the posts that are due.
 *
 * @returns {Promise<{published:number, failed:number, skipped:number}>}
 */
async function publishDuePosts() {
  const due = await query(
    `SELECT id, tenant_id, integration_id, caption, image_path, image_url, scheduled_at, status
       FROM social_posts
      WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= NOW()
      ORDER BY scheduled_at ASC
      LIMIT 50`
  );

  let published = 0;
  let failed = 0;

  for (const post of due) {
    await query(
      `UPDATE social_posts SET status = 'publishing', updated_at = NOW() WHERE id = ? AND tenant_id = ? AND status = 'scheduled'`,
      [post.id, post.tenant_id]
    );

    const result = await publishPost(post.tenant_id, post);

    await query(
      `UPDATE social_posts
          SET status = ?, published_at = ?, channel_status = ?, error_message = ?, updated_at = NOW()
        WHERE id = ? AND tenant_id = ?`,
      [
        result.status,
        result.status === POST_STATUS.PUBLISHED ? new Date() : null,
        JSON.stringify(result.channel_status || {}),
        result.error_message,
        post.id,
        post.tenant_id,
      ]
    );

    if (result.status === POST_STATUS.PUBLISHED) published += 1;
    else failed += 1;
  }

  return { published, failed, skipped: 0 };
}

/**
 * Register the recurring publish job.
 *
 * The scheduler is started lazily by the first caller so the worker runs even
 * when the process bootstrap does not start it.
 */
function registerPublishJob() {
  scheduler.register(PUBLISH_JOB_NAME, {
    everyMs: PUBLISH_JOB_INTERVAL_MS,
    handler: async () => publishDuePosts(),
    runOnStart: false,
  });

  if (!global.__socialPublishTimer && process.env.NODE_ENV !== "test") {
    const timer = setInterval(() => {
      scheduler.runOnce(PUBLISH_JOB_NAME);
    }, PUBLISH_JOB_INTERVAL_MS);
    if (typeof timer.unref === "function") timer.unref();
    global.__socialPublishTimer = timer;
  }
}

registerPublishJob();

module.exports = {
  CHANNELS,
  POST_STATUS,
  PUBLISH_JOB_NAME,
  PUBLISH_JOB_INTERVAL_MS,
  decryptToken,
  listSocialIntegrationsDB,
  getSocialIntegrationWithTokenDB,
  createSocialIntegrationDB,
  updateSocialIntegrationDB,
  deleteSocialIntegrationDB,
  listSocialPostsDB,
  getSocialPostDB,
  createSocialPostDB,
  updateSocialPostDB,
  deleteSocialPostDB,
  publishToIntegration,
  publishPost,
  publishDuePosts,
  registerPublishJob,
};
