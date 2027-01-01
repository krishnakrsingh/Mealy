import { lazy } from "react";

/**
 * Lazy loaded feature screens.
 *
 * The feature areas are big (more than sixty screens) and none of them is
 * needed for the first paint of the POS. Loading them on demand keeps the
 * main bundle small, which makes the POS start fast and keeps the service
 * worker precache reasonable.
 *
 * Every screen of an area shares one chunk: the dynamic import of the area
 * resolves to the module of the area and the named export is picked from it.
 *
 * @param {() => Promise<object>} loader
 * @param {string} name
 * @returns {React.LazyExoticComponent}
 */
const lazyNamed = (loader, name) => lazy(() => loader().then((module) => ({ default: module[name] })));

/* ------------------------------------------------------------------ *
 * Core platform
 * ------------------------------------------------------------------ */
const core = () => import("../core");
export const OutletsPage = lazyNamed(core, "OutletsPage");
export const RolesPage = lazyNamed(core, "RolesPage");
export const FeatureFlagsPage = lazyNamed(core, "FeatureFlagsPage");
export const StaffInvitesPage = lazyNamed(core, "StaffInvitesPage");
export const AuditLogPage = lazyNamed(core, "AuditLogPage");

/* ------------------------------------------------------------------ *
 * Billing
 * ------------------------------------------------------------------ */
const billing = () => import("../billing");
export const DiscountsPage = lazyNamed(billing, "DiscountsPage");
export const CouponsPage = lazyNamed(billing, "CouponsPage");
export const PaymentMethodsPage = lazyNamed(billing, "PaymentMethodsPage");
export const CashSessionPage = lazyNamed(billing, "CashSessionPage");
export const ShiftPage = lazyNamed(billing, "ShiftPage");
export const DayClosePage = lazyNamed(billing, "DayClosePage");
export const SplitBillPage = lazyNamed(billing, "SplitBillPage");
export const RefundsPage = lazyNamed(billing, "RefundsPage");
export const GstSettingsPage = lazyNamed(billing, "GstSettingsPage");
export const NumberPoliciesPage = lazyNamed(billing, "NumberPoliciesPage");
export const TipsPage = lazyNamed(billing, "TipsPage");
export const DayCloseSettingsPage = lazyNamed(billing, "DayCloseSettingsPage");

/* ------------------------------------------------------------------ *
 * Kitchen and printing
 * ------------------------------------------------------------------ */
const kitchen = () => import("../kitchen");
export const KitchenStationsPage = lazyNamed(kitchen, "KitchenStationsPage");
export const PrintJobsPage = lazyNamed(kitchen, "PrintJobsPage");
export const PrintTemplatesPage = lazyNamed(kitchen, "PrintTemplatesPage");
export const KdsSettingsPage = lazyNamed(kitchen, "KdsSettingsPage");
export const PrepStagesPage = lazyNamed(kitchen, "PrepStagesPage");
export const KitchenMessagesPage = lazyNamed(kitchen, "KitchenMessagesPage");
export const LabelDesignerPage = lazyNamed(kitchen, "LabelDesignerPage");
export const LabelPrintPage = lazyNamed(kitchen, "LabelPrintPage");
export const PrintersManagerPage = lazy(() => import("./PrintersManagerPage"));

/* Inventory is served via the lean core views (/dashboard/inventory). */

/* ------------------------------------------------------------------ *
 * Dining and delivery
 * ------------------------------------------------------------------ */
const dining = () => import("../dining");
export const FloorsPage = lazyNamed(dining, "FloorsPage");
export const FloorPlanPage = lazyNamed(dining, "FloorPlanPage");
export const TableMapPage = lazyNamed(dining, "TableMapPage");
export const WaitlistPage = lazyNamed(dining, "WaitlistPage");
export const LoyaltyPage = lazyNamed(dining, "LoyaltyPage");
export const LoyaltyMembersPage = lazyNamed(dining, "LoyaltyMembersPage");
export const GiftCardsPage = lazyNamed(dining, "GiftCardsPage");
export const DeliveryBoardPage = lazyNamed(dining, "DeliveryBoardPage");
export const DeliveryZonesPage = lazyNamed(dining, "DeliveryZonesPage");
export const CouriersPage = lazyNamed(dining, "CouriersPage");
export const PublicReservationPage = lazyNamed(dining, "PublicReservationPage");
export const PublicBookingPage = lazyNamed(dining, "PublicBookingPage");
export const DeliveryBannersPage = lazyNamed(dining, "DeliveryBannersPage");

/* ------------------------------------------------------------------ *
 * Analytics
 * ------------------------------------------------------------------ */
const analytics = () => import("../analytics");
export const NotificationsPage = lazyNamed(analytics, "NotificationsPage");
export const NotificationTemplatesPage = lazyNamed(analytics, "NotificationTemplatesPage");
export const OpsHealthPage = lazyNamed(analytics, "OpsHealthPage");

/* ------------------------------------------------------------------ *
 * Guest (public)
 * ------------------------------------------------------------------ */
const guest = () => import("../guest");
export const GuestOrderStatusPage = lazyNamed(guest, "GuestOrderStatusPage");
export const GuestOrderHistoryPage = lazyNamed(guest, "GuestOrderHistoryPage");
export const GuestCheckoutPage = lazyNamed(guest, "GuestCheckoutPage");
export const GuestCallWaiterPage = lazyNamed(guest, "GuestCallWaiterPage");

/* ------------------------------------------------------------------ *
 * Payments & communications (Razorpay + POS profiles)
 * ------------------------------------------------------------------ */
const payments = () => import("../payments");
export const GatewaysPage = lazyNamed(payments, "GatewaysPage");
export const PosProfilesPage = lazyNamed(payments, "PosProfilesPage");
export const PaymentMethodDiscountsPage = lazyNamed(payments, "PaymentMethodDiscountsPage");
export const EmailSettingsPage = lazyNamed(payments, "EmailSettingsPage");

/* ------------------------------------------------------------------ *
 * Data operations (wave 2, B5)
 * ------------------------------------------------------------------ */
const dataops = () => import("../dataops");
export const ImportPage = lazyNamed(dataops, "ImportPage");
export const ImportMappingPage = lazyNamed(dataops, "ImportMappingPage");
export const ImportReviewPage = lazyNamed(dataops, "ImportReviewPage");
export const ImportJobsPage = lazyNamed(dataops, "ImportJobsPage");
export const ExportPage = lazyNamed(dataops, "ExportPage");
export const FileManagerPage = lazyNamed(dataops, "FileManagerPage");
export const TenantDataPage = lazyNamed(dataops, "TenantDataPage");

/* ------------------------------------------------------------------ *
 * Platform (wave 2, B8)
 * ------------------------------------------------------------------ */
const platform = () => import("../platform");
export const SetupWizardPage = lazyNamed(platform, "SetupWizardPage");
export const StorageUsagePage = lazyNamed(platform, "StorageUsagePage");
export const SupportPage = lazyNamed(platform, "SupportPage");
export const SupportAccessPage = lazyNamed(platform, "SupportAccessPage");
export const SecurityAlertsPage = lazyNamed(platform, "SecurityAlertsPage");
export const ClientErrorsPage = lazyNamed(platform, "ClientErrorsPage");
export const TwoFactorPage = lazyNamed(platform, "TwoFactorPage");
export const AccountSwitcher = lazyNamed(platform, "AccountSwitcher");
export const CustomizerPage = lazyNamed(platform, "CustomizerPage");

/* ------------------------------------------------------------------ *
 * Channels: menus, kiosk, takeaway
 * ------------------------------------------------------------------ */
const channels = () => import("../channels");
export const MenusPage = lazyNamed(channels, "MenusPage");
export const MenuItemsMapPage = lazyNamed(channels, "MenuItemsMapPage");
export const KioskSettingsPage = lazyNamed(channels, "KioskSettingsPage");
export const TakeawayBoardPage = lazyNamed(channels, "TakeawayBoardPage");

/* ------------------------------------------------------------------ *
 * Offline & sync
 * ------------------------------------------------------------------ */
const offline = () => import("../offline");
export const SyncStatusPage = lazyNamed(offline, "SyncStatusPage");
export const OfflineSalesPage = lazyNamed(offline, "OfflineSalesPage");
export const ConflictQueuePage = lazyNamed(offline, "ConflictQueuePage");

/* ------------------------------------------------------------------ *
 * AI (wave 2, B4)
 * ------------------------------------------------------------------ */
const ai = () => import("../ai");
export const AiAssistantPage = lazyNamed(ai, "AiAssistantPage");
export const AiReportPage = lazyNamed(ai, "AiReportPage");
export const AiImportPage = lazyNamed(ai, "AiImportPage");
export const AiRecipeImportPage = lazyNamed(ai, "AiRecipeImportPage");
export const AiProposalsPage = lazyNamed(ai, "AiProposalsPage");
export const AiUsagePage = lazyNamed(ai, "AiUsagePage");
export const AiWarningsPage = lazyNamed(ai, "AiWarningsPage");

/* ------------------------------------------------------------------ *
 * Full-screen service modes (waiter tablet, guest kiosk)
 * ------------------------------------------------------------------ */
export const WaiterPage = lazy(() => import("../../WaiterPage"));
export const KioskPage = lazy(() => import("../../KioskPage"));
