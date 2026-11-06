/**
 * Marketplace controller (outbound integrations + delivery banners).
 */

const marketplaceService = require("../services/marketplace.service");
const bannerService = require("../services/delivery_banner.service");
const fileManager = require("../services/file_manager.service");
const { AppError } = require("../utils/errors");

const fail = (error) => {
  if (error && error.status) throw error;
  console.error(error);
  throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
};

/* -------------------------------------------------------------------------- */
/* Outbound marketplace                                                        */
/* -------------------------------------------------------------------------- */

/** GET /api/v1/marketplace/integrations */
exports.listIntegrations = async (req, res) => {
  try {
    const integrations = await marketplaceService.listIntegrations(req.user.tenant_id, req.query.provider);
    return res.status(200).json({ success: true, data: integrations });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/integrations/:id/credentials */
exports.saveCredentials = async (req, res) => {
  try {
    const result = await marketplaceService.saveOutboundCredentials(
      req.user.tenant_id,
      Number(req.params.id),
      req.body || {}
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/integrations/:id/test */
exports.testConnection = async (req, res) => {
  try {
    const outcome = await marketplaceService.testConnection(req.user.tenant_id, Number(req.params.id));
    // An honest answer: the provider said yes, said no, or has no credentials.
    return res.status(200).json({ success: true, result: outcome });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/integrations/:id/catalogue */
exports.pushCatalogue = async (req, res) => {
  try {
    const outcome = await marketplaceService.pushCatalogue(req.user.tenant_id, Number(req.params.id), {
      menu_item_ids: req.body?.menu_item_ids,
    });
    return res.status(200).json({ success: true, result: outcome });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/marketplace/integrations/:id/items */
exports.listItemMappings = async (req, res) => {
  try {
    const mappings = await marketplaceService.listItemMappings(req.user.tenant_id, Number(req.params.id));
    return res.status(200).json({ success: true, data: mappings });
  } catch (error) {
    return fail(error);
  }
};

/** PUT /api/v1/marketplace/integrations/:id/items */
exports.saveItemMappings = async (req, res) => {
  try {
    const result = await marketplaceService.saveItemMappings(
      req.user.tenant_id,
      Number(req.params.id),
      req.body?.mappings || []
    );
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/integrations/:id/availability */
exports.pushAvailability = async (req, res) => {
  try {
    const outcome = await marketplaceService.pushAvailability(req.user.tenant_id, Number(req.params.id), {
      menu_item_id: req.body?.menu_item_id,
      is_available: req.body?.is_available,
    });
    return res.status(200).json({ success: true, result: outcome });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/integrations/:id/orders/respond */
exports.respondToOrder = async (req, res) => {
  try {
    const outcome = await marketplaceService.respondToOrder(req.user.tenant_id, Number(req.params.id), {
      delivery_order_id: req.body?.delivery_order_id,
      external_order_id: req.body?.external_order_id,
      accept: req.body?.accept !== false,
      reason: req.body?.reason ?? null,
    });
    return res.status(200).json({ success: true, result: outcome });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/integrations/:id/orders/status */
exports.updateOrderStatus = async (req, res) => {
  try {
    const outcome = await marketplaceService.updateOrderStatus(req.user.tenant_id, Number(req.params.id), {
      delivery_order_id: req.body?.delivery_order_id,
      external_order_id: req.body?.external_order_id,
      status: req.body?.status,
    });
    return res.status(200).json({ success: true, result: outcome });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/marketplace/events */
exports.listEvents = async (req, res) => {
  try {
    const events = await marketplaceService.listEvents(req.user.tenant_id, {
      provider: req.query.provider,
      integration_id: req.query.integration_id,
      limit: req.query.limit,
    });
    return res.status(200).json({ success: true, data: events });
  } catch (error) {
    return fail(error);
  }
};

/** GET /api/v1/marketplace/queue */
exports.listQueue = async (req, res) => {
  try {
    const queue = await marketplaceService.listQueue(req.user.tenant_id, {
      status: req.query.status,
      limit: req.query.limit,
    });
    return res.status(200).json({ success: true, data: queue });
  } catch (error) {
    return fail(error);
  }
};

/* -------------------------------------------------------------------------- */
/* Delivery banners (8.10)                                                     */
/* -------------------------------------------------------------------------- */

/** GET /api/v1/marketplace/banners */
exports.listBanners = async (req, res) => {
  try {
    const banners = await bannerService.listBanners(req.user.tenant_id, {
      includeInactive: req.query.includeInactive === "true",
    });
    return res.status(200).json({ success: true, data: banners });
  } catch (error) {
    return fail(error);
  }
};

/** POST /api/v1/marketplace/banners */
exports.createBanner = async (req, res) => {
  try {
    const banner = await bannerService.createBanner(req.user.tenant_id, req.body || {});
    return res.status(201).json({ success: true, data: banner });
  } catch (error) {
    return fail(error);
  }
};

/** PUT /api/v1/marketplace/banners/:id */
exports.updateBanner = async (req, res) => {
  try {
    const banner = await bannerService.updateBanner(req.user.tenant_id, Number(req.params.id), req.body || {});
    return res.status(200).json({ success: true, data: banner });
  } catch (error) {
    return fail(error);
  }
};

/** DELETE /api/v1/marketplace/banners/:id */
exports.deleteBanner = async (req, res) => {
  try {
    const result = await bannerService.deleteBanner(req.user.tenant_id, Number(req.params.id));
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return fail(error);
  }
};

/**
 * POST /api/v1/marketplace/banners/upload
 * The image goes through B5's file manager (path-safe storage root).
 */
exports.uploadBannerImage = async (req, res) => {
  try {
    const upload = req.files && req.files.file
      ? Array.isArray(req.files.file) ? req.files.file[0] : req.files.file
      : null;
    if (!upload) {
      throw AppError.badRequest("FILE_REQUIRED", "A banner image file is required (field 'file')");
    }
    let buffer = upload.data && upload.data.length ? upload.data : null;
    if (!buffer && upload.tempFilePath) buffer = await require("fs/promises").readFile(upload.tempFilePath);
    if (!buffer) throw AppError.badRequest("FILE_REQUIRED", "The uploaded file could not be read");

    const mime = String(upload.mimetype || "image/jpeg");
    if (!mime.startsWith("image/")) {
      throw AppError.badRequest("FILE_NOT_AN_IMAGE", "Only image files can be a banner");
    }

    const row = await fileManager.uploadFile({
      tenantId: req.user.tenant_id,
      folder: "banners",
      name: upload.name || `banner-${Date.now()}.jpg`,
      buffer,
      mime,
      tags: "delivery-banner",
      uploadedBy: req.user?.username ?? null,
    });

    return res.status(201).json({
      success: true,
      data: { id: row.id, name: row.name, storage_key: row.storage_key, size: row.size, mime: row.mime },
    });
  } catch (error) {
    return fail(error);
  }
};
