/**
 * The routes of every feature area.
 *
 * The router (`src/App.jsx`), the navigation (`src/components/Navbar.jsx`)
 * and the settings navigation (`src/components/SettingsNavbar.jsx`) all read
 * their paths from here, so a route can never drift away from its link.
 *
 * Every path is relative to the `/dashboard` layout unless it is marked as
 * public.
 */

export const FEATURE_ROUTES = {
  /* ------------------------------------------------------------------ *
   * Core platform
   * ------------------------------------------------------------------ */
  core: {
    outlets: "/dashboard/outlets",
    roles: "/dashboard/roles",
    featureFlags: "/dashboard/feature-flags",
    staffInvites: "/dashboard/staff-invites",
    auditLog: "/dashboard/audit-log",
  },

  /* ------------------------------------------------------------------ *
   * Billing, discounts and payments
   * ------------------------------------------------------------------ */
  billing: {
    discounts: "/dashboard/billing/discounts",
    coupons: "/dashboard/billing/coupons",
    paymentMethods: "/dashboard/billing/payment-methods",
    cashSession: "/dashboard/billing/cash-session",
    shift: "/dashboard/billing/shifts",
    dayClose: "/dashboard/billing/day-close",
    splitBill: "/dashboard/billing/split-bill",
    refunds: "/dashboard/billing/refunds",
    tips: "/dashboard/billing/tips",
    gstSettings: "/dashboard/billing/gst",
    numberPolicies: "/dashboard/billing/number-policies",
  },

  /* ------------------------------------------------------------------ *
   * Kitchen, KDS and printing
   * ------------------------------------------------------------------ */
  kitchen: {
    stations: "/dashboard/kitchen/stations",
    printJobs: "/dashboard/kitchen/print-jobs",
    printTemplates: "/dashboard/kitchen/print-templates",
    kdsSettings: "/dashboard/kitchen/kds-settings",
    printers: "/dashboard/kitchen/printers",
  },

  /* ------------------------------------------------------------------ *
   * Inventory and procurement
   * ------------------------------------------------------------------ */
  inventory: {
    suppliers: "/dashboard/inventory/suppliers",
    purchaseOrders: "/dashboard/inventory/purchase-orders",
    purchaseOrderDetail: "/dashboard/inventory/purchase-orders/:id",
    goodsReceipt: "/dashboard/inventory/goods-receipt/:id",
    stockTransfers: "/dashboard/inventory/stock-transfers",
    locations: "/dashboard/inventory/locations",
    wastage: "/dashboard/inventory/wastage",
    stockCounts: "/dashboard/inventory/stock-counts",
    recipeCost: "/dashboard/inventory/recipe-cost",
    reorder: "/dashboard/inventory/reorder",
  },

  /* ------------------------------------------------------------------ *
   * Workforce
   * ------------------------------------------------------------------ */
  workforce: {
    employees: "/dashboard/workforce/employees",
    employeeDetail: "/dashboard/workforce/employees/:id",
    departments: "/dashboard/workforce/departments",
    attendance: "/dashboard/workforce/attendance",
    roster: "/dashboard/workforce/roster",
    holidays: "/dashboard/workforce/holidays",
    leave: "/dashboard/workforce/leave",
    leaveTypes: "/dashboard/workforce/leave-types",
    payProfiles: "/dashboard/workforce/pay-profiles",
    payroll: "/dashboard/workforce/payroll",
    payrollRunDetail: "/dashboard/workforce/payroll/:id",
    labourCost: "/dashboard/workforce/labour-cost",
    tipDistribution: "/dashboard/workforce/tip-distribution",
  },

  /* ------------------------------------------------------------------ *
   * Dining
   * ------------------------------------------------------------------ */
  dining: {
    floors: "/dashboard/dining/floors",
    floorPlan: "/dashboard/dining/floor-plan",
    tableMap: "/dashboard/dining/table-map",
    waitlist: "/dashboard/dining/waitlist",
    loyalty: "/dashboard/dining/loyalty",
    loyaltyMembers: "/dashboard/dining/loyalty/members",
    giftCards: "/dashboard/dining/gift-cards",
  },

  /* ------------------------------------------------------------------ *
   * Delivery
   * ------------------------------------------------------------------ */
  delivery: {
    board: "/dashboard/delivery/board",
    zones: "/dashboard/delivery/zones",
    couriers: "/dashboard/delivery/couriers",
  },

  /* ------------------------------------------------------------------ *
   * Analytics and automation
   * ------------------------------------------------------------------ */
  analytics: {
    notifications: "/dashboard/analytics/notifications",
    notificationTemplates: "/dashboard/analytics/notification-templates",
    campaigns: "/dashboard/analytics/campaigns",
    reportSubscriptions: "/dashboard/analytics/report-subscriptions",
    opsHealth: "/dashboard/analytics/ops-health",
    integrations: "/dashboard/analytics/integrations",
  },

  /* ------------------------------------------------------------------ *
   * Accounting (B1)
   * ------------------------------------------------------------------ */
  accounting: {
    chartOfAccounts: "/dashboard/accounting/chart-of-accounts",
    journalEntries: "/dashboard/accounting/journal-entries",
    journalEntryDetail: "/dashboard/accounting/journal-entries/:id",
    trialBalance: "/dashboard/accounting/trial-balance",
    profitLoss: "/dashboard/accounting/profit-loss",
    balanceSheet: "/dashboard/accounting/balance-sheet",
    cashFlow: "/dashboard/accounting/cash-flow",
    agedReceivables: "/dashboard/accounting/aged-receivables",
    agedPayables: "/dashboard/accounting/aged-payables",
    paymentEntries: "/dashboard/accounting/payment-entries",
    bankAccounts: "/dashboard/accounting/bank-accounts",
    bankReconciliation: "/dashboard/accounting/bank-reconciliation",
    budgets: "/dashboard/accounting/budgets",
    fiscalYears: "/dashboard/accounting/fiscal-years",
    periodClosing: "/dashboard/accounting/period-closing",
    expenses: "/dashboard/accounting/expenses",
    audit: "/dashboard/accounting/audit",
    accountMapping: "/dashboard/accounting/account-mapping",
  },

  /* ------------------------------------------------------------------ *
   * Payments & communications (B2)
   * ------------------------------------------------------------------ */
  payments: {
    gateways: "/dashboard/payments/gateways",
    posProfiles: "/dashboard/payments/pos-profiles",
    paymentMethodDiscounts: "/dashboard/payments/payment-method-discounts",
    emailTemplates: "/dashboard/payments/email-templates",
    emailSettings: "/dashboard/payments/email-settings",
    socialPosts: "/dashboard/payments/social-posts",
    socialIntegrations: "/dashboard/payments/social-integrations",
  },

  /* ------------------------------------------------------------------ *
   * Data operations (B5)
   * ------------------------------------------------------------------ */
  dataops: {
    importData: "/dashboard/dataops/import",
    importJobs: "/dashboard/dataops/import-jobs",
    exportData: "/dashboard/dataops/export",
    files: "/dashboard/dataops/files",
    tenantData: "/dashboard/dataops/tenant-data",
  },

  /* ------------------------------------------------------------------ *
   * Platform (B8)
   * ------------------------------------------------------------------ */
  platform: {
    setupWizard: "/dashboard/platform/setup-wizard",
    storage: "/dashboard/platform/storage",
    support: "/dashboard/platform/support",
    supportAccess: "/dashboard/platform/support-access",
    announcements: "/dashboard/platform/announcements",
    agency: "/dashboard/platform/agency",
    securityAlerts: "/dashboard/platform/security-alerts",
    clientErrors: "/dashboard/platform/client-errors",
    twoFactor: "/dashboard/platform/two-factor",
    customizer: "/dashboard/platform/customizer",
  },

  /* ------------------------------------------------------------------ *
   * Channels (B7)
   * ------------------------------------------------------------------ */
  channels: {
    menus: "/dashboard/channels/menus",
    menuItems: "/dashboard/channels/menu-items",
    branding: "/dashboard/channels/branding",
    kioskSettings: "/dashboard/channels/kiosk-settings",
    takeaway: "/dashboard/channels/takeaway",
  },

  /* ------------------------------------------------------------------ *
   * Public (guest facing) routes
   * ------------------------------------------------------------------ */
  public: {
    menu: "/m/:qrcode",
    cart: "/m/:qrcode/cart",
    takeaway: "/takeaway/:qrcode",
    takeawayCart: "/takeaway/:qrcode/cart",
    orderStatus: "/m/:qrcode/orders/:orderId",
    orderHistory: "/m/:qrcode/orders",
    callWaiter: "/m/:qrcode/call-waiter",
    checkout: "/m/:qrcode/checkout",
    booking: "/book/:token",
    bookingIndex: "/book",
    reservation: "/reservation/:token",
    reservationIndex: "/reservation",
  },
};

/**
 * The routes of the legacy screens that the feature areas extend.
 */
export const LEGACY_ROUTES = {
  dashboard: "/dashboard/home",
  pos: "/dashboard/pos",
  orders: "/dashboard/orders",
  kitchen: "/dashboard/kitchen",
  reservations: "/dashboard/reservation",
  customers: "/dashboard/customers",
  invoices: "/dashboard/invoices",
  inventory: "/dashboard/inventory",
  users: "/dashboard/users",
  reports: "/dashboard/reports",
  settings: "/dashboard/settings",
  devices: "/dashboard/devices",
  contactSupport: "/dashboard/contact-support",
};

export default FEATURE_ROUTES;
