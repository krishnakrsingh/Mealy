/**
 * Waiter controller — the tablet workflow of a waiter.
 */

const waiter = require("../services/waiter.service");
const menuChannel = require("../services/menu_channel.service");
const branding = require("../services/branding.service");
const {
  getCategoriesDB,
} = require("../services/settings.service");
const {
  getAllMenuItemsDB,
  getAllAddonsDB,
  getAllVariantsDB,
} = require("../services/menu_item.service");
const { AppError } = require("../utils/errors");

/**
 * The tables of the waiter.
 */
exports.getTables = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.getWaiterTablesDB(tenantId, username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The sections (floors) of the waiter, with their tables.
 */
exports.getSections = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.getWaiterSectionsDB(tenantId, username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The open checks of the waiter.
 */
exports.listMyChecks = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.listMyChecksDB(tenantId, username);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * One check with its items.
 */
exports.getCheck = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.getCheckDB(tenantId, username, Number(req.params.id));
    if (!data) {
      throw AppError.notFound("CHECK_NOT_FOUND", "Check not found");
    }
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Open a check on a table.
 */
exports.openCheck = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.openCheckDB(tenantId, username, req.body || {});
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Add items to an open check.
 */
exports.addItems = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const data = await waiter.addItemsToCheckDB(
      tenantId,
      username,
      Number(req.params.id),
      items
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Send a check to the kitchen.
 */
exports.sendToKitchen = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.sendCheckToKitchenDB(
      tenantId,
      username,
      Number(req.params.id)
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Ask the counter to collect the payment.
 */
exports.requestPayment = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.requestPaymentDB(
      tenantId,
      username,
      Number(req.params.id),
      { note: req.body?.note }
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The payment requests waiting at the counter.
 */
exports.listPaymentRequests = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await waiter.listPaymentRequestsDB(tenantId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The counter accepts (or cancels) a payment request.
 */
exports.respondToPaymentRequest = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const data = await waiter.respondToPaymentRequestDB(
      tenantId,
      Number(req.params.id),
      req.body?.status,
      username
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The bootstrap of the waiter screen: the tables, the menus, the brand and
 * the channel switches.
 */
exports.getBootstrap = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const username = req.user.username;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : 0;

    const [tables, sections, checks, menus, settings, brand, categories, catalogue, addons, variants] =
      await Promise.all([
        waiter.getWaiterTablesDB(tenantId, username),
        waiter.getWaiterSectionsDB(tenantId, username),
        waiter.listMyChecksDB(tenantId, username),
        menuChannel.resolveActiveMenus(tenantId, new Date()),
        menuChannel.getChannelSettingsDB(tenantId, outletId),
        branding.getBrandingDB(tenantId, outletId),
        getCategoriesDB(tenantId),
        getAllMenuItemsDB(tenantId),
        getAllAddonsDB(tenantId),
        getAllVariantsDB(tenantId),
      ]);

    // The dishes of the served menus, with their modifiers.
    const items = menus.items.map((item) => {
      const source = catalogue.find((entry) => Number(entry.id) === Number(item.menu_item_id));
      return {
        ...item,
        description: source?.description || null,
        image: source?.image || null,
        variants: variants
          .filter((variant) => Number(variant.item_id) === Number(item.menu_item_id))
          .map((variant) => ({
            id: Number(variant.id),
            title: variant.title,
            price: Number(variant.price || 0),
          })),
        addons: addons
          .filter((addon) => Number(addon.item_id) === Number(item.menu_item_id))
          .map((addon) => ({
            id: Number(addon.id),
            title: addon.title,
            price: Number(addon.price || 0),
          })),
      };
    });

    return res.status(200).json({
      success: true,
      data: {
        username,
        tables,
        sections,
        checks,
        categories,
        menus: menus.menus,
        menuItems: items,
        channels: settings,
        branding: brand,
        modes: {
          waiter: settings.waiter_mode === 1,
          kiosk: settings.kiosk_mode === 1,
          touch: settings.touch_mode === 1,
        },
      },
    });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
