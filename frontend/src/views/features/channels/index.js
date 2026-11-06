/**
 * Channels feature screens (menus, waiter mode, kiosk mode, branding,
 * takeaway).
 *
 * The screens are exported from here so the router can mount them with a
 * single import.
 */

export { default as MenusPage } from "./MenusPage";
export { default as MenuItemsMapPage } from "./MenuItemsMapPage";
export { default as BrandingPage } from "./BrandingPage";
export { default as KioskSettingsPage } from "./KioskSettingsPage";
export { default as TakeawayBoardPage } from "./TakeawayBoardPage";

export * from "./api";
