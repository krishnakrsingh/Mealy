/**
 * Canonical RBAC Permission Catalogue and Constant Definitions.
 *
 * This is the SINGLE AUTHORITATIVE CONTRACT for all permissions across the platform.
 * Every protected endpoint must reference a canonical permission from this catalogue.
 * Every permission code is stable, database-persisted, and tenant-isolated.
 */

"use strict";

const PERMISSIONS = Object.freeze({
  // -- POS ------------------------------------------------------------------
  POS_ACCESS: "pos.access",
  POS_ORDER_CREATE: "pos.order.create",
  POS_ORDER_CANCEL: "pos.order.cancel",
  POS_DISCOUNT_APPLY: "pos.discount.apply",
  POS_DISCOUNT_OVERRIDE: "pos.discount.override",
  POS_COMPLIMENTARY: "pos.complimentary",
  POS_TABLE_MANAGE: "pos.table.manage",
  POS_HELD_ORDERS_MANAGE: "pos.held_orders.manage",
  POS_SHIFT_CLOSE: "pos.shift.close",
  POS_CASH_SESSION_MANAGE: "pos.cash_session.manage",

  // -- Orders ---------------------------------------------------------------
  ORDERS_VIEW: "orders.view",
  ORDERS_VIEW_ALL: "orders.view_all",
  ORDERS_CREATE: "orders.create",
  ORDERS_UPDATE: "orders.update",
  ORDERS_CANCEL: "orders.cancel",
  ORDERS_VOID: "orders.void",
  ORDERS_REFUND: "orders.refund",
  ORDERS_REPRINT: "orders.reprint",
  ORDERS_HOLD: "orders.hold",
  ORDERS_TRANSFER: "orders.transfer",
  ORDERS_SPLIT_BILL: "orders.split_bill",
  ORDERS_TIPS_MANAGE: "orders.tips.manage",

  // -- Kitchen --------------------------------------------------------------
  KITCHEN_VIEW: "kitchen.view",
  KITCHEN_KOT_VIEW: "kitchen.kot.view",
  KITCHEN_KOT_CREATE: "kitchen.kot.create",
  KITCHEN_KOT_UPDATE: "kitchen.kot.update",
  KITCHEN_KOT_RECALL: "kitchen.kot.recall",
  KITCHEN_STAGE_SKIP: "kitchen.stage.skip",
  KITCHEN_STATIONS_MANAGE: "kitchen.stations.manage",
  KITCHEN_DISPLAY_MANAGE: "kitchen.display.manage",
  KITCHEN_PRINT_MANAGE: "kitchen.print.manage",

  // -- Inventory ------------------------------------------------------------
  INVENTORY_VIEW: "inventory.view",
  INVENTORY_ITEMS_MANAGE: "inventory.items.manage",
  INVENTORY_STOCK_ADJUST: "inventory.stock.adjust",
  INVENTORY_PURCHASE_MANAGE: "inventory.purchase.manage",
  INVENTORY_RECEIPTS_MANAGE: "inventory.receipts.manage",
  INVENTORY_TRANSFERS_MANAGE: "inventory.transfers.manage",
  INVENTORY_SUPPLIERS_MANAGE: "inventory.suppliers.manage",
  INVENTORY_WASTAGE_RECORD: "inventory.wastage.record",
  INVENTORY_RECIPES_MANAGE: "inventory.recipes.manage",

  // -- Reports --------------------------------------------------------------
  REPORTS_VIEW: "reports.view",
  REPORTS_SALES: "reports.sales",
  REPORTS_KITCHEN: "reports.kitchen",
  REPORTS_INVENTORY: "reports.inventory",
  REPORTS_STAFF: "reports.staff",
  REPORTS_FINANCE: "reports.finance",
  REPORTS_EXPORT: "reports.export",
  REPORTS_SCHEDULE: "reports.schedule",

  // -- Settings -------------------------------------------------------------
  SETTINGS_VIEW: "settings.view",
  SETTINGS_GENERAL: "settings.general",
  SETTINGS_STORE: "settings.store",
  SETTINGS_OUTLETS: "settings.outlets",
  SETTINGS_TAXES: "settings.taxes",
  SETTINGS_PAYMENT_TYPES: "settings.payment_types",
  SETTINGS_PRINTING: "settings.printing",
  SETTINGS_FEATURE_FLAGS: "settings.feature_flags",
  SETTINGS_ROLES: "settings.roles",
  SETTINGS_AUDIT: "settings.audit",

  // -- Staff & Workforce ----------------------------------------------------
  STAFF_VIEW: "staff.view",
  STAFF_CREATE: "staff.create",
  STAFF_UPDATE: "staff.update",
  STAFF_DELETE: "staff.delete",
  STAFF_INVITE: "staff.invite",
  STAFF_ROLES_MANAGE: "staff.roles.manage",
  STAFF_PERMISSIONS_MANAGE: "staff.permissions.manage",
  STAFF_ATTENDANCE_VIEW: "staff.attendance.view",
  STAFF_ATTENDANCE_MANAGE: "staff.attendance.manage",
  STAFF_SHIFTS_MANAGE: "staff.shifts.manage",
  STAFF_PAYROLL_VIEW: "staff.payroll.view",
  STAFF_PAYROLL_MANAGE: "staff.payroll.manage",

  // -- Finance --------------------------------------------------------------
  FINANCE_VIEW: "finance.view",
  FINANCE_PAYMENTS_VIEW: "finance.payments.view",
  FINANCE_REFUNDS_APPROVE: "finance.refunds.approve",
  FINANCE_CASH_SESSION_VIEW: "finance.cash_session.view",
  FINANCE_CASH_SESSION_CLOSE: "finance.cash_session.close",
  FINANCE_EXPENSES_MANAGE: "finance.expenses.manage",
  FINANCE_REPORTS_VIEW: "finance.reports.view",

  // -- Customers ------------------------------------------------------------
  CUSTOMERS_VIEW: "customers.view",
  CUSTOMERS_CREATE: "customers.create",
  CUSTOMERS_UPDATE: "customers.update",
  CUSTOMERS_DELETE: "customers.delete",
  CUSTOMERS_LOYALTY_MANAGE: "customers.loyalty.manage",

  // -- Accounting -----------------------------------------------------------
  ACCOUNTING_VIEW: "accounting.view",
  ACCOUNTING_MANAGE: "accounting.manage",
  ACCOUNTING_JOURNALS_MANAGE: "accounting.journals.manage",
  ACCOUNTING_REPORTS_VIEW: "accounting.reports.view",
  ACCOUNTING_AUDIT_VIEW: "accounting.audit.view",

  // -- Billing --------------------------------------------------------------
  BILLING_VIEW: "billing.view",
  BILLING_DISCOUNTS_MANAGE: "billing.discounts.manage",
  BILLING_REFUNDS_MANAGE: "billing.refunds.manage",
  BILLING_DAY_CLOSE_EXECUTE: "billing.day_close.execute",
  BILLING_INVOICES_MANAGE: "billing.invoices.manage",

  // -- Gateways -------------------------------------------------------------
  GATEWAYS_VIEW: "gateways.view",
  GATEWAYS_MANAGE: "gateways.manage",
  GATEWAYS_CREDENTIALS_ROTATE: "gateways.credentials.rotate",
  GATEWAYS_TEST: "gateways.test",
  GATEWAYS_LOGS_VIEW: "gateways.logs.view",

  // -- Reservations ---------------------------------------------------------
  RESERVATIONS_VIEW: "reservations.view",
  RESERVATIONS_MANAGE: "reservations.manage",
  RESERVATIONS_CREATE: "reservations.create",
  RESERVATIONS_UPDATE: "reservations.update",
  RESERVATIONS_CANCEL: "reservations.cancel",

  // -- Dashboard ------------------------------------------------------------
  DASHBOARD_VIEW: "dashboard.view",
  DASHBOARD_METRICS_VIEW: "dashboard.metrics.view",
  DASHBOARD_KPI_VIEW: "dashboard.kpi.view",
  DASHBOARD_EXPORT: "dashboard.export",
  DASHBOARD_ANALYTICS_VIEW: "dashboard.analytics.view",

  // -- Feedback -------------------------------------------------------------
  FEEDBACK_VIEW: "feedback.view",
  FEEDBACK_MANAGE: "feedback.manage",
  FEEDBACK_RESPOND: "feedback.respond",
  FEEDBACK_QUESTIONS_MANAGE: "feedback.questions.manage",
  FEEDBACK_EXPORT: "feedback.export",

  // -- Notifications --------------------------------------------------------
  NOTIFICATIONS_VIEW: "notifications.view",
  NOTIFICATIONS_MANAGE: "notifications.manage",
  NOTIFICATIONS_BROADCAST: "notifications.broadcast",
  NOTIFICATIONS_SETTINGS_MANAGE: "notifications.settings.manage",
  NOTIFICATIONS_DISMISS: "notifications.dismiss",
});

/**
 * Permission codes that authorize skipping a prep stage.
 *
 * The dedicated KITCHEN_STAGE_SKIP code is the canonical gate. The two kitchen
 * management codes are retained because they are the permissions the KDS UI
 * already treats as skip-capable and the ones the seeded Owner/Chef roles hold;
 * they keep legitimate kitchen staff able to skip while the new code is rolled
 * out. Enforcement always goes through the database-backed RBAC resolver
 * (permissionService), never through JWT claims.
 */
const KITCHEN_STAGE_SKIP_PERMISSIONS = Object.freeze([
  PERMISSIONS.KITCHEN_STAGE_SKIP,
  PERMISSIONS.KITCHEN_KOT_UPDATE,
  PERMISSIONS.KITCHEN_STATIONS_MANAGE,
]);

/**
 * Full catalogue metadata for seeding and discovery.
 */
const PERMISSION_CATALOGUE = [
  // POS
  { code: PERMISSIONS.POS_ACCESS, module: "pos", description: "Open the point of sale screen" },
  { code: PERMISSIONS.POS_ORDER_CREATE, module: "pos", description: "Create a new order from the POS" },
  { code: PERMISSIONS.POS_ORDER_CANCEL, module: "pos", description: "Cancel an order from the POS" },
  { code: PERMISSIONS.POS_DISCOUNT_APPLY, module: "pos", description: "Apply a discount at the till" },
  { code: PERMISSIONS.POS_DISCOUNT_OVERRIDE, module: "pos", description: "Override a discount limit" },
  { code: PERMISSIONS.POS_COMPLIMENTARY, module: "pos", description: "Mark an item as complimentary" },
  { code: PERMISSIONS.POS_TABLE_MANAGE, module: "pos", description: "Assign and move tables" },
  { code: PERMISSIONS.POS_HELD_ORDERS_MANAGE, module: "pos", description: "Hold, recall and park orders" },
  { code: PERMISSIONS.POS_SHIFT_CLOSE, module: "pos", description: "Close the current shift" },
  { code: PERMISSIONS.POS_CASH_SESSION_MANAGE, module: "pos", description: "Open and close the cash drawer session" },

  // Orders
  { code: PERMISSIONS.ORDERS_VIEW, module: "orders", description: "View orders" },
  { code: PERMISSIONS.ORDERS_VIEW_ALL, module: "orders", description: "View orders of every outlet and staff member" },
  { code: PERMISSIONS.ORDERS_CREATE, module: "orders", description: "Create orders" },
  { code: PERMISSIONS.ORDERS_UPDATE, module: "orders", description: "Update order lines and notes" },
  { code: PERMISSIONS.ORDERS_CANCEL, module: "orders", description: "Cancel orders" },
  { code: PERMISSIONS.ORDERS_VOID, module: "orders", description: "Void an order or an order line" },
  { code: PERMISSIONS.ORDERS_REFUND, module: "orders", description: "Refund a paid order" },
  { code: PERMISSIONS.ORDERS_REPRINT, module: "orders", description: "Reprint a receipt" },
  { code: PERMISSIONS.ORDERS_HOLD, module: "orders", description: "Hold and recall orders" },
  { code: PERMISSIONS.ORDERS_TRANSFER, module: "orders", description: "Transfer an order between tables or outlets" },
  { code: PERMISSIONS.ORDERS_SPLIT_BILL, module: "orders", description: "Split a bill" },
  { code: PERMISSIONS.ORDERS_TIPS_MANAGE, module: "orders", description: "Add and adjust tips" },

  // Kitchen
  { code: PERMISSIONS.KITCHEN_VIEW, module: "kitchen", description: "View the kitchen display" },
  { code: PERMISSIONS.KITCHEN_KOT_VIEW, module: "kitchen", description: "View kitchen tickets" },
  { code: PERMISSIONS.KITCHEN_KOT_CREATE, module: "kitchen", description: "Send a ticket to the kitchen" },
  { code: PERMISSIONS.KITCHEN_KOT_UPDATE, module: "kitchen", description: "Update the status of a kitchen ticket" },
  { code: PERMISSIONS.KITCHEN_KOT_RECALL, module: "kitchen", description: "Recall a completed kitchen ticket" },
  { code: PERMISSIONS.KITCHEN_STAGE_SKIP, module: "kitchen", description: "Skip a stage in the prep-station flow" },
  { code: PERMISSIONS.KITCHEN_STATIONS_MANAGE, module: "kitchen", description: "Manage kitchen stations and routing" },
  { code: PERMISSIONS.KITCHEN_DISPLAY_MANAGE, module: "kitchen", description: "Manage the kitchen display settings" },
  { code: PERMISSIONS.KITCHEN_PRINT_MANAGE, module: "kitchen", description: "Manage kitchen printers" },

  // Inventory
  { code: PERMISSIONS.INVENTORY_VIEW, module: "inventory", description: "View inventory and stock" },
  { code: PERMISSIONS.INVENTORY_ITEMS_MANAGE, module: "inventory", description: "Create and edit inventory items" },
  { code: PERMISSIONS.INVENTORY_STOCK_ADJUST, module: "inventory", description: "Adjust stock levels" },
  { code: PERMISSIONS.INVENTORY_PURCHASE_MANAGE, module: "inventory", description: "Manage purchase orders" },
  { code: PERMISSIONS.INVENTORY_RECEIPTS_MANAGE, module: "inventory", description: "Record purchase receipts" },
  { code: PERMISSIONS.INVENTORY_TRANSFERS_MANAGE, module: "inventory", description: "Manage stock transfers" },
  { code: PERMISSIONS.INVENTORY_SUPPLIERS_MANAGE, module: "inventory", description: "Manage suppliers" },
  { code: PERMISSIONS.INVENTORY_WASTAGE_RECORD, module: "inventory", description: "Record wastage" },
  { code: PERMISSIONS.INVENTORY_RECIPES_MANAGE, module: "inventory", description: "Manage item recipes and yields" },

  // Reports
  { code: PERMISSIONS.REPORTS_VIEW, module: "reports", description: "Open the reports section" },
  { code: PERMISSIONS.REPORTS_SALES, module: "reports", description: "View sales reports" },
  { code: PERMISSIONS.REPORTS_KITCHEN, module: "reports", description: "View kitchen performance reports" },
  { code: PERMISSIONS.REPORTS_INVENTORY, module: "reports", description: "View inventory and food-cost reports" },
  { code: PERMISSIONS.REPORTS_STAFF, module: "reports", description: "View staff performance reports" },
  { code: PERMISSIONS.REPORTS_FINANCE, module: "reports", description: "View finance reports" },
  { code: PERMISSIONS.REPORTS_EXPORT, module: "reports", description: "Export reports" },
  { code: PERMISSIONS.REPORTS_SCHEDULE, module: "reports", description: "Manage scheduled report digests" },

  // Settings
  { code: PERMISSIONS.SETTINGS_VIEW, module: "settings", description: "Open the settings section" },
  { code: PERMISSIONS.SETTINGS_GENERAL, module: "settings", description: "Edit general settings" },
  { code: PERMISSIONS.SETTINGS_STORE, module: "settings", description: "Edit store details" },
  { code: PERMISSIONS.SETTINGS_OUTLETS, module: "settings", description: "Manage outlets and branches" },
  { code: PERMISSIONS.SETTINGS_TAXES, module: "settings", description: "Manage taxes" },
  { code: PERMISSIONS.SETTINGS_PAYMENT_TYPES, module: "settings", description: "Manage payment types" },
  { code: PERMISSIONS.SETTINGS_PRINTING, module: "settings", description: "Manage printing settings" },
  { code: PERMISSIONS.SETTINGS_FEATURE_FLAGS, module: "settings", description: "Toggle platform feature flags" },
  { code: PERMISSIONS.SETTINGS_ROLES, module: "settings", description: "Manage roles and permissions" },
  { code: PERMISSIONS.SETTINGS_AUDIT, module: "settings", description: "Read the audit trail" },

  // Staff
  { code: PERMISSIONS.STAFF_VIEW, module: "staff", description: "View the staff list" },
  { code: PERMISSIONS.STAFF_CREATE, module: "staff", description: "Add staff members" },
  { code: PERMISSIONS.STAFF_UPDATE, module: "staff", description: "Edit staff members" },
  { code: PERMISSIONS.STAFF_DELETE, module: "staff", description: "Remove staff members" },
  { code: PERMISSIONS.STAFF_INVITE, module: "staff", description: "Invite staff members" },
  { code: PERMISSIONS.STAFF_ROLES_MANAGE, module: "staff", description: "Assign roles to staff members" },
  { code: PERMISSIONS.STAFF_PERMISSIONS_MANAGE, module: "staff", description: "Grant and revoke permissions" },
  { code: PERMISSIONS.STAFF_ATTENDANCE_VIEW, module: "staff", description: "View attendance records" },
  { code: PERMISSIONS.STAFF_ATTENDANCE_MANAGE, module: "staff", description: "Manage shifts, clock-ins, and attendance overrides" },
  { code: PERMISSIONS.STAFF_SHIFTS_MANAGE, module: "staff", description: "Manage shifts and rosters" },
  { code: PERMISSIONS.STAFF_PAYROLL_VIEW, module: "staff", description: "View payroll" },
  { code: PERMISSIONS.STAFF_PAYROLL_MANAGE, module: "staff", description: "Process, edit, and approve staff payroll disbursements" },

  // Finance
  { code: PERMISSIONS.FINANCE_VIEW, module: "finance", description: "Open the finance section" },
  { code: PERMISSIONS.FINANCE_PAYMENTS_VIEW, module: "finance", description: "View payments" },
  { code: PERMISSIONS.FINANCE_REFUNDS_APPROVE, module: "finance", description: "Approve refunds" },
  { code: PERMISSIONS.FINANCE_CASH_SESSION_VIEW, module: "finance", description: "View cash sessions" },
  { code: PERMISSIONS.FINANCE_CASH_SESSION_CLOSE, module: "finance", description: "Close cash sessions" },
  { code: PERMISSIONS.FINANCE_EXPENSES_MANAGE, module: "finance", description: "Manage expenses" },
  { code: PERMISSIONS.FINANCE_REPORTS_VIEW, module: "finance", description: "View finance reports" },

  // Customers
  { code: PERMISSIONS.CUSTOMERS_VIEW, module: "customers", description: "View customers" },
  { code: PERMISSIONS.CUSTOMERS_CREATE, module: "customers", description: "Add customers" },
  { code: PERMISSIONS.CUSTOMERS_UPDATE, module: "customers", description: "Edit customers" },
  { code: PERMISSIONS.CUSTOMERS_DELETE, module: "customers", description: "Remove customers" },
  { code: PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, module: "customers", description: "Manage loyalty points and tiers" },

  // Accounting
  { code: PERMISSIONS.ACCOUNTING_VIEW, module: "accounting", description: "View chart of accounts and general ledger" },
  { code: PERMISSIONS.ACCOUNTING_MANAGE, module: "accounting", description: "Manage chart of accounts and fiscal closing" },
  { code: PERMISSIONS.ACCOUNTING_JOURNALS_MANAGE, module: "accounting", description: "Create and post journal entries" },
  { code: PERMISSIONS.ACCOUNTING_REPORTS_VIEW, module: "accounting", description: "View balance sheet and profit & loss reports" },
  { code: PERMISSIONS.ACCOUNTING_AUDIT_VIEW, module: "accounting", description: "View accounting audit trail" },

  // Billing
  { code: PERMISSIONS.BILLING_VIEW, module: "billing", description: "View billing and payment configurations" },
  { code: PERMISSIONS.BILLING_DISCOUNTS_MANAGE, module: "billing", description: "Create and manage store discount programs" },
  { code: PERMISSIONS.BILLING_REFUNDS_MANAGE, module: "billing", description: "Issue and approve customer refunds" },
  { code: PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE, module: "billing", description: "Execute store business day close" },
  { code: PERMISSIONS.BILLING_INVOICES_MANAGE, module: "billing", description: "Manage invoices, tax receipts, and split bills" },

  // Gateways
  { code: PERMISSIONS.GATEWAYS_VIEW, module: "gateways", description: "View configured payment gateways" },
  { code: PERMISSIONS.GATEWAYS_MANAGE, module: "gateways", description: "Configure and rotate payment gateway credentials" },
  { code: PERMISSIONS.GATEWAYS_CREDENTIALS_ROTATE, module: "gateways", description: "Rotate payment gateway keys and webhook secrets" },
  { code: PERMISSIONS.GATEWAYS_TEST, module: "gateways", description: "Test gateway connectivity and transactions" },
  { code: PERMISSIONS.GATEWAYS_LOGS_VIEW, module: "gateways", description: "View payment gateway webhook and transaction logs" },

  // Reservations
  { code: PERMISSIONS.RESERVATIONS_VIEW, module: "reservations", description: "View reservations and table bookings" },
  { code: PERMISSIONS.RESERVATIONS_MANAGE, module: "reservations", description: "Create, edit, assign, and cancel table reservations" },
  { code: PERMISSIONS.RESERVATIONS_CREATE, module: "reservations", description: "Book new tables and guest slots" },
  { code: PERMISSIONS.RESERVATIONS_UPDATE, module: "reservations", description: "Modify booking times and party details" },
  { code: PERMISSIONS.RESERVATIONS_CANCEL, module: "reservations", description: "Void or release reserved tables" },

  // Dashboard
  { code: PERMISSIONS.DASHBOARD_VIEW, module: "dashboard", description: "View executive dashboard metrics and summaries" },
  { code: PERMISSIONS.DASHBOARD_METRICS_VIEW, module: "dashboard", description: "View live dashboard metrics" },
  { code: PERMISSIONS.DASHBOARD_KPI_VIEW, module: "dashboard", description: "View key performance indicators" },
  { code: PERMISSIONS.DASHBOARD_EXPORT, module: "dashboard", description: "Export dashboard reports" },
  { code: PERMISSIONS.DASHBOARD_ANALYTICS_VIEW, module: "dashboard", description: "View dashboard analytics" },

  // Feedback
  { code: PERMISSIONS.FEEDBACK_VIEW, module: "feedback", description: "View guest feedback, ratings, and reviews" },
  { code: PERMISSIONS.FEEDBACK_MANAGE, module: "feedback", description: "Manage feedback questions, forms, and responses" },
  { code: PERMISSIONS.FEEDBACK_RESPOND, module: "feedback", description: "Respond to customer feedback" },
  { code: PERMISSIONS.FEEDBACK_QUESTIONS_MANAGE, module: "feedback", description: "Configure feedback questionnaires" },
  { code: PERMISSIONS.FEEDBACK_EXPORT, module: "feedback", description: "Export feedback reports" },

  // Notifications
  { code: PERMISSIONS.NOTIFICATIONS_VIEW, module: "notifications", description: "View staff and system notifications" },
  { code: PERMISSIONS.NOTIFICATIONS_MANAGE, module: "notifications", description: "Manage alert preferences and broadcast notices" },
  { code: PERMISSIONS.NOTIFICATIONS_BROADCAST, module: "notifications", description: "Send broadcast notifications to staff" },
  { code: PERMISSIONS.NOTIFICATIONS_SETTINGS_MANAGE, module: "notifications", description: "Manage notification channel settings" },
  { code: PERMISSIONS.NOTIFICATIONS_DISMISS, module: "notifications", description: "Dismiss and clear notifications" },
];

const PERMISSION_CODE_SET = new Set(PERMISSION_CATALOGUE.map((p) => p.code));

const PERMISSION_MODULES = [
  "pos",
  "orders",
  "kitchen",
  "inventory",
  "reports",
  "settings",
  "staff",
  "finance",
  "customers",
  "accounting",
  "billing",
  "gateways",
  "reservations",
  "dashboard",
  "feedback",
  "notifications",
];

module.exports = {
  PERMISSIONS,
  PERMISSION_CATALOGUE,
  PERMISSION_CODE_SET,
  PERMISSION_MODULES,
  KITCHEN_STAGE_SKIP_PERMISSIONS,
};
