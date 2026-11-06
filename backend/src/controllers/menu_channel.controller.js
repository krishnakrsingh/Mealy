/**
 * Menu channel controller — the menus of a tenant and their dishes.
 */

const menuChannel = require("../services/menu_channel.service");
const posService = require("../services/pos.service");
const { AppError } = require("../utils/errors");

/**
 * Every menu of the tenant.
 */
exports.listMenus = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const includeInactive = req.query.include_inactive !== "false";
    const data = await menuChannel.listMenusDB(tenantId, { includeInactive });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Create a menu.
 */
exports.createMenu = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.createMenuDB(tenantId, req.body || {});
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update a menu.
 */
exports.updateMenu = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.updateMenuDB(
      tenantId,
      Number(req.params.id),
      req.body || {}
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Delete a menu.
 */
exports.deleteMenu = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.deleteMenuDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The dishes of a menu.
 */
exports.listMenuItems = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.listMenuItemsDB(tenantId, Number(req.params.id));
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Add a dish to a menu (with an optional price override).
 */
exports.addMenuItem = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.addMenuItemToMenuDB(
      tenantId,
      Number(req.params.id),
      Number(req.body.menu_item_id),
      {
        price_override: req.body.price_override,
        sort_order: req.body.sort_order,
        is_active: req.body.is_active,
        is_available: req.body.is_available,
      }
    );
    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update the mapping of a dish inside a menu.
 */
exports.updateMenuItem = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.updateMenuItemMappingDB(
      tenantId,
      Number(req.params.mappingId),
      req.body || {}
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Remove a dish from a menu.
 */
exports.removeMenuItem = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.removeMenuItemFromMenuDB(
      tenantId,
      Number(req.params.id),
      Number(req.params.menuItemId)
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The menus that are served right now.
 */
exports.resolveActive = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const at = req.query.at ? new Date(req.query.at) : new Date();
    const data = await menuChannel.resolveActiveMenus(tenantId, at);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The channel extension of the POS bootstrap: the menus, the brand palette and
 * the switches of the channels.
 */
exports.posInit = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : 0;
    const at = req.query.at ? new Date(req.query.at) : new Date();
    const data = await posService.getPOSChannelsDB(tenantId, { at, outletId });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The takeaway menu and the packing charge.
 */
exports.getTakeawayMenu = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const at = req.query.at ? new Date(req.query.at) : new Date();
    const data = await menuChannel.getTakeawayMenuDB(tenantId, at);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The takeaway board: the orders that are on their way.
 */
exports.listTakeawayOrders = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.listTakeawayOrdersDB(tenantId, {
      limit: req.query.limit ? Number(req.query.limit) : 100,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Move a takeaway order along the board (new → preparing → ready → collected).
 */
exports.updateTakeawayOrderState = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const data = await menuChannel.setTakeawayOrderStateDB(
      tenantId,
      req.params.id,
      req.body.state,
      {
        actor: req.user?.username || req.user?.email || null,
        actorRole: req.user?.role || null,
      }
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * The channel switches of the tenant / outlet.
 */
exports.getChannelSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const outletId = req.query.outlet_id ? Number(req.query.outlet_id) : 0;
    const data = await menuChannel.getChannelSettingsDB(tenantId, outletId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};

/**
 * Update the channel switches of the tenant / outlet.
 */
exports.updateChannelSettings = async (req, res) => {
  try {
    const tenantId = req.user.tenant_id;
    const body = req.body || {};
    const data = await menuChannel.upsertChannelSettingsDB(tenantId, {
      outlet_id: body.outlet_id ? Number(body.outlet_id) : 0,
      waiter_mode: body.waiter_mode,
      kiosk_mode: body.kiosk_mode,
      touch_mode: body.touch_mode,
      kiosk_session_ttl_minutes: body.kiosk_session_ttl_minutes,
      kiosk_idle_timeout_seconds: body.kiosk_idle_timeout_seconds,
      takeaway_menu_id: body.takeaway_menu_id,
      takeaway_packing_charge: body.takeaway_packing_charge,
      kiosk_code: body.kiosk_code,
    });
    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    throw AppError.internal("INTERNAL_ERROR", "Something went wrong");
  }
};
