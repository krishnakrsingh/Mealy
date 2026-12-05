import React, { useContext, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  IconArmchair2,
  IconBellRinging,
  IconBuildingWarehouse,
  IconChartArea,
  IconChefHat,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCoin,
  IconDeviceIpadHorizontal,
  IconFileInvoice,
  IconFriends,
  IconLayoutDashboard,
  IconSettings2,
  IconShieldCheck,
  IconStars,
  IconToolsKitchen3,
  IconTruckDelivery,
  IconUsersGroup,
} from "@tabler/icons-react";
import { clsx } from "clsx";
import Logo from "../assets/logo.svg";
import LogoDark from "../assets/LogoDark.svg";
import AvatarImg from "../assets/avatar.svg";
import { iconStroke } from "../config/config";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { NavbarContext } from "../contexts/NavbarContext";
import { toggleNavbar } from "../helpers/NavbarSettings";
import { PLAN_FEATURES } from "../config/scopes";
import { PERMISSIONS } from "../config/permissions";
import { hasPermission } from "../helpers/permissionHelper";
import { useTranslation } from "react-i18next";
import { useTheme } from "../contexts/ThemeContext";
import { FEATURE_ROUTES } from "../config/featureRoutes";

/**
 * The navigation of the application.
 *
 * An item is one of:
 *
 * - `{ type: "text" }` â€” a section title,
 * - `{ type: "link" }` â€” a single screen,
 * - `{ type: "group" }` â€” a group of screens with a landing page.
 *
 * Every item carries the `scopes` (the staff permissions) and the `features`
 * (the plan entitlements) it needs. The items that the current user may not
 * see are filtered out.
 */
export const getNavbarItems = (t) => [
  {
    type: "link",
    text: t("navbar.dashboard"),
    icon: <IconLayoutDashboard stroke={iconStroke} />,
    path: "/dashboard/home",
    scopes: [PERMISSIONS.DASHBOARD_VIEW],
    features: [PLAN_FEATURES.DASHBOARD],
  },
  {
    type: "link",
    text: t("navbar.pos"),
    icon: <IconDeviceIpadHorizontal stroke={iconStroke} />,
    path: "/dashboard/pos",
    scopes: [PERMISSIONS.POS_ACCESS],
    features: [PLAN_FEATURES.POS],
  },
  {
    type: "link",
    text: t("navbar.waiter"),
    icon: <IconBellRinging stroke={iconStroke} />,
    path: "/dashboard/waiter",
    scopes: [PERMISSIONS.RESERVATIONS_MANAGE],
    features: [PLAN_FEATURES.POS],
  },
  {
    type: "link",
    text: t("navbar.orders"),
    icon: <IconToolsKitchen3 stroke={iconStroke} />,
    path: "/dashboard/orders",
    scopes: [
      PERMISSIONS.POS_ACCESS,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.ORDERS_VIEW,
    ],
    features: [PLAN_FEATURES.POS],
  },
  {
    type: "link",
    text: t("navbar.kitchen"),
    icon: <IconChefHat stroke={iconStroke} />,
    path: "/dashboard/kitchen",
    scopes: [PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_DISPLAY_MANAGE],
    features: [PLAN_FEATURES.KITCHEN],
  },
  {
    type: "text",
    text: t("navbar.offerings"),
  },
  {
    type: "link",
    text: t("navbar.reservation"),
    icon: <IconArmchair2 stroke={iconStroke} />,
    path: "/dashboard/reservation",
    scopes: [
      PERMISSIONS.RESERVATIONS_VIEW,
      PERMISSIONS.RESERVATIONS_VIEW,
      PERMISSIONS.RESERVATIONS_MANAGE,
    ],
    features: [PLAN_FEATURES.RESERVATIONS],
  },
  {
    type: "link",
    text: t("navbar.customers"),
    icon: <IconFriends stroke={iconStroke} />,
    path: "/dashboard/customers",
    scopes: [
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.CUSTOMERS_UPDATE,
    ],
    features: [PLAN_FEATURES.CUSTOMERS],
  },
  {
    type: "link",
    text: t("navbar.invoices"),
    icon: <IconFileInvoice stroke={iconStroke} />,
    path: "/dashboard/invoices",
    scopes: [PERMISSIONS.BILLING_VIEW],
    features: [PLAN_FEATURES.INVOICES],
  },
  {
    type: "group",
    text: t("navbar.inventory"),
    icon: <IconBuildingWarehouse stroke={iconStroke} />,
    path: FEATURE_ROUTES.inventory.locations,
    scopes: [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE],
    features: [PLAN_FEATURES.INVENTORY],
    children: [
      {
        text: t("navbar.inventory_overview"),
        path: "/dashboard/inventory",
        scopes: [PERMISSIONS.INVENTORY_VIEW],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.suppliers"),
        path: FEATURE_ROUTES.inventory.suppliers, scopes: [PERMISSIONS.INVENTORY_SUPPLIERS_MANAGE],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.purchase_orders"),
        path: FEATURE_ROUTES.inventory.purchaseOrders, scopes: [PERMISSIONS.INVENTORY_PURCHASE_MANAGE],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.stock_transfers"),
        path: FEATURE_ROUTES.inventory.stockTransfers, scopes: [PERMISSIONS.INVENTORY_TRANSFERS_MANAGE],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.locations"),
        path: FEATURE_ROUTES.inventory.locations,
        scopes: [PERMISSIONS.INVENTORY_VIEW],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.stock_counts"),
        path: FEATURE_ROUTES.inventory.stockCounts, scopes: [PERMISSIONS.INVENTORY_STOCK_ADJUST],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.wastage"),
        path: FEATURE_ROUTES.inventory.wastage, scopes: [PERMISSIONS.INVENTORY_WASTAGE_RECORD],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.recipe_cost"),
        path: FEATURE_ROUTES.inventory.recipeCost, scopes: [PERMISSIONS.INVENTORY_RECIPES_MANAGE],
        features: [PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.reorder"),
        path: FEATURE_ROUTES.inventory.reorder,
        scopes: [PERMISSIONS.INVENTORY_VIEW],
        features: [PLAN_FEATURES.INVENTORY],
      },
    ],
  },
  {
    type: "text",
    text: t("navbar.back_office"),
  },
  {
    type: "group",
    text: t("navbar.billing"),
    icon: <IconCoin stroke={iconStroke} />,
    path: FEATURE_ROUTES.billing.discounts, scopes: [PERMISSIONS.BILLING_DISCOUNTS_MANAGE],
    features: [PLAN_FEATURES.POS, PLAN_FEATURES.SETTINGS],
    children: [
      {
        text: t("navbar.discounts"),
        path: FEATURE_ROUTES.billing.discounts, scopes: [PERMISSIONS.BILLING_DISCOUNTS_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.coupons"),
        path: FEATURE_ROUTES.billing.coupons,
        scopes: [PERMISSIONS.BILLING_DISCOUNTS_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.payment_methods"),
        path: FEATURE_ROUTES.billing.paymentMethods,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.cash_session"),
        path: FEATURE_ROUTES.billing.cashSession, scopes: [PERMISSIONS.FINANCE_CASH_SESSION_VIEW, PERMISSIONS.POS_CASH_SESSION_MANAGE],
        features: [PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.shift"),
        path: FEATURE_ROUTES.billing.shift,
        scopes: [PERMISSIONS.STAFF_SHIFTS_MANAGE, PERMISSIONS.POS_SHIFT_CLOSE],
        features: [PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.day_close"),
        path: FEATURE_ROUTES.billing.dayClose, scopes: [PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.split_bill"),
        path: FEATURE_ROUTES.billing.splitBill,
        scopes: [PERMISSIONS.POS_ACCESS],
        features: [PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.refunds"),
        path: FEATURE_ROUTES.billing.refunds, scopes: [PERMISSIONS.BILLING_REFUNDS_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.tips"),
        path: FEATURE_ROUTES.billing.tips,
        scopes: [PERMISSIONS.POS_ACCESS],
        features: [PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.gst_settings"),
        path: FEATURE_ROUTES.billing.gstSettings,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.number_policies"),
        path: FEATURE_ROUTES.billing.numberPolicies,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.kitchen_printing"),
    icon: <IconChefHat stroke={iconStroke} />,
    path: FEATURE_ROUTES.kitchen.stations, scopes: [PERMISSIONS.KITCHEN_STATIONS_MANAGE],
    features: [PLAN_FEATURES.KITCHEN, PLAN_FEATURES.SETTINGS],
    children: [
      {
        text: t("navbar.kitchen_stations"),
        path: FEATURE_ROUTES.kitchen.stations, scopes: [PERMISSIONS.KITCHEN_STATIONS_MANAGE],
        features: [PLAN_FEATURES.KITCHEN],
      },
      {
        text: t("navbar.print_jobs"),
        path: FEATURE_ROUTES.kitchen.printJobs,
        scopes: [PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW],
        features: [PLAN_FEATURES.KITCHEN, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.print_templates"),
        path: FEATURE_ROUTES.kitchen.printTemplates, scopes: [PERMISSIONS.KITCHEN_PRINT_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.KITCHEN],
      },
      {
        text: t("navbar.printers"),
        path: FEATURE_ROUTES.kitchen.printers,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.KITCHEN_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.KITCHEN],
      },
      {
        text: t("navbar.kds_settings"),
        path: FEATURE_ROUTES.kitchen.kdsSettings, scopes: [PERMISSIONS.KITCHEN_DISPLAY_MANAGE],
        features: [PLAN_FEATURES.KITCHEN, PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.workforce"),
    icon: <IconUsersGroup stroke={iconStroke} />,
    path: FEATURE_ROUTES.workforce.employees,
    scopes: [PERMISSIONS.STAFF_VIEW, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
    children: [
      {
        text: t("navbar.employees"),
        path: FEATURE_ROUTES.workforce.employees,
        scopes: [PERMISSIONS.STAFF_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.departments"),
        path: FEATURE_ROUTES.workforce.departments,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.attendance"),
        path: FEATURE_ROUTES.workforce.attendance,
        scopes: [PERMISSIONS.STAFF_ATTENDANCE_VIEW, PERMISSIONS.STAFF_ATTENDANCE_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.roster"),
        path: FEATURE_ROUTES.workforce.roster,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.holidays"),
        path: FEATURE_ROUTES.workforce.holidays,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.leave"),
        path: FEATURE_ROUTES.workforce.leave,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.leave_types"),
        path: FEATURE_ROUTES.workforce.leaveTypes,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.pay_profiles"),
        path: FEATURE_ROUTES.workforce.payProfiles,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.payroll"),
        path: FEATURE_ROUTES.workforce.payroll,
        scopes: [PERMISSIONS.STAFF_PAYROLL_VIEW, PERMISSIONS.STAFF_PAYROLL_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.labour_cost"),
        path: FEATURE_ROUTES.workforce.labourCost,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.tip_distribution"),
        path: FEATURE_ROUTES.workforce.tipDistribution,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.dining"),
    icon: <IconArmchair2 stroke={iconStroke} />,
    path: FEATURE_ROUTES.dining.floors,
    scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS, PERMISSIONS.RESERVATIONS_VIEW, PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE],
    features: [
      PLAN_FEATURES.SETTINGS,
      PLAN_FEATURES.ORDERS,
      PLAN_FEATURES.POS,
      PLAN_FEATURES.RESERVATIONS,
      PLAN_FEATURES.MEMBERSHIP,
    ],
    children: [
      {
        text: t("navbar.floors"),
        path: FEATURE_ROUTES.dining.floors,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.floor_plan"),
        path: FEATURE_ROUTES.dining.floorPlan,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.table_map"),
        path: FEATURE_ROUTES.dining.tableMap,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.waitlist"),
        path: FEATURE_ROUTES.dining.waitlist,
        scopes: [PERMISSIONS.RESERVATIONS_VIEW, PERMISSIONS.RESERVATIONS_MANAGE],
        features: [PLAN_FEATURES.RESERVATIONS],
      },
      {
        text: t("navbar.loyalty"),
        path: FEATURE_ROUTES.dining.loyalty,
        scopes: [PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.CUSTOMERS_VIEW],
        features: [PLAN_FEATURES.MEMBERSHIP, PLAN_FEATURES.CUSTOMERS],
      },
      {
        text: t("navbar.loyalty_members"),
        path: FEATURE_ROUTES.dining.loyaltyMembers,
        scopes: [PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.CUSTOMERS_VIEW],
        features: [PLAN_FEATURES.MEMBERSHIP, PLAN_FEATURES.CUSTOMERS],
      },
      {
        text: t("navbar.gift_cards"),
        path: FEATURE_ROUTES.dining.giftCards,
        scopes: [PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.POS_ACCESS],
        features: [PLAN_FEATURES.MEMBERSHIP, PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.delivery"),
    icon: <IconTruckDelivery stroke={iconStroke} />,
    path: FEATURE_ROUTES.delivery.board,
    scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.SETTINGS],
    children: [
      {
        text: t("navbar.delivery_board"),
        path: FEATURE_ROUTES.delivery.board,
        scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.delivery_zones"),
        path: FEATURE_ROUTES.delivery.zones,
        scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.couriers"),
        path: FEATURE_ROUTES.delivery.couriers,
        scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.analytics"),
    icon: <IconBellRinging stroke={iconStroke} />,
    path: FEATURE_ROUTES.analytics.notifications,
    scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.CUSTOMERS_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS, PLAN_FEATURES.CUSTOMERS],
    children: [
      {
        text: t("navbar.notifications"),
        path: FEATURE_ROUTES.analytics.notifications,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.notification_templates"),
        path: FEATURE_ROUTES.analytics.notificationTemplates,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.campaigns"),
        path: FEATURE_ROUTES.analytics.campaigns,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.CUSTOMERS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.CUSTOMERS],
      },
      {
        text: t("navbar.report_subscriptions"),
        path: FEATURE_ROUTES.analytics.reportSubscriptions,
        scopes: [PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.ops_health"),
        path: FEATURE_ROUTES.analytics.opsHealth,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.integrations"),
        path: FEATURE_ROUTES.analytics.integrations,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.platform"),
    icon: <IconShieldCheck stroke={iconStroke} />,
    path: FEATURE_ROUTES.core.outlets, scopes: [PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
    children: [
      {
        text: t("navbar.outlets"),
        path: FEATURE_ROUTES.core.outlets, scopes: [PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.roles"),
        path: FEATURE_ROUTES.core.roles, scopes: [PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_ROLES_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.feature_flags"),
        path: FEATURE_ROUTES.core.featureFlags,
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.staff_invites"),
        path: FEATURE_ROUTES.core.staffInvites, scopes: [PERMISSIONS.STAFF_INVITE, PERMISSIONS.STAFF_CREATE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.audit_log"),
        path: FEATURE_ROUTES.core.auditLog, scopes: [PERMISSIONS.SETTINGS_AUDIT, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.accounting"),
    icon: <IconFileInvoice stroke={iconStroke} />,
    path: "/dashboard/accounting/chart-of-accounts",
    scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
    children: [
      {
        text: t("navbar.chart_of_accounts"),
        path: "/dashboard/accounting/chart-of-accounts",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.journal_entries"),
        path: "/dashboard/accounting/journal-entries",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.trial_balance"),
        path: "/dashboard/accounting/trial-balance",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.profit_loss"),
        path: "/dashboard/accounting/profit-loss",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.balance_sheet"),
        path: "/dashboard/accounting/balance-sheet",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.cash_flow"),
        path: "/dashboard/accounting/cash-flow",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.aged_receivables"),
        path: "/dashboard/accounting/aged-receivables",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.aged_payables"),
        path: "/dashboard/accounting/aged-payables",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.payment_entries"),
        path: "/dashboard/accounting/payment-entries",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.bank_accounts"),
        path: "/dashboard/accounting/bank-accounts",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.bank_reconciliation"),
        path: "/dashboard/accounting/bank-reconciliation",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.budgets"),
        path: "/dashboard/accounting/budgets",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.fiscal_years"),
        path: "/dashboard/accounting/fiscal-years",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.period_closing"),
        path: "/dashboard/accounting/period-closing",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.expenses"),
        path: "/dashboard/accounting/expenses",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.accounting_audit"),
        path: "/dashboard/accounting/audit",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.account_mapping"),
        path: "/dashboard/accounting/account-mapping",
        scopes: [PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.ACCOUNTING_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.payments"),
    icon: <IconCoin stroke={iconStroke} />,
    path: "/dashboard/payments/gateways",
    scopes: [PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.POS],
    children: [
      {
        text: t("navbar.gateways"),
        path: "/dashboard/payments/gateways",
        scopes: [PERMISSIONS.GATEWAYS_VIEW, PERMISSIONS.GATEWAYS_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.pos_profiles"),
        path: "/dashboard/payments/pos-profiles",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.payment_method_discounts"),
        path: "/dashboard/payments/payment-method-discounts",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.email_templates"),
        path: "/dashboard/payments/email-templates",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.email_settings"),
        path: "/dashboard/payments/email-settings",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.social_posts"),
        path: "/dashboard/payments/social-posts",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.social_integrations"),
        path: "/dashboard/payments/social-integrations",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.dataops"),
    icon: <IconShieldCheck stroke={iconStroke} />,
    path: "/dashboard/dataops/import",
    scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
    children: [
      {
        text: t("navbar.import"),
        path: "/dashboard/dataops/import",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.import_jobs"),
        path: "/dashboard/dataops/import-jobs",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.export"),
        path: "/dashboard/dataops/export",
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.REPORTS],
      },
      {
        text: t("navbar.files"),
        path: "/dashboard/dataops/files",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.tenant_data"),
        path: "/dashboard/dataops/tenant-data",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.platform_tools"),
    icon: <IconSettings2 stroke={iconStroke} />,
    path: "/dashboard/platform/setup-wizard",
    scopes: [PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
    children: [
      {
        text: t("navbar.setup_wizard"),
        path: "/dashboard/platform/setup-wizard",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.storage_usage"),
        path: "/dashboard/platform/storage",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.support"),
        path: "/dashboard/platform/support",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.support_access"),
        path: "/dashboard/platform/support-access",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.announcements"),
        path: "/dashboard/platform/announcements",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.agency"),
        path: "/dashboard/platform/agency",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.security_alerts"),
        path: "/dashboard/platform/security-alerts",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.client_errors"),
        path: "/dashboard/platform/client-errors",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.two_factor"),
        path: "/dashboard/platform/two-factor",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.customizer"),
        path: "/dashboard/platform/customizer",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.channels"),
    icon: <IconLayoutDashboard stroke={iconStroke} />,
    path: "/dashboard/channels/menus",
    scopes: [PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
    children: [
      {
        text: t("navbar.channel_menus"),
        path: "/dashboard/channels/menus",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.channel_menu_items"),
        path: "/dashboard/channels/menu-items",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.branding"),
        path: "/dashboard/channels/branding",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.kiosk_settings"),
        path: "/dashboard/channels/kiosk-settings",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.takeaway_board"),
        path: "/dashboard/channels/takeaway",
        scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS],
        features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.POS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.offline"),
    icon: <IconDeviceIpadHorizontal stroke={iconStroke} />,
    path: "/dashboard/offline/sync-status",
    scopes: [PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.POS, PLAN_FEATURES.SETTINGS],
    children: [
      {
        text: t("navbar.sync_status"),
        path: "/dashboard/offline/sync-status",
        scopes: [PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.POS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.offline_sales"),
        path: "/dashboard/offline/sales",
        scopes: [PERMISSIONS.POS_ACCESS],
        features: [PLAN_FEATURES.POS],
      },
      {
        text: t("navbar.conflict_queue"),
        path: "/dashboard/offline/conflicts",
        scopes: [PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.POS, PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "group",
    text: t("navbar.ai"),
    icon: <IconStars stroke={iconStroke} />,
    path: "/dashboard/ai/assistant",
    scopes: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.INVENTORY_VIEW],
    features: [PLAN_FEATURES.DASHBOARD, PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS, PLAN_FEATURES.INVENTORY],
    children: [
      {
        text: t("navbar.ai_assistant"),
        path: "/dashboard/ai/assistant",
        scopes: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.DASHBOARD, PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.ai_import"),
        path: "/dashboard/ai/import",
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.INVENTORY_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.ai_recipe_import"),
        path: "/dashboard/ai/recipe-import",
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.INVENTORY_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.INVENTORY],
      },
      {
        text: t("navbar.ai_proposals"),
        path: "/dashboard/ai/proposals",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.ai_usage"),
        path: "/dashboard/ai/usage",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.ai_warnings"),
        path: "/dashboard/ai/warnings",
        scopes: [PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.ai_report"),
        path: "/dashboard/ai/report",
        scopes: [PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
      },
    ],
  },
  {
    type: "link",
    text: t("navbar.feedbacks"),
    icon: <IconStars stroke={iconStroke} />,
    path: "/dashboard/feedbacks",
    scopes: [PERMISSIONS.FEEDBACK_VIEW],
    features: [PLAN_FEATURES.FEEDBACK],
  },
  {
    type: "link",
    text: t("navbar.users"),
    icon: <IconUsersGroup stroke={iconStroke} />,
    path: "/dashboard/users",
    scopes: [PERMISSIONS.STAFF_VIEW],
    features: [PLAN_FEATURES.USER],
  },
  {
    type: "link",
    text: t("navbar.reports"),
    icon: <IconChartArea stroke={iconStroke} />,
    path: "/dashboard/reports",
    scopes: [PERMISSIONS.REPORTS_VIEW],
    features: [PLAN_FEATURES.REPORTS],
  },
  {
    type: "link",
    text: t("navbar.settings"),
    icon: <IconSettings2 stroke={iconStroke} />,
    path: "/dashboard/settings",
    scopes: [PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
];

/**
 * `true` when the user may see the item.
 *
 * @param {{scopes?: string[], features?: string[]}} item
 * @param {object} user
 */
export function canSeeItem(item, user) {
  const { role: userRole, planFeatures } = user || {};
  const userPlanFeatures = Array.isArray(planFeatures)
    ? planFeatures
    : (typeof planFeatures === "string" ? planFeatures.split(",") : []);

  const requiredFeatures = item.features || [];
  if (requiredFeatures.length > 0 && !requiredFeatures.some((feature) => userPlanFeatures.includes(feature))) {
    return false;
  }

  const requirements = item.permissions || item.scopes || [];
  if (requirements.length === 0) return false;

  return hasPermission(user, requirements);
}

/**
 * Remove the items the user may not see.
 *
 * @param {Array<object>} items
 * @param {object} user
 * @returns {Array<object>}
 */
export function filterNavbarItems(items, user) {
  return items
    .filter((item) => {
      if (item.type === "text") return true;
      if (item.type === "group") {
        const children = (item.children || []).filter((child) => canSeeItem(child, user));
        return children.length > 0;
      }
      return canSeeItem(item, user);
    })
    .map((item) =>
      item.type === "group"
        ? { ...item, children: (item.children || []).filter((child) => canSeeItem(child, user)) }
        : item
    );
}

export default function Navbar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const user = getUserDetailsInLocalStorage();
  const { theme } = useTheme();
  const [isNavbarCollapsed, setIsNavbarCollapsed] = useContext(NavbarContext);
  const [openGroups, setOpenGroups] = useState({});
  const [openFlyout, setOpenFlyout] = useState(null);

  const navbarItems = filterNavbarItems(getNavbarItems(t), user);

  /**
   * A group is open when the user opened it, and by default when the screen
   * that is displayed belongs to the group.
   *
   * @param {object} group
   */
  const isGroupOpen = (group) => {
    if (openGroups[group.path] !== undefined) return openGroups[group.path];
    return (group.children || []).some((child) => pathname.startsWith(child.path));
  };

  const toggleGroup = (group) => {
    const next = !isGroupOpen(group);
    setOpenGroups((current) => ({ ...current, [group.path]: next }));
  };

  const btnToggleNavbar = () => {
    const isNavCollapsed = toggleNavbar();
    if (isNavCollapsed) {
      setIsNavbarCollapsed(true);
    } else {
      setIsNavbarCollapsed(false);
    }
  };

  const isActive = (path) => pathname.includes(path);

  if (isNavbarCollapsed) {
    return (
      <div className="flex flex-col items-start gap-4 h-screen px-5 py-6 overflow-y-auto fixed left-0 top-0 bg-restro-green-light">

        <img src={theme === "dark" ? LogoDark : Logo} alt="logo" className="w-12 block mb-6" />
        {navbarItems.filter(item => {
          if (item.type === "text") return false;
          return true;
        }).map((item, index) => {
          if (item.type === "text") {
            return null;
          }

          if (item.type === "group") {
            const isOpen = openFlyout === item.path;
            return (
              <div key={`${item.path}-${index}`} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenFlyout(isOpen ? null : item.path)}
                  aria-expanded={isOpen}
                  aria-label={item.text}
                  className={clsx(
                    `w-12 h-12 flex items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none`,
                    {
                      "bg-restro-bg-hover-dark-mode font-medium text-white": theme === 'dark' && isActive(item.path),
                      "bg-restro-border-green-light font-medium text-black": theme !== 'black' && isActive(item.path),
                      "hover:bg-restro-bg-hover-dark-mode": theme === 'dark' && !isActive(item.path),
                      "hover:bg-restro-border-green-light": theme !== 'black' && !isActive(item.path),
                    }
                  )}
                >
                  {React.cloneElement(item.icon, {
                    className: clsx(
                      "transition-colors text-current",
                      {
                        'text-white': theme === 'dark' && isActive(item.path),
                        'text-black': theme !== 'black' && isActive(item.path),
                      }
                    ),
                  })}
                </button>

                {isOpen ? (
                  <div className="absolute left-14 top-0 z-50 w-56 rounded-2xl border border-restro-border-green bg-background p-2 shadow-xl">
                    <p className="px-3 py-2 text-xs font-bold uppercase tracking-wider text-restro-text">
                      {item.text}
                    </p>
                    {item.children.map((child) => (
                      <Link
                        key={child.path}
                        to={child.path}
                        onClick={() => setOpenFlyout(null)}
                        className={clsx(
                          "block rounded-xl px-3 py-2 text-sm transition hover:bg-restro-bg-gray",
                          isActive(child.path) ? "font-semibold text-restro-green" : "text-restro-text"
                        )}
                      >
                        {child.text}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          }

          return (
            <Link
              key={index}
              className={clsx(
                `w-12 h-12 flex items-center justify-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none`,
                {
                  "bg-restro-bg-hover-dark-mode font-medium text-white": theme === 'dark' && pathname.includes(item.path),
                  "bg-restro-border-green-light font-medium text-black": theme !== 'black' && pathname.includes(item.path),
                  "hover:bg-restro-bg-hover-dark-mode": theme === 'dark' && !pathname.includes(item.path),
                  "hover:bg-restro-border-green-light": theme !== 'black' && !pathname.includes(item.path),
                }
              )}
              to={item.path}
              aria-label={item.text}
            >
              {React.cloneElement(item.icon, {
                className: clsx(
                  "transition-colors text-current",
                  {
                    'text-white': theme === 'dark' && pathname.includes(item.path),
                    'text-black': theme !== 'black' && pathname.includes(item.path),
                  }
                ),
              })}
            </Link>
          );
        })}

        <button
          onClick={btnToggleNavbar}
          aria-label="Expand the navigation"
          className="w-12 h-12 flex items-center justify-center rounded-full transitionborder border-restro-green-light hover:bg-restro-border-green text-restro-text focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
        >
          <IconChevronRight stroke={iconStroke} />
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-screen">
      <div className="flex flex-col items-start gap-2 md:w-72  md:gap-3 h-screen px-5 py-6 overflow-y-auto fixed left-0 top-0 bg-restro-green-light">
        <img src={theme === 'dark' ? LogoDark : Logo} alt="logo" className="block w-12 md:w-auto md:h-14 mb-2 md:mb-6" />

        <div className="hidden md:flex items-center gap-2 w-full md:mb-6">
          <img
            src={AvatarImg}
            alt="avatar"
            className="md:w-12 md:h-12 rounded-full block"
          />
          <div>
            <p className="font-medium">{user.name}</p>
            <p className="text-xs text-gray-500">
              {new String(user.role).toUpperCase()}
              {user.designation && <span>, {user.designation}</span>}
            </p>
          </div>
        </div>

        {
          navbarItems.map((item, index) => {
            if (item.type == "text") {
              return (
                <p key={`section-${item.text}-${index}`} className="font-bold hidden md:block">
                  {item.text}
                </p>
              );
            }

            if (item.type == "group") {
              const isOpen = isGroupOpen(item);
              const groupActive = isActive(item.path);

              return (
                <div key={`group-${item.path}-${index}`} className="w-full">
                  <button
                    type="button"
                    onClick={() => toggleGroup(item)}
                    aria-expanded={isOpen}
                    aria-controls={`nav-group-${index}`}
                    className={clsx(
                      `w-12 h-12 md:w-full flex justify-center md:justify-normal items-center md:gap-1 md:px-4 md:py-3 rounded-full transition group focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none`,
                      {
                        'bg-restro-border-green-light font-medium': theme !== 'black' && groupActive,
                        'bg-restro-bg-hover-dark-mode font-medium text-white': theme === 'dark' && groupActive,
                        'hover:bg-restro-bg-hover-dark-mode hover:text-white': theme === 'dark' && !groupActive,
                        'hover:bg-restro-border-green-light': theme !== 'black' && !groupActive,
                        'text-white': theme === 'dark' && !groupActive,
                        'text-black': theme === 'dark' && groupActive,
                        'text-restro-text-light-mode hover:text-black': theme !== 'black',
                      }
                    )}
                  >
                    {React.cloneElement(item.icon, {
                      className: clsx(
                        'transition-colors',
                        {
                          'text-white group-hover:text-white hover:text-white': theme === 'dark',
                          'text-black': theme !== 'black',
                        }
                      ),
                    })}
                    <p
                      className={clsx(
                        'hidden md:block transition-colors',
                        {
                          'text-white group-hover:text-white hover:text-white': theme === 'dark',
                          'text-gray-900 group-hover:text-black': theme !== 'black',
                          'text-black': theme !== 'black' && groupActive,
                        }
                      )}
                    >
                      {item.text}
                    </p>
                    <IconChevronDown
                      stroke={iconStroke}
                      size={16}
                      aria-hidden="true"
                      className={clsx(
                        "hidden md:block ml-auto transition-transform",
                        isOpen && "rotate-180"
                      )}
                    />
                  </button>

                  <ul
                    id={`nav-group-${index}`}
                    hidden={!isOpen}
                    className="hidden md:block mt-1 ml-4 border-l border-restro-border-green pl-2"
                  >
                    {item.children.map((child) => (
                      <li key={child.path}>
                        <Link
                          to={child.path}
                          className={clsx(
                            "block rounded-lg px-3 py-2 text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
                            isActive(child.path)
                              ? theme === 'dark'
                                ? "bg-restro-bg-hover-dark-mode font-semibold text-white"
                                : "bg-restro-border-green-light font-semibold text-restro-green-dark"
                              : theme === 'dark'
                                ? "text-restro-text hover:bg-restro-bg-hover-dark-mode hover:text-white"
                                : "text-restro-text hover:bg-restro-border-green-light hover:text-restro-green-dark"
                          )}
                        >
                          {child.text}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            }

            return (

              <Link
                key={index}
                to={item.path}
                className={clsx(
                  `w-12 h-12 md:w-full flex justify-center md:justify-normal items-center md:gap-1 md:px-4 md:py-3 rounded-full transition group focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green motion-reduce:transition-none`,
                  {
                    'bg-restro-border-green-light font-medium': theme !== 'black' && pathname.includes(item.path),
                    'bg-restro-bg-hover-dark-mode font-medium text-white': theme === 'dark' && pathname.includes(item.path),
                    'hover:bg-restro-bg-hover-dark-mode hover:text-white': theme === 'dark' && !pathname.includes(item.path),
                    'hover:bg-restro-border-green-light': theme !== 'black' && !pathname.includes(item.path),
                    'text-white': theme === 'dark' && !pathname.includes(item.path),
                    'text-black': theme === 'dark' && pathname.includes(item.path),
                    'text-restro-text-light-mode hover:text-black': theme !== 'black',
                  }
                )}
              >
                {React.cloneElement(item.icon, {
                  className: clsx(
                    'transition-colors',
                    {
                      'text-white group-hover:text-white hover:text-white': theme === 'dark',
                      'text-black': theme !== 'black',
                    }
                  ),
                })}
                <p
                  className={clsx(
                    'hidden md:block transition-colors',
                    {
                      'text-white group-hover:text-white hover:text-white': theme === 'dark',
                      'text-gray-900 group-hover:text-black': theme !== 'black',
                      'text-black': theme !== 'black' && pathname.includes(item.path),
                    }
                  )}
                >
                  {item.text}
                </p>
              </Link>

            );
          })
        }
      </div>

      <button
        onClick={btnToggleNavbar}
        aria-label="Collapse the navigation"
        className="w-9 h-9 hidden md:flex items-center justify-center rounded-full border transition bg-restro-green-light border-restro-border-green dark:bg-restro-gray hover:bg-gray-100 dark:hover:bg-restro-button-hover text-gray-500 fixed bottom-4 left-[17.5rem] -translate-x-1/2 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
      >
        <IconChevronLeft stroke={iconStroke} size={18} />
      </button>
    </div>
  );
}
