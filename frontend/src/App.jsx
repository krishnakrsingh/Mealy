import React, { Suspense, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { IconLoader2 } from "@tabler/icons-react";
import PrivateRoute from "./helpers/PrivateRoute";
import LoginPage from "./views/LoginPage";
import DashboardLayout from "./views/DashboardLayout";
const DashboardPage = React.lazy(() => import("./views/DashboardPage"));
const POSPage = React.lazy(() => import("./views/POSPage"));
const OrdersPage = React.lazy(() => import("./views/OrdersPage"));
const KitchenPage = React.lazy(() => import("./views/KitchenPage"));
/* -------------------------------------------------------------------------
 * Legacy dashboard screens — loaded on demand like the feature areas, so
 * the main chunk stays small and the POS starts fast. Each is wrapped in
 * `withSuspense` at its Route, keeping the same fallback UX.
 * ---------------------------------------------------------------------- */
const ReservationPage = React.lazy(() => import("./views/ReservationPage"));
const CustomersPage = React.lazy(() => import("./views/CustomersPage"));
const InvoicesPage = React.lazy(() => import("./views/InvoicesPage"));
const UsersPage = React.lazy(() => import("./views/UsersPage"));
const ReportsPage = React.lazy(() => import("./views/ReportsPage"));
/* Settings shell + every SettingsViews child is a separate chunk; only
 * the shell's settings navbar stays eager-free until `/settings` opens. */
const SettingsPage = React.lazy(() => import("./views/SettingsPage"));
const SettingDetailsPage = React.lazy(() => import("./views/SettingsViews/SettingDetailsPage"));
const PrintSettingsPage = React.lazy(() => import("./views/SettingsViews/PrintSettingsPage"));
const TablesSettingsPage = React.lazy(() => import("./views/SettingsViews/TableSettingsPage"));
const MenuItemsSettingsPage = React.lazy(() => import("./views/SettingsViews/MenuItemsSettingsPage"));
const TaxSetupPage = React.lazy(() => import("./views/SettingsViews/TaxSetupPage"));
const PaymentTypesPage = React.lazy(() => import("./views/SettingsViews/PaymentTypesPage"));
const DevicesPage = React.lazy(() => import("./views/SettingsViews/DevicesPage"));
const ContactSupport = React.lazy(() => import("./views/SettingsViews/ContactSupportPage"));
const CategoriesPage = React.lazy(() => import("./views/SettingsViews/CategoriesPage"));
const MenuItemViewPage = React.lazy(() => import("./views/SettingsViews/MenuItemViewPage"));
import { NavbarContext } from "./contexts/NavbarContext";
import { getIsNavbarCollapsed } from "./helpers/NavbarSettings";
import PrintReceiptPage from "./views/PrintReceiptPage";
import PrintTokenPage from "./views/PrintTokenPage";
import NoAccessPage from "./views/NoAccessPage";
import NotFoundPage from "./views/NotFoundPage";
import ProfilePage from "./views/ProfilePage";
import { PERMISSIONS } from "./config/permissions";
import { hasPermission } from "./helpers/permissionHelper";
import ScopeProtectedRoute from "./helpers/ScopeProtectedRoute";
import { getDefaultDashboardRoute } from "./helpers/routeHelper";
import { getUserDetailsInLocalStorage } from "./helpers/UserDetails";
import { Navigate, useParams } from "react-router-dom";
import { SocketProvider } from "./contexts/SocketContext";
import RegistrationPage from "./views/RegistrationPage";
import ForgotPasswordPage from "./views/ForgotPasswordPage";
import InActiveSubscriptionPage from "./views/InActiveSubscriptionPage";
import PaymentSuccessPage from "./views/PaymentSuccessPage";
import PaymentCancelledPage from "./views/PaymentCancelledPage";
import ResetPasswordPage from "./views/ResetPasswordPage";
import QRMenuPage from "./views/QRMenuPage";
import TakeawayOrderPage from "./views/TakeawayOrderPage";
import SuperAdminProtectedRoute from "./helpers/SuperAdminProtectedRoute";
import SuperAdminLoginPage from "./views/SuperAdmin/LoginPage";
import SuperAdminDashboardLayout from "./views/SuperAdmin/SuperAdminDashboardLayout";
/* SuperAdmin screens (largest legacy subtree) are split out of the main
 * chunk — only the login page and the layout shell stay eager. */
const SuperAdminDashboardPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminDashboardPage"));
const SuperAdminContactSupportPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminContactSupportPage"));
const SuperAdminTenantsPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminTenantsPage"));
const SuperAdminReportsPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminReportsPage"));
const SuperAdminTenantSubscriptionHistoryPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminTenantSubscriptionHistoryPage"));
import CartPage from "./views/CartPage";
import OrderSuccessPage from "./views/OrderSuccessPage";
import OrderFailedPage from "./views/OrderFailedPage";
import CustomersImportPage from "./views/CustomersImportPage";
import FeedbackCollectPage from "./views/FeedbackCollectPage";
import FeedbackCollectSuccessPage from "./views/FeedbackCollectSuccessPage";
import FeedbackPage from "./views/FeedbackPage";
import LanguagePage from "./views/LanguagePage";
/* Inventory screens (largest legacy ops subtree after SuperAdmin) are split
 * out of the main chunk — only loaded when an inventory route opens. */
const InventoryPage = React.lazy(() => import("./views/InventoryPage"));
const InventoryLogsPage = React.lazy(() => import("./views/InventoryLogsPage"));
const InventoryDashboardPage = React.lazy(() => import("./views/InventoryDashboard"));
import { ThemeProvider } from "./contexts/ThemeContext";
import MyToaster from "./components/MyToaster";
const SuperAdminPlansPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminPlansPage"));
const SuperAdminPlanDetails = React.lazy(() => import("./views/SuperAdmin/SuperAdminPlanDetails"));
const SuperAdminPaymentGatewaysPage = React.lazy(() => import("./views/SuperAdmin/SuperAdminPaymentGatewaysPage"));
import RefreshPage from "./views/RefreshPage";
import { TenantCurrencyProvider } from "./helpers/TenantCurrencyProvider";
import { FEATURE_ROUTES } from "./config/featureRoutes";

/* -------------------------------------------------------------------------
 * Feature areas â€” every screen is mounted from the index of its area.
 *
 * The screens are loaded on demand: the POS must start fast and none of the
 * feature screens is needed for the first paint.
 * ---------------------------------------------------------------------- */
import {
  OutletsPage,
  RolesPage,
  FeatureFlagsPage,
  StaffInvitesPage,
  AuditLogPage,
  DiscountsPage,
  CouponsPage,
  PaymentMethodsPage,
  CashSessionPage,
  ShiftPage,
  DayClosePage,
  SplitBillPage,
  RefundsPage,
  GstSettingsPage,
  NumberPoliciesPage,
  TipsPage,
  CoversPage,
  DayCloseSettingsPage,
  KitchenStationsPage,
  PrintJobsPage,
  PrintTemplatesPage,
  KdsSettingsPage,
  PrepStagesPage,
  KitchenMessagesPage,
  LabelDesignerPage,
  LabelPrintPage,
  PrintersManagerPage,
  SuppliersPage,
  PurchaseOrdersPage,
  PurchaseOrderDetailPage,
  GoodsReceiptPage,
  StockTransfersPage,
  LocationsPage,
  WastagePage,
  StockCountPage,
  RecipeCostPage,
  ReorderPage,
  SerialNumbersPage,
  ProductionPage,
  BuffetPage,
  BarCountPage,
  KegsPage,
  LiquorRegisterPage,
  RequisitionsPage,
  QuotationsPage,
  QuotationComparePage,
  CentralKitchenPage,
  EmployeesPage,
  EmployeeDetailPage,
  DepartmentsPage,
  AttendancePage,
  RosterPage,
  HolidaysPage,
  LeavePage,
  LeaveTypesPage,
  PayProfilesPage,
  PayrollRunsPage,
  PayrollRunDetailPage,
  LabourCostPage,
  TipDistributionPage,
  CommissionsPage,
  ContractsPage,
  ContractTemplatesPage,
  FloorsPage,
  FloorPlanPage,
  TableMapPage,
  WaitlistPage,
  LoyaltyPage,
  LoyaltyMembersPage,
  GiftCardsPage,
  DeliveryBoardPage,
  DeliveryZonesPage,
  CouriersPage,
  PublicReservationPage,
  PublicBookingPage,
  TokenBoardPage,
  QrSheetPage,
  MarketplacePage,
  DeliveryBannersPage,
  NotificationsPage,
  NotificationTemplatesPage,
  CampaignsPage,
  ReportSubscriptionsPage,
  OpsHealthPage,
  IntegrationsPage,
  GuestOrderStatusPage,
  GuestOrderHistoryPage,
  GuestCheckoutPage,
  /* --- accounting (B1) --- */
  ChartOfAccountsPage,
  JournalEntriesPage,
  JournalEntryPage,
  TrialBalancePage,
  ProfitLossPage,
  BalanceSheetPage,
  CashFlowPage,
  AgedReceivablesPage,
  AgedPayablesPage,
  PaymentEntriesPage,
  BankAccountsPage,
  BankReconciliationPage,
  BudgetsPage,
  FiscalYearsPage,
  PeriodClosingPage,
  ExpensesPage,
  AccountingAuditPage,
  AccountMappingPage,
  /* --- payments & comms (B2) --- */
  GatewaysPage,
  PosProfilesPage,
  PaymentMethodDiscountsPage,
  EmailTemplatesPage,
  EmailSettingsPage,
  SocialPostsPage,
  SocialIntegrationsPage,
  /* --- data ops (B5) --- */
  ImportPage,
  ImportJobsPage,
  ExportPage,
  FileManagerPage,
  TenantDataPage,
  /* --- platform (B8) --- */
  SetupWizardPage,
  StorageUsagePage,
  SupportPage,
  SupportAccessPage,
  AnnouncementsPage,
  AgencyPage,
  SecurityAlertsPage,
  ClientErrorsPage,
  TwoFactorPage,
  AccountSwitcher,
  CustomizerPage,
  /* --- channels (B7) --- */
  MenusPage,
  MenuItemsMapPage,
  BrandingPage,
  KioskSettingsPage,
  TakeawayBoardPage,
  /* --- offline (B3) --- */
  SyncStatusPage,
  OfflineSalesPage,
  ConflictQueuePage,
  /* --- customer portal (B6) --- */
  CustomerLoginPage,
  CustomerRegisterPage,
  CustomerVerifyPage,
  CustomerPortalPage,
  CustomerOrdersPage,
  CustomerProfilePage,
  CustomerLoyaltyPage,
  CustomerGiftCardsPage,
  CustomerDisplayPage,
  /* --- AI (B4) --- */
  AiAssistantPage,
  AiReportPage,
  AiImportPage,
  AiRecipeImportPage,
  AiProposalsPage,
  AiUsagePage,
  AiWarningsPage,
  WaiterPage,
  KioskPage,
} from "./views/features/ui/lazyAreas";
import {
  GuestCallWaiterRoute,
  PublicBookingRoute,
  PublicReservationRoute,
} from "./views/features/ui/PublicRoutes";

/**
 * The placeholder shown while a screen is being downloaded.
 */
const RouteFallback = () => (
  <div
    role="status"
    aria-live="polite"
    className="flex min-h-[40vh] w-full flex-col items-center justify-center gap-3 text-restro-text"
  >
    <IconLoader2 className="animate-spin text-restro-green" size={36} stroke={1.5} />
    <span className="text-sm">Loadingâ€¦</span>
  </div>
);

/**
 * Wrap a screen into a suspense boundary, so that a lazily loaded screen
 * never breaks the layout while it is being downloaded.
 *
 * @param {React.ReactNode} children
 */
const withSuspense = (children) => (
  <Suspense fallback={<RouteFallback />}>{children}</Suspense>
);

/**
 * A route that is protected by a set of scopes.
 *
 * @param {string[]} scopes
 * @param {React.ReactNode} children
 */
const scoped = (scopes, children) => (
  <ScopeProtectedRoute scopes={scopes}>{withSuspense(children)}</ScopeProtectedRoute>
);

/**
 * Relative path of a FEATURE_ROUTES dashboard entry, for use inside the
 * nested `/dashboard` route. FEATURE_ROUTES stays the single source of
 * truth for absolute paths; this only strips the `/dashboard` prefix.
 *
 * @param {string} absolute
 * @returns {string}
 */
const dash = (absolute) => absolute.replace(/^\/dashboard\/?/, "");

/* A kiosk is identified by its public code. Without it the screen can only
 * show "Kiosk unavailable"; /kiosk/:code makes the link from kiosk settings
 * usable and keeps /kiosk (with ?code=) working too. */
const KioskRoute = () => {
  const { code } = useParams();
  return withSuspense(<KioskPage code={code || null} />);
};

const DashboardIndexRoute = () => {
  const user = getUserDetailsInLocalStorage();
  // Always route through the target's own guard. Rendering DashboardPage
  // here bypassed /dashboard/home's DASHBOARD_VIEW check and produced an
  // API 403 for reports/accounting-only users.
  return <Navigate to={getDefaultDashboardRoute(user)} replace />;
};

export default function App() {
  const [isNavbarCollapsed, setIsNavbarCollapsed] = useState(
    getIsNavbarCollapsed()
  );

  return (
    <SocketProvider>
    <ThemeProvider>
    <NavbarContext.Provider value={[isNavbarCollapsed, setIsNavbarCollapsed]}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LoginPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegistrationPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/print-receipt" element={<PrivateRoute><PrintReceiptPage /></PrivateRoute>} />
          <Route path="/print-token" element={<PrivateRoute><PrintTokenPage /></PrivateRoute>} />
          <Route path="/no-access" element={<NoAccessPage />} />
          <Route path="/success" element={<PaymentSuccessPage />} />
          <Route path="/cancelled-payment" element={<PaymentCancelledPage />} />
          <Route path="/refresh" element={<RefreshPage/>} />

          <Route path="/dashboard/inactive-subscription" element={<InActiveSubscriptionPage />} />

          {/* ----------------------------------------------------------------
           * Public â€” guest (QR) routes
           * -------------------------------------------------------------- */}
          <Route path={FEATURE_ROUTES.public.menu} element={<QRMenuPage />} />
          <Route path={FEATURE_ROUTES.public.cart} element={<CartPage />} />
          <Route path={FEATURE_ROUTES.public.takeaway} element={<TakeawayOrderPage />} />
          <Route path={FEATURE_ROUTES.public.takeawayCart} element={<CartPage />} />
          <Route path="/m/order-success" element={<OrderSuccessPage />} />
          <Route path="/m/order-failed" element={<OrderFailedPage />} />

          {/* public staff terminal links (the login page links to /waiter) */}
          <Route path="/waiter" element={withSuspense(<WaiterPage />)} />
          <Route path="/kiosk" element={withSuspense(<KioskPage />)} />
          <Route path="/kiosk/:code" element={<KioskRoute />} />

          <Route path="/m/:qrcode/feedback" element={<FeedbackCollectPage />} />
          <Route path="/m/:qrcode/feedback/success" element={<FeedbackCollectSuccessPage />} />

          {/* guest order tracking, calling the waiter and self order checkout */}
          <Route path={FEATURE_ROUTES.public.orderStatus} element={withSuspense(<GuestOrderStatusPage />)} />
          <Route path={FEATURE_ROUTES.public.orderHistory} element={withSuspense(<GuestOrderHistoryPage />)} />
          <Route path={FEATURE_ROUTES.public.callWaiter} element={withSuspense(<GuestCallWaiterRoute />)} />
          <Route path={FEATURE_ROUTES.public.checkout} element={withSuspense(<GuestCheckoutPage />)} />

          {/* public booking and reservation (guest facing links) */}
          <Route path={FEATURE_ROUTES.public.booking} element={withSuspense(<PublicBookingRoute />)} />
          <Route path={FEATURE_ROUTES.public.bookingIndex} element={withSuspense(<PublicBookingPage />)} />
          <Route path={FEATURE_ROUTES.public.reservation} element={withSuspense(<PublicReservationRoute />)} />
          <Route path={FEATURE_ROUTES.public.reservationIndex} element={withSuspense(<PublicReservationPage />)} />
{/* --- Customer portal & display (B6) --- */}
<Route path="/portal" element={withSuspense(<CustomerPortalPage />)} />
<Route path="/portal/login" element={withSuspense(<CustomerLoginPage />)} />
<Route path="/portal/register" element={withSuspense(<CustomerRegisterPage />)} />
<Route path="/portal/verify" element={withSuspense(<CustomerVerifyPage />)} />
<Route path="/portal/orders" element={withSuspense(<CustomerOrdersPage />)} />
<Route path="/portal/profile" element={withSuspense(<CustomerProfilePage />)} />
<Route path="/portal/loyalty" element={withSuspense(<CustomerLoyaltyPage />)} />
<Route path="/portal/gift-cards" element={withSuspense(<CustomerGiftCardsPage />)} />
<Route path="/display/:outletId" element={withSuspense(<CustomerDisplayPage />)} />
<Route path="/display/:outletId/now-serving" element={withSuspense(<CustomerDisplayPage nowServing />)} />

          {/* app routes */}
          <Route
            path="/dashboard"
            element={
              <PrivateRoute>
                <TenantCurrencyProvider>
                  <DashboardLayout />
                </TenantCurrencyProvider>
              </PrivateRoute>
            }
          >
            <Route
              path=""
              element={<DashboardIndexRoute />}
            />
            <Route
              path="home"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.DASHBOARD_VIEW]}>
                  {withSuspense(<DashboardPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route path="profile" element={<ProfilePage />} />

            <Route
              path="pos"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.POS_ACCESS]}>
                  {withSuspense(<POSPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route path="waiter" element={scoped([PERMISSIONS.POS_ACCESS], <WaiterPage />)} />
            <Route path="kiosk" element={scoped([PERMISSIONS.POS_ACCESS], <KioskPage />)} />
            <Route
              path="orders"
              element={
                <ScopeProtectedRoute
                  scopes={[
                    PERMISSIONS.POS_ACCESS,
                    PERMISSIONS.ORDERS_VIEW,
                    PERMISSIONS.ORDERS_VIEW,
                    PERMISSIONS.ORDERS_VIEW,
                  ]}
                >
                  {withSuspense(<OrdersPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="kitchen"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_DISPLAY_MANAGE]}>
                  {withSuspense(<KitchenPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="reservation"
              element={
                <ScopeProtectedRoute
                  scopes={[
                    PERMISSIONS.RESERVATIONS_VIEW,
                    PERMISSIONS.RESERVATIONS_VIEW,
                    PERMISSIONS.RESERVATIONS_MANAGE,
                  ]}
                >
                  {withSuspense(<ReservationPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="customers"
              element={
                <ScopeProtectedRoute
                  scopes={[
                    PERMISSIONS.CUSTOMERS_VIEW,
                    PERMISSIONS.CUSTOMERS_VIEW,
                    PERMISSIONS.CUSTOMERS_UPDATE,
                  ]}
                >
                  {withSuspense(<CustomersPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="customers/import"
              element={
                <ScopeProtectedRoute
                  scopes={[
                    PERMISSIONS.CUSTOMERS_VIEW,
                    PERMISSIONS.CUSTOMERS_VIEW,
                    PERMISSIONS.CUSTOMERS_UPDATE,
                  ]}
                >
                  <CustomersImportPage />
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="invoices"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.BILLING_VIEW]}>
                  {withSuspense(<InvoicesPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="inventory"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.INVENTORY_VIEW]}>
                  {withSuspense(<InventoryPage/>)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="inventory/dashboard"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.INVENTORY_VIEW]}>
                  {withSuspense(<InventoryDashboardPage/>)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="inventory/stock-movements"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.INVENTORY_VIEW]}>
                  {withSuspense(<InventoryLogsPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route path="users" element={<ScopeProtectedRoute scopes={[PERMISSIONS.STAFF_VIEW]}>{withSuspense(<UsersPage />)}</ScopeProtectedRoute>} />
            <Route
              path="reports"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.REPORTS_VIEW]}>
                  {withSuspense(<ReportsPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="reports/:reportId"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.REPORTS_VIEW]}>
                  {withSuspense(<ReportsPage />)}
                </ScopeProtectedRoute>
              }
            />

            <Route
              path="feedbacks"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.FEEDBACK_VIEW]}>
                  <FeedbackPage />
                </ScopeProtectedRoute>
              }
            />

            <Route path="devices" element={withSuspense(<DevicesPage />)} />
            <Route path="contact-support" element={withSuspense(<ContactSupport />)} />
            <Route path="language" element={<LanguagePage />} />

            {/* ----------------------------------------------------------------
             * Core platform
             * -------------------------------------------------------------- */}
            <Route path="outlets" element={scoped([PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_VIEW], <OutletsPage />)} />
            <Route path="roles" element={scoped([PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_ROLES_MANAGE], <RolesPage />)} />
            <Route path="feature-flags" element={scoped([PERMISSIONS.SETTINGS_FEATURE_FLAGS], <FeatureFlagsPage />)} />
            <Route path="staff-invites" element={scoped([PERMISSIONS.STAFF_INVITE, PERMISSIONS.STAFF_CREATE], <StaffInvitesPage />)} />
            <Route path="audit-log" element={scoped([PERMISSIONS.SETTINGS_AUDIT, PERMISSIONS.REPORTS_VIEW], <AuditLogPage />)} />

            {/* ----------------------------------------------------------------
             * Billing, discounts and payments
             * -------------------------------------------------------------- */}
            <Route path="billing/discounts" element={scoped([PERMISSIONS.BILLING_DISCOUNTS_MANAGE], <DiscountsPage />)} />
            <Route path="billing/coupons" element={scoped([PERMISSIONS.BILLING_DISCOUNTS_MANAGE], <CouponsPage />)} />
            <Route path="billing/payment-methods" element={scoped([PERMISSIONS.SETTINGS_VIEW], <PaymentMethodsPage />)} />
            <Route path="billing/cash-session" element={scoped([PERMISSIONS.FINANCE_CASH_SESSION_VIEW, PERMISSIONS.POS_CASH_SESSION_MANAGE], <CashSessionPage />)} />
            <Route path="billing/shifts" element={scoped([PERMISSIONS.STAFF_SHIFTS_MANAGE, PERMISSIONS.POS_SHIFT_CLOSE], <ShiftPage />)} />
            <Route path="billing/day-close" element={scoped([PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE], <DayClosePage />)} />
            <Route path="billing/split-bill" element={scoped([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW], <SplitBillPage />)} />
            <Route path="billing/refunds" element={scoped([PERMISSIONS.BILLING_REFUNDS_MANAGE], <RefundsPage />)} />
            <Route path="billing/tips" element={scoped([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW], <TipsPage />)} />
            <Route path="billing/gst" element={scoped([PERMISSIONS.SETTINGS_VIEW], <GstSettingsPage />)} />
            <Route path="billing/number-policies" element={scoped([PERMISSIONS.SETTINGS_VIEW], <NumberPoliciesPage />)} />
            <Route path="billing/covers" element={scoped([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW], <CoversPage />)} />
            <Route path="billing/day-close-settings" element={scoped([PERMISSIONS.SETTINGS_VIEW], <DayCloseSettingsPage />)} />

            {/* ----------------------------------------------------------------
             * Kitchen, KDS and printing
             * -------------------------------------------------------------- */}
            <Route path="kitchen/stations" element={scoped([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_DISPLAY_MANAGE], <KitchenStationsPage />)} />
            <Route path="kitchen/print-jobs" element={scoped([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW], <PrintJobsPage />)} />
            <Route path="kitchen/print-templates" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.KITCHEN_VIEW], <PrintTemplatesPage />)} />
            <Route path="kitchen/kds-settings" element={scoped([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.SETTINGS_VIEW], <KdsSettingsPage />)} />
            <Route path="kitchen/printers" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.KITCHEN_VIEW], <PrintersManagerPage />)} />
            <Route path="kitchen/prep-stages" element={scoped([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.SETTINGS_VIEW], <PrepStagesPage />)} />
            <Route path="kitchen/messages" element={scoped([PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS], <KitchenMessagesPage />)} />
            <Route path="kitchen/label-designer" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.INVENTORY_VIEW], <LabelDesignerPage />)} />
            <Route path="kitchen/label-print" element={scoped([PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.SETTINGS_VIEW], <LabelPrintPage />)} />

            {/* ----------------------------------------------------------------
             * Inventory and procurement
             * -------------------------------------------------------------- */}
            <Route path="inventory/suppliers" element={scoped([PERMISSIONS.INVENTORY_VIEW], <SuppliersPage />)} />
            <Route path="inventory/purchase-orders" element={scoped([PERMISSIONS.INVENTORY_VIEW], <PurchaseOrdersPage />)} />
            <Route path="inventory/purchase-orders/:id" element={scoped([PERMISSIONS.INVENTORY_VIEW], <PurchaseOrderDetailPage />)} />
            <Route path="inventory/goods-receipt/:id" element={scoped([PERMISSIONS.INVENTORY_VIEW], <GoodsReceiptPage />)} />
            <Route path="inventory/stock-transfers" element={scoped([PERMISSIONS.INVENTORY_VIEW], <StockTransfersPage />)} />
            <Route path="inventory/locations" element={scoped([PERMISSIONS.INVENTORY_VIEW], <LocationsPage />)} />
            <Route path="inventory/wastage" element={scoped([PERMISSIONS.INVENTORY_VIEW], <WastagePage />)} />
            <Route path="inventory/stock-counts" element={scoped([PERMISSIONS.INVENTORY_VIEW], <StockCountPage />)} />
            <Route path="inventory/recipe-cost" element={scoped([PERMISSIONS.INVENTORY_VIEW], <RecipeCostPage />)} />
            <Route path="inventory/reorder" element={scoped([PERMISSIONS.INVENTORY_VIEW], <ReorderPage />)} />
            <Route path="inventory/serials" element={scoped([PERMISSIONS.INVENTORY_VIEW], <SerialNumbersPage />)} />
            <Route path="inventory/production" element={scoped([PERMISSIONS.INVENTORY_VIEW], <ProductionPage />)} />
            <Route path="inventory/buffet" element={scoped([PERMISSIONS.INVENTORY_VIEW], <BuffetPage />)} />
            <Route path="inventory/bar-count" element={scoped([PERMISSIONS.INVENTORY_VIEW], <BarCountPage />)} />
            <Route path="inventory/kegs" element={scoped([PERMISSIONS.INVENTORY_VIEW], <KegsPage />)} />
            <Route path="inventory/liquor-register" element={scoped([PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.REPORTS_VIEW], <LiquorRegisterPage />)} />
            <Route path="inventory/requisitions" element={scoped([PERMISSIONS.INVENTORY_VIEW], <RequisitionsPage />)} />
            <Route path="inventory/quotations" element={scoped([PERMISSIONS.INVENTORY_VIEW], <QuotationsPage />)} />
            <Route path="inventory/quotation-compare" element={scoped([PERMISSIONS.INVENTORY_VIEW], <QuotationComparePage />)} />
            <Route path="inventory/central-kitchen" element={scoped([PERMISSIONS.INVENTORY_VIEW], <CentralKitchenPage />)} />

            {/* ----------------------------------------------------------------
             * Workforce
             * -------------------------------------------------------------- */}
            <Route path="workforce/employees" element={scoped([PERMISSIONS.STAFF_VIEW], <EmployeesPage />)} />
            <Route path="workforce/employees/:id" element={scoped([PERMISSIONS.STAFF_VIEW], <EmployeeDetailPage />)} />
            <Route path="workforce/departments" element={scoped([PERMISSIONS.SETTINGS_VIEW], <DepartmentsPage />)} />
            <Route path="workforce/attendance" element={scoped([PERMISSIONS.STAFF_ATTENDANCE_VIEW, PERMISSIONS.STAFF_ATTENDANCE_MANAGE], <AttendancePage />)} />
            <Route path="workforce/roster" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <RosterPage />)} />
            <Route path="workforce/holidays" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <HolidaysPage />)} />
            <Route path="workforce/leave" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <LeavePage />)} />
            <Route path="workforce/leave-types" element={scoped([PERMISSIONS.SETTINGS_VIEW], <LeaveTypesPage />)} />
            <Route path="workforce/pay-profiles" element={scoped([PERMISSIONS.SETTINGS_VIEW], <PayProfilesPage />)} />
            <Route path="workforce/payroll" element={scoped([PERMISSIONS.STAFF_PAYROLL_VIEW, PERMISSIONS.STAFF_PAYROLL_MANAGE], <PayrollRunsPage />)} />
            <Route path="workforce/payroll/:id" element={scoped([PERMISSIONS.STAFF_PAYROLL_VIEW, PERMISSIONS.STAFF_PAYROLL_MANAGE], <PayrollRunDetailPage />)} />
            <Route path="workforce/labour-cost" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <LabourCostPage />)} />
            <Route path="workforce/tip-distribution" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <TipDistributionPage />)} />
            <Route path="workforce/commissions" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <CommissionsPage />)} />
            <Route path="workforce/contracts" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <ContractsPage />)} />
            <Route path="workforce/contract-templates" element={scoped([PERMISSIONS.SETTINGS_VIEW], <ContractTemplatesPage />)} />

            {/* ----------------------------------------------------------------
             * Dining
             * -------------------------------------------------------------- */}
            <Route path="dining/floors" element={scoped([PERMISSIONS.SETTINGS_VIEW], <FloorsPage />)} />
            <Route path="dining/floor-plan" element={scoped([PERMISSIONS.SETTINGS_VIEW], <FloorPlanPage />)} />
            <Route path="dining/table-map" element={scoped([PERMISSIONS.SETTINGS_VIEW], <TableMapPage />)} />
            <Route path="dining/waitlist" element={scoped([PERMISSIONS.RESERVATIONS_VIEW, PERMISSIONS.RESERVATIONS_MANAGE], <WaitlistPage />)} />
            <Route path="dining/loyalty" element={scoped([PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.CUSTOMERS_VIEW], <LoyaltyPage />)} />
            <Route path="dining/loyalty/members" element={scoped([PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.CUSTOMERS_VIEW], <LoyaltyMembersPage />)} />
            <Route path="dining/gift-cards" element={scoped([PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.POS_ACCESS], <GiftCardsPage />)} />
            <Route path="dining/token-board" element={scoped([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS], <TokenBoardPage />)} />
            <Route path="dining/qr-sheet" element={scoped([PERMISSIONS.SETTINGS_VIEW], <QrSheetPage />)} />

            {/* delivery */}
            <Route path="delivery/board" element={scoped([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW], <DeliveryBoardPage />)} />
            <Route path="delivery/zones" element={scoped([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW], <DeliveryZonesPage />)} />
            <Route path="delivery/couriers" element={scoped([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW], <CouriersPage />)} />
            <Route path="delivery/marketplace" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW], <MarketplacePage />)} />
            <Route path="delivery/banners" element={scoped([PERMISSIONS.SETTINGS_VIEW], <DeliveryBannersPage />)} />

            {/* ----------------------------------------------------------------
             * Analytics and automation
             * -------------------------------------------------------------- */}
            <Route path="analytics/notifications" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <NotificationsPage />)} />
            <Route path="analytics/notification-templates" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <NotificationTemplatesPage />)} />
            <Route path="analytics/campaigns" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.CUSTOMERS_VIEW], <CampaignsPage />)} />
            <Route path="analytics/report-subscriptions" element={scoped([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW], <ReportSubscriptionsPage />)} />
            <Route path="analytics/ops-health" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW], <OpsHealthPage />)} />
            <Route path="analytics/integrations" element={scoped([PERMISSIONS.SETTINGS_VIEW], <IntegrationsPage />)} />
{/* --- Accounting (B1) — paths from FEATURE_ROUTES (single source) --- */}
<Route path={dash(FEATURE_ROUTES.accounting.chartOfAccounts)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <ChartOfAccountsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.journalEntries)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <JournalEntriesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.journalEntryDetail)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <JournalEntryPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.trialBalance)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <TrialBalancePage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.profitLoss)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <ProfitLossPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.balanceSheet)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <BalanceSheetPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.cashFlow)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <CashFlowPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.agedReceivables)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <AgedReceivablesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.agedPayables)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <AgedPayablesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.paymentEntries)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <PaymentEntriesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.bankAccounts)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <BankAccountsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.bankReconciliation)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <BankReconciliationPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.budgets)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <BudgetsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.fiscalYears)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <FiscalYearsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.periodClosing)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <PeriodClosingPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.expenses)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <ExpensesPage />)} />
            <Route path={dash(FEATURE_ROUTES.accounting.audit)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <AccountingAuditPage />)} />
            <Route path={dash(FEATURE_ROUTES.accounting.accountMapping)} element={scoped([PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE], <AccountMappingPage />)} />
{/* --- Payments & communications (B2) — paths from FEATURE_ROUTES (single source) --- */}
<Route path={dash(FEATURE_ROUTES.payments.gateways)} element={scoped([PERMISSIONS.GATEWAYS_VIEW, PERMISSIONS.GATEWAYS_MANAGE], <GatewaysPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.posProfiles)} element={scoped([PERMISSIONS.SETTINGS_PAYMENT_TYPES, PERMISSIONS.SETTINGS_VIEW], <PosProfilesPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.paymentMethodDiscounts)} element={scoped([PERMISSIONS.SETTINGS_VIEW], <PaymentMethodDiscountsPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.emailTemplates)} element={scoped([PERMISSIONS.SETTINGS_VIEW], <EmailTemplatesPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.emailSettings)} element={scoped([PERMISSIONS.SETTINGS_VIEW], <EmailSettingsPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.socialPosts)} element={scoped([PERMISSIONS.SETTINGS_VIEW], <SocialPostsPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.socialIntegrations)} element={scoped([PERMISSIONS.SETTINGS_VIEW], <SocialIntegrationsPage />)} />
{/* --- Data operations (B5) --- */}
<Route path="dataops/import" element={scoped([PERMISSIONS.SETTINGS_VIEW], <ImportPage />)} />
<Route path="dataops/import-jobs" element={scoped([PERMISSIONS.SETTINGS_VIEW], <ImportJobsPage />)} />
<Route path="dataops/export" element={scoped([PERMISSIONS.SETTINGS_VIEW], <ExportPage />)} />
<Route path="dataops/files" element={scoped([PERMISSIONS.SETTINGS_VIEW], <FileManagerPage />)} />
<Route path="dataops/tenant-data" element={scoped([PERMISSIONS.SETTINGS_VIEW], <TenantDataPage />)} />
{/* --- Platform (B8) --- */}
<Route path="platform/setup-wizard" element={scoped([PERMISSIONS.SETTINGS_VIEW], <SetupWizardPage />)} />
<Route path="platform/storage" element={scoped([PERMISSIONS.SETTINGS_VIEW], <StorageUsagePage />)} />
<Route path="platform/support" element={<SupportPage />} />
<Route path="platform/support-access" element={scoped([PERMISSIONS.SETTINGS_VIEW], <SupportAccessPage />)} />
<Route path="platform/announcements" element={scoped([PERMISSIONS.SETTINGS_VIEW], <AnnouncementsPage />)} />
<Route path="platform/agency" element={scoped([PERMISSIONS.SETTINGS_VIEW], <AgencyPage />)} />
<Route path="platform/security-alerts" element={scoped([PERMISSIONS.SETTINGS_VIEW], <SecurityAlertsPage />)} />
<Route path="platform/client-errors" element={scoped([PERMISSIONS.SETTINGS_VIEW], <ClientErrorsPage />)} />
<Route path="platform/two-factor" element={<TwoFactorPage />} />
<Route path="platform/customizer" element={scoped([PERMISSIONS.SETTINGS_VIEW], <CustomizerPage />)} />
{/* --- Channels (B7) --- */}
<Route path="channels/menus" element={scoped([PERMISSIONS.SETTINGS_VIEW], <MenusPage />)} />
<Route path="channels/menu-items" element={scoped([PERMISSIONS.SETTINGS_VIEW], <MenuItemsMapPage />)} />
<Route path="channels/branding" element={scoped([PERMISSIONS.SETTINGS_VIEW], <BrandingPage />)} />
<Route path="channels/kiosk-settings" element={scoped([PERMISSIONS.SETTINGS_VIEW], <KioskSettingsPage />)} />
<Route path="channels/takeaway" element={scoped([PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS], <TakeawayBoardPage />)} />
{/* --- Offline & sync (B3) --- */}
<Route path="offline/sync-status" element={scoped([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW], <SyncStatusPage />)} />
<Route path="offline/sales" element={scoped([PERMISSIONS.POS_ACCESS], <OfflineSalesPage />)} />
<Route path="offline/conflicts" element={scoped([PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW], <ConflictQueuePage />)} />
{/* --- AI (B4) --- */}
<Route path="ai/assistant" element={scoped([PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW], <AiAssistantPage />)} />
<Route path="ai/import" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.INVENTORY_VIEW], <AiImportPage />)} />
<Route path="ai/recipe-import" element={scoped([PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.INVENTORY_VIEW], <AiRecipeImportPage />)} />
<Route path="ai/proposals" element={scoped([PERMISSIONS.SETTINGS_VIEW], <AiProposalsPage />)} />
<Route path="ai/usage" element={scoped([PERMISSIONS.SETTINGS_VIEW], <AiUsagePage />)} />
<Route path="ai/warnings" element={scoped([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW], <AiWarningsPage />)} />
            <Route path="ai/report" element={scoped([PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW], <AiReportPage />)} />

            <Route
              path="settings"
              element={
                <ScopeProtectedRoute scopes={[PERMISSIONS.SETTINGS_VIEW]}>
                  {withSuspense(<SettingsPage />)}
                </ScopeProtectedRoute>
              }
            >
              <Route path="" element={withSuspense(<SettingDetailsPage />)} />
              <Route path="details" element={withSuspense(<SettingDetailsPage />)} />
              <Route path="print-settings" element={withSuspense(<PrintSettingsPage />)} />
              <Route path="tables" element={withSuspense(<TablesSettingsPage />)} />
              <Route path="menu-items" element={withSuspense(<MenuItemsSettingsPage />)} />
              <Route path="menu-items/:id" element={withSuspense(<MenuItemViewPage />)} />
              <Route
                path="menu-items/categories"
                element={withSuspense(<CategoriesPage />)}
              />
              <Route path="tax-setup" element={withSuspense(<TaxSetupPage />)} />
              <Route path="payment-types" element={withSuspense(<PaymentTypesPage />)} />
              <Route path="devices" element={withSuspense(<DevicesPage />)} />
              <Route path="contact-support" element={withSuspense(<ContactSupport />)} />
            </Route>
            {/* Unknown dashboard URLs: explicit not-found instead of blank. */}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          {/* app routes */}


          {/* superadmin routes */}
          <Route path="/superadmin" element={<SuperAdminLoginPage />} />
          <Route path="/superadmin/login" element={<SuperAdminLoginPage />} />
          <Route path="/superadmin/dashboard" element={<PrivateRoute><SuperAdminDashboardLayout/></PrivateRoute>}>
            <Route path="" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminDashboardPage />)}</SuperAdminProtectedRoute>} />
            <Route path="home" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminDashboardPage />)}</SuperAdminProtectedRoute>} />
            <Route path="plans" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminPlansPage />)}</SuperAdminProtectedRoute>} />
            <Route path="payment-gateways" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminPaymentGatewaysPage />)}</SuperAdminProtectedRoute>} />
            <Route path="tenants" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminTenantsPage />)}</SuperAdminProtectedRoute>} />
            <Route path="tenants/:id/subscription-history" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminTenantSubscriptionHistoryPage />)}</SuperAdminProtectedRoute>} />
            <Route path="plans/:id" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminPlanDetails />)}</SuperAdminProtectedRoute>} />
            <Route path="reports" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminReportsPage />)}</SuperAdminProtectedRoute>} />
            <Route path="contact-support" element={<SuperAdminProtectedRoute>{withSuspense(<SuperAdminContactSupportPage />)}</SuperAdminProtectedRoute>} />
            <Route path="language" element={<SuperAdminProtectedRoute>{withSuspense(<LanguagePage />)}</SuperAdminProtectedRoute>} />
          </Route>
          {/* superadmin routes */}


        </Routes>
        {/* <Toaster  /> */}
        <MyToaster />
      </BrowserRouter>
    </NavbarContext.Provider>
    </ThemeProvider>
    </SocketProvider>
  );
}





