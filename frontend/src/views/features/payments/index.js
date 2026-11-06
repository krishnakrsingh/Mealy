/**
 * The payment + communications screens.
 *
 * The screens are exported from here so the router (App.jsx) can mount them
 * with a single import. App.jsx is owned by another agent — the screens are
 * reachable as soon as it imports them.
 */

export { default as GatewaysPage } from "./GatewaysPage";
export { default as PosProfilesPage } from "./PosProfilesPage";
export { default as PaymentMethodDiscountsPage } from "./PaymentMethodDiscountsPage";
export { default as EmailTemplatesPage } from "./EmailTemplatesPage";
export { default as EmailSettingsPage } from "./EmailSettingsPage";
export { default as SocialPostsPage } from "./SocialPostsPage";
export { default as SocialIntegrationsPage } from "./SocialIntegrationsPage";

export { default as api } from "./api";
export * from "./api";
