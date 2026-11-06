/**
 * Social publishing (12.10) — the integrations, the composer and the history.
 */

const { AppError } = require("../utils/errors");
const audit = require("../services/audit.service");
const service = require("../services/social_publish.service");

/**
 * The integrations of the tenant — the access token is never returned.
 */
exports.listIntegrations = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const rows = await service.listSocialIntegrationsDB(tenantId);
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Connect an integration.
 */
exports.createIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await service.createSocialIntegrationDB(tenantId, {
      ...req.body,
      created_by: req.user?.username || null,
    });

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "social_integration",
        entity_id: id,
        summary: `${req.body?.channel} integration connected`,
        after: { channel: req.body?.channel, account_id: req.body?.account_id, mode: req.body?.mode },
      },
      audit.contextFromRequest(req)
    );

    const rows = await service.listSocialIntegrationsDB(tenantId);
    return res.status(201).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update an integration.
 */
exports.updateIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const rows = await service.updateSocialIntegrationDB(tenantId, id, req.body || {});

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "social_integration",
        entity_id: id,
        summary: "Social integration updated",
        after: { channel: req.body?.channel, mode: req.body?.mode },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Disconnect an integration.
 */
exports.deleteIntegration = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const result = await service.deleteSocialIntegrationDB(tenantId, id);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "social_integration",
        entity_id: id,
        summary: "Social integration disconnected",
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The post history.
 */
exports.listPosts = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const rows = await service.listSocialPostsDB(tenantId, {
      status: req.query.status,
      integration_id: req.query.integration_id,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    return res.status(200).json({ success: true, data: rows });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Read one post.
 */
exports.getPost = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const row = await service.getSocialPostDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Compose a post.
 */
exports.createPost = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = await service.createSocialPostDB(tenantId, {
      ...req.body,
      created_by: req.user?.username || null,
    });

    await audit.record(
      {
        action: audit.ACTIONS.CREATE,
        entity: "social_post",
        entity_id: id,
        summary: "Social post composed",
        after: { scheduled_at: req.body?.scheduled_at, integration_id: req.body?.integration_id },
      },
      audit.contextFromRequest(req)
    );

    const row = await service.getSocialPostDB(tenantId, id);
    return res.status(201).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update a post.
 */
exports.updatePost = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const row = await service.updateSocialPostDB(tenantId, id, req.body || {});

    await audit.record(
      {
        action: audit.ACTIONS.UPDATE,
        entity: "social_post",
        entity_id: id,
        summary: "Social post updated",
        after: { scheduled_at: row.scheduled_at, status: row.status },
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: row });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete a post.
 */
exports.deletePost = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const id = Number(req.params.id);
    const result = await service.deleteSocialPostDB(tenantId, id);

    await audit.record(
      {
        action: audit.ACTIONS.DELETE,
        entity: "social_post",
        entity_id: id,
        summary: "Social post deleted",
      },
      audit.contextFromRequest(req)
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Publish the posts that are due right now (the worker can also be triggered
 * manually from the screen).
 */
exports.publishDue = async (req, res) => {
  try {
    const result = await service.publishDuePosts();
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    if (error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
