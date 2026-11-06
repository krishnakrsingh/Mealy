/**
 * Guest (QR) screens.
 *
 * They live in the public part of the router: the guest opens them from the
 * QR code of the table, no account is needed.
 */

export { default as GuestOrderStatusPage } from "./GuestOrderStatusPage";
export { default as GuestCallWaiterPage } from "./GuestCallWaiterPage";
export { default as GuestOrderHistoryPage } from "./GuestOrderHistoryPage";
export { default as GuestCheckoutPage } from "./GuestCheckoutPage";

export { default as api } from "./api";
export * from "./api";
