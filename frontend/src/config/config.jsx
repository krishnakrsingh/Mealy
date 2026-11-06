export const API = import.meta.env.VITE_BACKEND
export const VITE_BACKEND_SOCKET_IO = import.meta.env.VITE_BACKEND_SOCKET_IO
export const API_IMAGES_BASE_URL = import.meta.env.VITE_BACKEND_IMAGES_BASE_URL
export const FRONTEND_DOMAIN = import.meta.env.VITE_FRONTEND_DOMAIN

export const iconStroke = 1.5;

export const supportEmail = "hi@uiflow.in";
// TODO: single-source the version from package.json (e.g. a Vite define in
// vite.config.js or a generated version file) so this cannot drift again.
// Aligned with package.json "version" for now.
export const appVersion = "2.0.0";

export const subscriptionAmount = 5;
export const subscriptionPrice = subscriptionAmount;

export const stripeProductSubscriptionId = import.meta.env.VITE_STRIPE_PRODUCT_SUBSCRIPTION_KEY;