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
   * Inventory (lean core — served via legacy /dashboard/inventory views)
   * ------------------------------------------------------------------ */
  inventory: {},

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
    opsHealth: "/dashboard/analytics/ops-health",
  },

  /* ------------------------------------------------------------------ *
   * Payments & communications
   * ------------------------------------------------------------------ */
  payments: {
    gateways: "/dashboard/payments/gateways",
    posProfiles: "/dashboard/payments/pos-profiles",
    paymentMethodDiscounts: "/dashboard/payments/payment-method-discounts",
    emailSettings: "/dashboard/payments/email-settings",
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
    securityAlerts: "/dashboard/platform/security-alerts",
    clientErrors: "/dashboard/platform/client-errors",
    twoFactor: "/dashboard/platform/two-factor",
    customizer: "/dashboard/platform/customizer",
  },

  /* ------------------------------------------------------------------ *
   * Channels
   * ------------------------------------------------------------------ */
  channels: {
    menus: "/dashboard/channels/menus",
    menuItems: "/dashboard/channels/menu-items",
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
