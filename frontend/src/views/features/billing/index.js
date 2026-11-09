/**
 * Billing screens.
 *
 * The screens are exported from here so the router (App.jsx) can mount them
 * with a single import. The navigation links that reach them live in the POS,
 * Orders and Invoices screens.
 */

export { default as DiscountsPage } from "./DiscountsPage";
export { default as CouponsPage } from "./CouponsPage";
export { default as PaymentMethodsPage } from "./PaymentMethodsPage";
export { default as CashSessionPage } from "./CashSessionPage";
export { default as ShiftPage } from "./ShiftPage";
export { default as DayClosePage } from "./DayClosePage";
export { default as SplitBillPage } from "./SplitBillPage";
export { default as RefundsPage } from "./RefundsPage";
export { default as GstSettingsPage } from "./GstSettingsPage";
export { default as NumberPoliciesPage } from "./NumberPoliciesPage";
export { default as TipsPage } from "./TipsPage";
export { default as CoversPage } from "./CoversPage";
export { default as DayCloseSettingsPage } from "./DayCloseSettingsPage";
export { default as BillingMenu } from "./BillingMenu";

export { default as api } from "./api";
export * from "./api";
