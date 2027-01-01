"use strict";
/**
 * POS bootstrap payload (getPOSChannelsDB / getPOSInitDataDB).
 * Moved verbatim from ../pos.service.js (Facade split).
 * Only lazy-require paths are adjusted for the new location. No logic change.
 */

/* ==========================================================================
 * The POS bootstrap payload.
 *
 * The register needs three things on top of the plain data: the menus that
 * are served right now (breakfast / lunch / dinner), the brand palette of the
 * tenant and the switches of the channels (waiter mode, kiosk mode, touch
 * mode). Everything is resolved on the server so the register never guesses.
 * ======================================================================== */

/**
 * The channel extension of the POS bootstrap.
 *
 * @param {number} tenantId
 * @param {{at?: Date, outletId?: number}} [opts]
 * @returns {Promise<{menus:object[], menuItems:object[], channels:object, branding:object, modes:object}>}
 */
exports.getPOSChannelsDB = async (tenantId, { at = new Date(), outletId = 0 } = {}) => {
  // Required lazily: the channel services use the POS service themselves.
  const menuChannel = require("../menu_channel.service");
  const { BRAND } = require("../../config/brand");

  const [active, settings, allMenus] = await Promise.all([
    menuChannel.resolveActiveMenus(tenantId, at),
    menuChannel.getChannelSettingsDB(tenantId, outletId),
    menuChannel.listMenusDB(tenantId, { includeInactive: false }),
  ]);
  const brand = {
    brand_name: BRAND.name,
    primary_color: "#70B56A",
    outlet_id: outletId || null,
  };

  // The dishes of every menu, so the register can offer the menus that are
  // not served right now as well.
  const menuItemsByMenu = {};
  for (const menu of allMenus) {
    const items = await menuChannel.listMenuItemsDB(tenantId, menu.id);
    menuItemsByMenu[menu.id] = items
      .filter((item) => item.is_active && item.is_available)
      .map((item) => Number(item.menu_item_id));
  }

  const modes = {
    waiter: settings.waiter_mode === 1,
    kiosk: settings.kiosk_mode === 1,
    touch: settings.touch_mode === 1,
  };

  return {
    menus: active.menus,
    allMenus,
    menuItems: active.items,
    menuItemsByMenu,
    channels: {
      waiter_mode: settings.waiter_mode,
      kiosk_mode: settings.kiosk_mode,
      touch_mode: settings.touch_mode,
      kiosk_session_ttl_minutes: settings.kiosk_session_ttl_minutes,
      kiosk_idle_timeout_seconds: settings.kiosk_idle_timeout_seconds,
      takeaway_menu_id: settings.takeaway_menu_id,
      takeaway_packing_charge: settings.takeaway_packing_charge,
    },
    branding: brand,
    modes,
  };
};

/**
 * The complete bootstrap payload of the register.
 *
 * It is the payload of `GET /pos/init` plus the channel extension.
 *
 * @param {number} tenantId
 * @param {{at?: Date, outletId?: number}} [opts]
 * @returns {Promise<object>}
 */
exports.getPOSInitDataDB = async (tenantId, opts = {}) => {
  // Required lazily to keep the module graph free of cycles.
  const {
    getCategoriesDB,
    getPaymentTypesDB,
    getPrintSettingDB,
    getStoreSettingDB,
    getStoreTablesDB,
    getServiceChargeDB,
  } = require("../settings.service");
  const {
    getAllMenuItemsDB,
    getAllAddonsDB,
    getAllVariantsDB,
  } = require("../menu_item.service");
  const { getPrinterConfigsDB } = require("../printer.service");

  const [
    categories,
    paymentTypes,
    printSettings,
    storeSettings,
    storeTables,
    serviceCharge,
    printerConfigs,
  ] = await Promise.all([
    getCategoriesDB(tenantId),
    getPaymentTypesDB(true, tenantId),
    getPrintSettingDB(tenantId),
    getStoreSettingDB(tenantId),
    getStoreTablesDB(tenantId),
    getServiceChargeDB(tenantId),
    getPrinterConfigsDB(tenantId),
  ]);

  const [menuItems, addons, variants] = await Promise.all([
    getAllMenuItemsDB(tenantId),
    getAllAddonsDB(tenantId),
    getAllVariantsDB(tenantId),
  ]);

  const formattedMenuItems = menuItems.map((item) => {
    const itemAddons = addons.filter((addon) => addon.item_id == item.id);
    const itemVariants = variants.filter(
      (variant) => variant.item_id == item.id
    );

    /* Recipes and cost prices are terminal-internal: the snapshot never
       ships them to a terminal. */
    const { recipeItems, net_price, ...itemTill } = item;

    return {
      ...itemTill,
      addons: [...itemAddons],
      variants: [...itemVariants],
    };
  });

  const channels = await exports.getPOSChannelsDB(tenantId, opts);

  return {
    categories,
    paymentTypes,
    printSettings,
    storeSettings,
    storeTables,
    menuItems: formattedMenuItems,
    serviceCharge,
    printerConfigs,
    ...channels,
  };
};
