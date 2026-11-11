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
import ProfilePage from "./views/ProfilePage";
import { SCOPES } from "./config/scopes";
import { hasPermission } from "./helpers/permissionHelper";
import ScopeProtectedRoute from "./helpers/ScopeProtectedRoute";
import { getDefaultDashboardRoute } from "./helpers/routeHelper";
import { getUserDetailsInLocalStorage } from "./helpers/UserDetails";
import { Navigate } from "react-router-dom";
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

const DashboardIndexRoute = () => {
  const user = getUserDetailsInLocalStorage();
  const target = getDefaultDashboardRoute(user);
  if (target === "/dashboard/home" && (user?.role === "admin" || hasPermission(user, SCOPES.DASHBOARD))) {
    return withSuspense(<DashboardPage />);
  }
  return <Navigate to={target} replace />;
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
          <Route path="/print-receipt" element={<PrintReceiptPage />} />
          <Route path="/print-token" element={<PrintTokenPage />} />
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
                <ScopeProtectedRoute scopes={[SCOPES.DASHBOARD]}>
                  {withSuspense(<DashboardPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route path="profile" element={<ProfilePage />} />

            <Route
              path="pos"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.POS]}>
                  {withSuspense(<POSPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route path="waiter" element={scoped([SCOPES.POS], <WaiterPage />)} />
            <Route path="kiosk" element={scoped([SCOPES.POS], <KioskPage />)} />
            <Route
              path="orders"
              element={
                <ScopeProtectedRoute
                  scopes={[
                    SCOPES.POS,
                    SCOPES.ORDERS,
                    SCOPES.ORDER_STATUS,
                    SCOPES.ORDER_STATUS_DISPLAY,
                  ]}
                >
                  {withSuspense(<OrdersPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="kitchen"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.KITCHEN, SCOPES.KITCHEN_DISPLAY]}>
                  {withSuspense(<KitchenPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="reservation"
              element={
                <ScopeProtectedRoute
                  scopes={[
                    SCOPES.RESERVATIONS,
                    SCOPES.VIEW_RESERVATIONS,
                    SCOPES.MANAGE_RESERVATIONS,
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
                    SCOPES.CUSTOMERS,
                    SCOPES.VIEW_CUSTOMERS,
                    SCOPES.MANAGE_CUSTOMERS,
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
                    SCOPES.CUSTOMERS,
                    SCOPES.VIEW_CUSTOMERS,
                    SCOPES.MANAGE_CUSTOMERS,
                  ]}
                >
                  <CustomersImportPage />
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="invoices"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.INVOICES]}>
                  {withSuspense(<InvoicesPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="inventory"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.INVENTORY]}>
                  {withSuspense(<InventoryPage/>)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="inventory/dashboard"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.INVENTORY]}>
                  {withSuspense(<InventoryDashboardPage/>)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="inventory/stock-movements"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.INVENTORY]}>
                  {withSuspense(<InventoryLogsPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route path="users" element={<ScopeProtectedRoute scopes={[SCOPES.SETTINGS]}>{withSuspense(<UsersPage />)}</ScopeProtectedRoute>} />
            <Route
              path="reports"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.REPORTS]}>
                  {withSuspense(<ReportsPage />)}
                </ScopeProtectedRoute>
              }
            />
            <Route
              path="reports/:reportId"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.REPORTS]}>
                  {withSuspense(<ReportsPage />)}
                </ScopeProtectedRoute>
              }
            />

            <Route
              path="feedbacks"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.FEEDBACK]}>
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
            <Route path="outlets" element={scoped([SCOPES.SETTINGS], <OutletsPage />)} />
            <Route path="roles" element={scoped([SCOPES.SETTINGS], <RolesPage />)} />
            <Route path="feature-flags" element={scoped([SCOPES.SETTINGS], <FeatureFlagsPage />)} />
            <Route path="staff-invites" element={scoped([SCOPES.SETTINGS], <StaffInvitesPage />)} />
            <Route path="audit-log" element={scoped([SCOPES.REPORTS, SCOPES.SETTINGS], <AuditLogPage />)} />

            {/* ----------------------------------------------------------------
             * Billing, discounts and payments
             * -------------------------------------------------------------- */}
            <Route path="billing/discounts" element={scoped([SCOPES.SETTINGS], <DiscountsPage />)} />
            <Route path="billing/coupons" element={scoped([SCOPES.SETTINGS], <CouponsPage />)} />
            <Route path="billing/payment-methods" element={scoped([SCOPES.SETTINGS], <PaymentMethodsPage />)} />
            <Route path="billing/cash-session" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <CashSessionPage />)} />
            <Route path="billing/shifts" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <ShiftPage />)} />
            <Route path="billing/day-close" element={scoped([SCOPES.SETTINGS], <DayClosePage />)} />
            <Route path="billing/split-bill" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <SplitBillPage />)} />
            <Route path="billing/refunds" element={scoped([SCOPES.SETTINGS], <RefundsPage />)} />
            <Route path="billing/tips" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <TipsPage />)} />
            <Route path="billing/gst" element={scoped([SCOPES.SETTINGS], <GstSettingsPage />)} />
            <Route path="billing/number-policies" element={scoped([SCOPES.SETTINGS], <NumberPoliciesPage />)} />
            <Route path="billing/covers" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <CoversPage />)} />
            <Route path="billing/day-close-settings" element={scoped([SCOPES.SETTINGS], <DayCloseSettingsPage />)} />

            {/* ----------------------------------------------------------------
             * Kitchen, KDS and printing
             * -------------------------------------------------------------- */}
            <Route path="kitchen/stations" element={scoped([SCOPES.KITCHEN, SCOPES.KITCHEN_DISPLAY], <KitchenStationsPage />)} />
            <Route path="kitchen/print-jobs" element={scoped([SCOPES.KITCHEN, SCOPES.SETTINGS, SCOPES.ORDERS], <PrintJobsPage />)} />
            <Route path="kitchen/print-templates" element={scoped([SCOPES.SETTINGS, SCOPES.KITCHEN], <PrintTemplatesPage />)} />
            <Route path="kitchen/kds-settings" element={scoped([SCOPES.KITCHEN, SCOPES.SETTINGS], <KdsSettingsPage />)} />
            <Route path="kitchen/printers" element={scoped([SCOPES.SETTINGS, SCOPES.KITCHEN], <PrintersManagerPage />)} />
            <Route path="kitchen/prep-stages" element={scoped([SCOPES.KITCHEN, SCOPES.SETTINGS], <PrepStagesPage />)} />
            <Route path="kitchen/messages" element={scoped([SCOPES.KITCHEN, SCOPES.ORDERS, SCOPES.POS], <KitchenMessagesPage />)} />
            <Route path="kitchen/label-designer" element={scoped([SCOPES.SETTINGS, SCOPES.KITCHEN, SCOPES.INVENTORY], <LabelDesignerPage />)} />
            <Route path="kitchen/label-print" element={scoped([SCOPES.INVENTORY, SCOPES.SETTINGS], <LabelPrintPage />)} />

            {/* ----------------------------------------------------------------
             * Inventory and procurement
             * -------------------------------------------------------------- */}
            <Route path="inventory/suppliers" element={scoped([SCOPES.INVENTORY], <SuppliersPage />)} />
            <Route path="inventory/purchase-orders" element={scoped([SCOPES.INVENTORY], <PurchaseOrdersPage />)} />
            <Route path="inventory/purchase-orders/:id" element={scoped([SCOPES.INVENTORY], <PurchaseOrderDetailPage />)} />
            <Route path="inventory/goods-receipt/:id" element={scoped([SCOPES.INVENTORY], <GoodsReceiptPage />)} />
            <Route path="inventory/stock-transfers" element={scoped([SCOPES.INVENTORY], <StockTransfersPage />)} />
            <Route path="inventory/locations" element={scoped([SCOPES.INVENTORY], <LocationsPage />)} />
            <Route path="inventory/wastage" element={scoped([SCOPES.INVENTORY], <WastagePage />)} />
            <Route path="inventory/stock-counts" element={scoped([SCOPES.INVENTORY], <StockCountPage />)} />
            <Route path="inventory/recipe-cost" element={scoped([SCOPES.INVENTORY], <RecipeCostPage />)} />
            <Route path="inventory/reorder" element={scoped([SCOPES.INVENTORY], <ReorderPage />)} />
            <Route path="inventory/serials" element={scoped([SCOPES.INVENTORY], <SerialNumbersPage />)} />
            <Route path="inventory/production" element={scoped([SCOPES.INVENTORY], <ProductionPage />)} />
            <Route path="inventory/buffet" element={scoped([SCOPES.INVENTORY], <BuffetPage />)} />
            <Route path="inventory/bar-count" element={scoped([SCOPES.INVENTORY], <BarCountPage />)} />
            <Route path="inventory/kegs" element={scoped([SCOPES.INVENTORY], <KegsPage />)} />
            <Route path="inventory/liquor-register" element={scoped([SCOPES.INVENTORY, SCOPES.REPORTS], <LiquorRegisterPage />)} />
            <Route path="inventory/requisitions" element={scoped([SCOPES.INVENTORY], <RequisitionsPage />)} />
            <Route path="inventory/quotations" element={scoped([SCOPES.INVENTORY], <QuotationsPage />)} />
            <Route path="inventory/quotation-compare" element={scoped([SCOPES.INVENTORY], <QuotationComparePage />)} />
            <Route path="inventory/central-kitchen" element={scoped([SCOPES.INVENTORY], <CentralKitchenPage />)} />

            {/* ----------------------------------------------------------------
             * Workforce
             * -------------------------------------------------------------- */}
            <Route path="workforce/employees" element={scoped([SCOPES.SETTINGS], <EmployeesPage />)} />
            <Route path="workforce/employees/:id" element={scoped([SCOPES.SETTINGS], <EmployeeDetailPage />)} />
            <Route path="workforce/departments" element={scoped([SCOPES.SETTINGS], <DepartmentsPage />)} />
            <Route path="workforce/attendance" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <AttendancePage />)} />
            <Route path="workforce/roster" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <RosterPage />)} />
            <Route path="workforce/holidays" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <HolidaysPage />)} />
            <Route path="workforce/leave" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <LeavePage />)} />
            <Route path="workforce/leave-types" element={scoped([SCOPES.SETTINGS], <LeaveTypesPage />)} />
            <Route path="workforce/pay-profiles" element={scoped([SCOPES.SETTINGS], <PayProfilesPage />)} />
            <Route path="workforce/payroll" element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <PayrollRunsPage />)} />
            <Route path="workforce/payroll/:id" element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <PayrollRunDetailPage />)} />
            <Route path="workforce/labour-cost" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <LabourCostPage />)} />
            <Route path="workforce/tip-distribution" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <TipDistributionPage />)} />
            <Route path="workforce/commissions" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <CommissionsPage />)} />
            <Route path="workforce/contracts" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <ContractsPage />)} />
            <Route path="workforce/contract-templates" element={scoped([SCOPES.SETTINGS], <ContractTemplatesPage />)} />

            {/* ----------------------------------------------------------------
             * Dining
             * -------------------------------------------------------------- */}
            <Route path="dining/floors" element={scoped([SCOPES.SETTINGS], <FloorsPage />)} />
            <Route path="dining/floor-plan" element={scoped([SCOPES.SETTINGS], <FloorPlanPage />)} />
            <Route path="dining/table-map" element={scoped([SCOPES.SETTINGS], <TableMapPage />)} />
            <Route path="dining/waitlist" element={scoped([SCOPES.RESERVATIONS, SCOPES.MANAGE_RESERVATIONS], <WaitlistPage />)} />
            <Route path="dining/loyalty" element={scoped([SCOPES.MEMBERSHIP, SCOPES.CUSTOMERS], <LoyaltyPage />)} />
            <Route path="dining/loyalty/members" element={scoped([SCOPES.MEMBERSHIP, SCOPES.CUSTOMERS], <LoyaltyMembersPage />)} />
            <Route path="dining/gift-cards" element={scoped([SCOPES.MEMBERSHIP, SCOPES.POS], <GiftCardsPage />)} />
            <Route path="dining/token-board" element={scoped([SCOPES.ORDERS, SCOPES.POS], <TokenBoardPage />)} />
            <Route path="dining/qr-sheet" element={scoped([SCOPES.SETTINGS], <QrSheetPage />)} />

            {/* delivery */}
            <Route path="delivery/board" element={scoped([SCOPES.ORDERS, SCOPES.SETTINGS], <DeliveryBoardPage />)} />
            <Route path="delivery/zones" element={scoped([SCOPES.ORDERS, SCOPES.SETTINGS], <DeliveryZonesPage />)} />
            <Route path="delivery/couriers" element={scoped([SCOPES.ORDERS, SCOPES.SETTINGS], <CouriersPage />)} />
            <Route path="delivery/marketplace" element={scoped([SCOPES.SETTINGS, SCOPES.ORDERS], <MarketplacePage />)} />
            <Route path="delivery/banners" element={scoped([SCOPES.SETTINGS], <DeliveryBannersPage />)} />

            {/* ----------------------------------------------------------------
             * Analytics and automation
             * -------------------------------------------------------------- */}
            <Route path="analytics/notifications" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <NotificationsPage />)} />
            <Route path="analytics/notification-templates" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <NotificationTemplatesPage />)} />
            <Route path="analytics/campaigns" element={scoped([SCOPES.SETTINGS, SCOPES.CUSTOMERS], <CampaignsPage />)} />
            <Route path="analytics/report-subscriptions" element={scoped([SCOPES.REPORTS, SCOPES.SETTINGS], <ReportSubscriptionsPage />)} />
            <Route path="analytics/ops-health" element={scoped([SCOPES.SETTINGS, SCOPES.REPORTS], <OpsHealthPage />)} />
            <Route path="analytics/integrations" element={scoped([SCOPES.SETTINGS], <IntegrationsPage />)} />
{/* --- Accounting (B1) — paths from FEATURE_ROUTES (single source) --- */}
<Route path={dash(FEATURE_ROUTES.accounting.chartOfAccounts)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <ChartOfAccountsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.journalEntries)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <JournalEntriesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.journalEntryDetail)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <JournalEntryPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.trialBalance)} element={scoped([SCOPES.INVOICES, SCOPES.SETTINGS], <TrialBalancePage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.profitLoss)} element={scoped([SCOPES.INVOICES, SCOPES.SETTINGS], <ProfitLossPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.balanceSheet)} element={scoped([SCOPES.INVOICES, SCOPES.SETTINGS], <BalanceSheetPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.cashFlow)} element={scoped([SCOPES.INVOICES, SCOPES.SETTINGS], <CashFlowPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.agedReceivables)} element={scoped([SCOPES.INVOICES, SCOPES.SETTINGS], <AgedReceivablesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.agedPayables)} element={scoped([SCOPES.INVOICES, SCOPES.SETTINGS], <AgedPayablesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.paymentEntries)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <PaymentEntriesPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.bankAccounts)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <BankAccountsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.bankReconciliation)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <BankReconciliationPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.budgets)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <BudgetsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.fiscalYears)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <FiscalYearsPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.periodClosing)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <PeriodClosingPage />)} />
<Route path={dash(FEATURE_ROUTES.accounting.expenses)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <ExpensesPage />)} />
            <Route path={dash(FEATURE_ROUTES.accounting.audit)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <AccountingAuditPage />)} />
            <Route path={dash(FEATURE_ROUTES.accounting.accountMapping)} element={scoped([SCOPES.SETTINGS, SCOPES.INVOICES], <AccountMappingPage />)} />
{/* --- Payments & communications (B2) — paths from FEATURE_ROUTES (single source) --- */}
<Route path={dash(FEATURE_ROUTES.payments.gateways)} element={scoped([SCOPES.SETTINGS], <GatewaysPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.posProfiles)} element={scoped([SCOPES.SETTINGS], <PosProfilesPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.paymentMethodDiscounts)} element={scoped([SCOPES.SETTINGS], <PaymentMethodDiscountsPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.emailTemplates)} element={scoped([SCOPES.SETTINGS], <EmailTemplatesPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.emailSettings)} element={scoped([SCOPES.SETTINGS], <EmailSettingsPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.socialPosts)} element={scoped([SCOPES.SETTINGS], <SocialPostsPage />)} />
<Route path={dash(FEATURE_ROUTES.payments.socialIntegrations)} element={scoped([SCOPES.SETTINGS], <SocialIntegrationsPage />)} />
{/* --- Data operations (B5) --- */}
<Route path="dataops/import" element={scoped([SCOPES.SETTINGS], <ImportPage />)} />
<Route path="dataops/import-jobs" element={scoped([SCOPES.SETTINGS], <ImportJobsPage />)} />
<Route path="dataops/export" element={scoped([SCOPES.SETTINGS], <ExportPage />)} />
<Route path="dataops/files" element={scoped([SCOPES.SETTINGS], <FileManagerPage />)} />
<Route path="dataops/tenant-data" element={scoped([SCOPES.SETTINGS], <TenantDataPage />)} />
{/* --- Platform (B8) --- */}
<Route path="platform/setup-wizard" element={scoped([SCOPES.SETTINGS], <SetupWizardPage />)} />
<Route path="platform/storage" element={scoped([SCOPES.SETTINGS], <StorageUsagePage />)} />
<Route path="platform/support" element={<SupportPage />} />
<Route path="platform/support-access" element={scoped([SCOPES.SETTINGS], <SupportAccessPage />)} />
<Route path="platform/announcements" element={scoped([SCOPES.SETTINGS], <AnnouncementsPage />)} />
<Route path="platform/agency" element={scoped([SCOPES.SETTINGS], <AgencyPage />)} />
<Route path="platform/security-alerts" element={scoped([SCOPES.SETTINGS], <SecurityAlertsPage />)} />
<Route path="platform/client-errors" element={scoped([SCOPES.SETTINGS], <ClientErrorsPage />)} />
<Route path="platform/two-factor" element={<TwoFactorPage />} />
<Route path="platform/customizer" element={scoped([SCOPES.SETTINGS], <CustomizerPage />)} />
{/* --- Channels (B7) --- */}
<Route path="channels/menus" element={scoped([SCOPES.SETTINGS], <MenusPage />)} />
<Route path="channels/menu-items" element={scoped([SCOPES.SETTINGS], <MenuItemsMapPage />)} />
<Route path="channels/branding" element={scoped([SCOPES.SETTINGS], <BrandingPage />)} />
<Route path="channels/kiosk-settings" element={scoped([SCOPES.SETTINGS], <KioskSettingsPage />)} />
<Route path="channels/takeaway" element={scoped([SCOPES.ORDERS, SCOPES.POS], <TakeawayBoardPage />)} />
{/* --- Offline & sync (B3) --- */}
<Route path="offline/sync-status" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <SyncStatusPage />)} />
<Route path="offline/sales" element={scoped([SCOPES.POS], <OfflineSalesPage />)} />
<Route path="offline/conflicts" element={scoped([SCOPES.POS, SCOPES.SETTINGS], <ConflictQueuePage />)} />
{/* --- AI (B4) --- */}
<Route path="ai/assistant" element={scoped([SCOPES.DASHBOARD, SCOPES.REPORTS, SCOPES.SETTINGS], <AiAssistantPage />)} />
<Route path="ai/import" element={scoped([SCOPES.SETTINGS, SCOPES.INVENTORY], <AiImportPage />)} />
<Route path="ai/recipe-import" element={scoped([SCOPES.SETTINGS, SCOPES.INVENTORY], <AiRecipeImportPage />)} />
<Route path="ai/proposals" element={scoped([SCOPES.SETTINGS], <AiProposalsPage />)} />
<Route path="ai/usage" element={scoped([SCOPES.SETTINGS], <AiUsagePage />)} />
<Route path="ai/warnings" element={scoped([SCOPES.REPORTS, SCOPES.SETTINGS], <AiWarningsPage />)} />
            <Route path="ai/report" element={scoped([SCOPES.REPORTS, SCOPES.SETTINGS], <AiReportPage />)} />

            <Route
              path="settings"
              element={
                <ScopeProtectedRoute scopes={[SCOPES.SETTINGS]}>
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
            <Route path="language" element={<LanguagePage />} />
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





