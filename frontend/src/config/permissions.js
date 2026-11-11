/**
 * Frontend Canonical RBAC Permission Catalogue and Constant Definitions.
 *
 * Mirrors backend canonical permissions.
 * Used for route guards, navbar items, and component permission checks.
 */

export const PERMISSIONS = Object.freeze({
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

export default PERMISSIONS;
