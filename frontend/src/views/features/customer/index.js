/**
 * The customer feature area.
 *
 * The screens are exported from one place so the router (or any other host)
 * can pick them up.
 */

/**
 * The routes of the customer area.
 *
 * `src/App.jsx` is owned by another workstream, so the routes are exported
 * here and only have to be mounted by the application owner:
 *
 *   <Route path={CUSTOMER_ROUTES.display} element={<CustomerDisplayPage />} />
 *   <Route path={CUSTOMER_ROUTES.login} element={<CustomerLoginPage />} />
 *   ...
 */
export const CUSTOMER_ROUTES = {
  login: "/customer/login",
  register: "/customer/register",
  verify: "/customer/verify",
  portal: "/customer",
  orders: "/customer/orders",
  profile: "/customer/profile",
  loyalty: "/customer/loyalty",
  giftCards: "/customer/gift-cards",
  /** The full-screen customer-facing display of an outlet. */
  display: "/dashboard/display/:outletId",
};

export { default as CustomerLoginPage } from "./CustomerLoginPage";
export { default as CustomerRegisterPage } from "./CustomerRegisterPage";
export { default as CustomerVerifyPage } from "./CustomerVerifyPage";
export { default as CustomerPortalPage } from "./CustomerPortalPage";
export { default as CustomerOrdersPage } from "./CustomerOrdersPage";
export { default as CustomerProfilePage } from "./CustomerProfilePage";
export { default as CustomerLoyaltyPage } from "./CustomerLoyaltyPage";
export { default as CustomerGiftCardsPage } from "./CustomerGiftCardsPage";
export { default as CustomerDisplayPage } from "./CustomerDisplayPage";
export { default as WalletButtons } from "./WalletButtons";
export { StateBlock, StatusBadge, Field } from "./ui";
export * from "./api";
