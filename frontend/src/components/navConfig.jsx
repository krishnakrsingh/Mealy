/**
 * Calm, role-focused sidebar navigation configuration and RBAC/plan filtering.
 *
 * Organized around real restaurant shifts instead of raw backend routers:
 *   Today · Service · Kitchen · Menu & Stock · Guests · Insights · Close & Tax · Settings
 *
 * Offline sync lives in the top-bar connectivity pill (AppBar.jsx), and
 * developer/SRE diagnostics (Ops Health, Client Errors, Feature Flags, etc.)
 * stay out of the restaurant staff sidebar.
 */
import React from "react";
import {
  IconArmchair2,
  IconBellRinging,
  IconBuildingWarehouse,
  IconCash,
  IconChartArea,
  IconChefHat,
  IconClockHour4,
  IconCoin,
  IconDeviceIpadHorizontal,
  IconFileInvoice,
  IconFriends,
  IconGift,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconReceiptRefund,
  IconSettings2,
  IconSparkles,
  IconStars,
  IconToolsKitchen2,
  IconToolsKitchen3,
  IconTruckDelivery,
} from "@tabler/icons-react";
import { iconStroke } from "../config/config";
import { PLAN_FEATURES } from "../config/scopes";
import { PERMISSIONS } from "../config/permissions";
import { hasPermission } from "../helpers/permissionHelper";
import { FEATURE_ROUTES } from "../config/featureRoutes";

export const getNavbarItems = (t) => [
  // ── Today ────────────────────────────────────────────────────────────────
  {
    type: "link",
    text: t("navbar.dashboard"),
    icon: <IconLayoutDashboard stroke={iconStroke} />,
    path: "/dashboard/home",
    scopes: [PERMISSIONS.DASHBOARD_VIEW],
    features: [PLAN_FEATURES.DASHBOARD],
  },

  // ── Service (front-of-house rush) ────────────────────────────────────────
  { type: "text", text: "Service" },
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
    scopes: [PERMISSIONS.POS_ACCESS, PERMISSIONS.POS_TABLE_MANAGE],
    features: [PLAN_FEATURES.POS],
  },
  {
    type: "link",
    text: t("navbar.orders"),
    icon: <IconToolsKitchen3 stroke={iconStroke} />,
    path: "/dashboard/orders",
    scopes: [PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW],
    features: [PLAN_FEATURES.POS],
  },
  {
    type: "link",
    text: "Tables",
    icon: <IconLayoutGrid stroke={iconStroke} />,
    path: FEATURE_ROUTES.dining.floorPlan,
    scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.POS_TABLE_MANAGE, PERMISSIONS.RESERVATIONS_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.POS, PLAN_FEATURES.RESERVATIONS],
  },
  {
    type: "link",
    text: t("navbar.reservation"),
    icon: <IconArmchair2 stroke={iconStroke} />,
    path: "/dashboard/reservation",
    scopes: [PERMISSIONS.RESERVATIONS_VIEW, PERMISSIONS.RESERVATIONS_MANAGE],
    features: [PLAN_FEATURES.RESERVATIONS],
  },
  {
    type: "link",
    text: t("navbar.waitlist"),
    icon: <IconClockHour4 stroke={iconStroke} />,
    path: FEATURE_ROUTES.dining.waitlist,
    scopes: [PERMISSIONS.RESERVATIONS_VIEW, PERMISSIONS.RESERVATIONS_MANAGE],
    features: [PLAN_FEATURES.RESERVATIONS],
  },
  {
    type: "link",
    text: t("navbar.delivery"),
    icon: <IconTruckDelivery stroke={iconStroke} />,
    path: FEATURE_ROUTES.delivery.board,
    scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.SETTINGS],
  },

  // ── Kitchen ──────────────────────────────────────────────────────────────
  { type: "text", text: "Kitchen" },
  {
    type: "link",
    text: t("navbar.kitchen"),
    icon: <IconChefHat stroke={iconStroke} />,
    path: "/dashboard/kitchen",
    scopes: [PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_DISPLAY_MANAGE],
    features: [PLAN_FEATURES.KITCHEN],
  },
  {
    type: "link",
    text: t("navbar.kitchen_stations"),
    icon: <IconToolsKitchen2 stroke={iconStroke} />,
    path: FEATURE_ROUTES.kitchen.stations,
    scopes: [PERMISSIONS.KITCHEN_STATIONS_MANAGE],
    features: [PLAN_FEATURES.KITCHEN],
  },

  // ── Menu & Stock ─────────────────────────────────────────────────────────
  { type: "text", text: "Menu & Stock" },
  {
    type: "group",
    text: "Menu",
    icon: <IconToolsKitchen2 stroke={iconStroke} />,
    path: "/dashboard/settings/menu-items",
    scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.SETTINGS_GENERAL, PERMISSIONS.POS_ACCESS],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.POS],
    children: [
      {
        text: "Dishes & Recipes",
        path: "/dashboard/settings/menu-items",
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.SETTINGS_GENERAL],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.channel_menus"),
        path: "/dashboard/channels/menus",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.takeaway_board"),
        path: "/dashboard/channels/takeaway",
        scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS],
        features: [PLAN_FEATURES.ORDERS, PLAN_FEATURES.POS],
      },
      {
        text: "Scan Menu Photo ✨",
        path: "/dashboard/ai/import",
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.INVENTORY_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.INVENTORY],
      },
    ],
  },
  {
    type: "link",
    text: t("navbar.inventory"),
    icon: <IconBuildingWarehouse stroke={iconStroke} />,
    path: "/dashboard/inventory",
    scopes: [PERMISSIONS.INVENTORY_VIEW, PERMISSIONS.INVENTORY_ITEMS_MANAGE],
    features: [PLAN_FEATURES.INVENTORY],
  },

  // ── Guests ───────────────────────────────────────────────────────────────
  { type: "text", text: "Guests" },
  {
    type: "link",
    text: t("navbar.customers"),
    icon: <IconFriends stroke={iconStroke} />,
    path: "/dashboard/customers",
    scopes: [PERMISSIONS.CUSTOMERS_VIEW, PERMISSIONS.CUSTOMERS_UPDATE],
    features: [PLAN_FEATURES.CUSTOMERS],
  },
  {
    type: "link",
    text: t("navbar.loyalty"),
    icon: <IconGift stroke={iconStroke} />,
    path: FEATURE_ROUTES.dining.loyalty,
    scopes: [PERMISSIONS.CUSTOMERS_LOYALTY_MANAGE, PERMISSIONS.CUSTOMERS_VIEW],
    features: [PLAN_FEATURES.MEMBERSHIP, PLAN_FEATURES.CUSTOMERS],
  },
  {
    type: "link",
    text: t("navbar.feedbacks"),
    icon: <IconStars stroke={iconStroke} />,
    path: "/dashboard/feedbacks",
    scopes: [PERMISSIONS.FEEDBACK_VIEW],
    features: [PLAN_FEATURES.FEEDBACK],
  },

  // ── Insights ─────────────────────────────────────────────────────────────
  { type: "text", text: "Insights" },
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
    text: "Ask Mealy AI",
    icon: <IconSparkles stroke={iconStroke} />,
    path: "/dashboard/ai/assistant",
    scopes: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.DASHBOARD, PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
  },

  // ── Close & Tax ──────────────────────────────────────────────────────────
  { type: "text", text: "Close & Tax" },
  {
    type: "link",
    text: t("navbar.day_close"),
    icon: <IconCoin stroke={iconStroke} />,
    path: FEATURE_ROUTES.billing.dayClose,
    scopes: [PERMISSIONS.BILLING_DAY_CLOSE_EXECUTE],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    type: "link",
    text: t("navbar.cash_session"),
    icon: <IconCash stroke={iconStroke} />,
    path: FEATURE_ROUTES.billing.cashSession,
    scopes: [PERMISSIONS.FINANCE_CASH_SESSION_VIEW, PERMISSIONS.POS_CASH_SESSION_MANAGE],
    features: [PLAN_FEATURES.POS],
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
    type: "link",
    text: t("navbar.refunds"),
    icon: <IconReceiptRefund stroke={iconStroke} />,
    path: FEATURE_ROUTES.billing.refunds,
    scopes: [PERMISSIONS.BILLING_REFUNDS_MANAGE],
    features: [PLAN_FEATURES.SETTINGS],
  },

  // ── Settings Hub (all configuration tucked cleanly in one collapsible) ───
  {
    type: "group",
    text: t("navbar.settings"),
    icon: <IconSettings2 stroke={iconStroke} />,
    path: "/dashboard/settings",
    scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.STAFF_VIEW],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.USER],
    children: [
      {
        text: "Store & General",
        path: "/dashboard/settings",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.outlets"),
        path: FEATURE_ROUTES.core.outlets,
        scopes: [PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.users"),
        path: "/dashboard/users",
        scopes: [PERMISSIONS.STAFF_VIEW],
        features: [PLAN_FEATURES.USER],
      },
      {
        text: t("navbar.roles"),
        path: FEATURE_ROUTES.core.roles,
        scopes: [PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_ROLES_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.staff_invites"),
        path: FEATURE_ROUTES.core.staffInvites,
        scopes: [PERMISSIONS.STAFF_INVITE, PERMISSIONS.STAFF_CREATE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.gateways"),
        path: "/dashboard/payments/gateways",
        scopes: [PERMISSIONS.GATEWAYS_VIEW, PERMISSIONS.GATEWAYS_MANAGE],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.discounts"),
        path: FEATURE_ROUTES.billing.discounts,
        scopes: [PERMISSIONS.BILLING_DISCOUNTS_MANAGE],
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
      {
        text: t("navbar.printers"),
        path: FEATURE_ROUTES.kitchen.printers,
        scopes: [PERMISSIONS.SETTINGS_VIEW, PERMISSIONS.KITCHEN_VIEW],
        features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.KITCHEN],
      },
      {
        text: t("navbar.kds_settings"),
        path: FEATURE_ROUTES.kitchen.kdsSettings,
        scopes: [PERMISSIONS.KITCHEN_DISPLAY_MANAGE],
        features: [PLAN_FEATURES.KITCHEN, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.kiosk_settings"),
        path: "/dashboard/channels/kiosk-settings",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.import"),
        path: "/dashboard/dataops/import",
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
        text: t("navbar.two_factor"),
        path: "/dashboard/platform/two-factor",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.audit_log"),
        path: FEATURE_ROUTES.core.auditLog,
        scopes: [PERMISSIONS.SETTINGS_AUDIT, PERMISSIONS.REPORTS_VIEW],
        features: [PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
      },
      {
        text: t("navbar.setup_wizard"),
        path: "/dashboard/platform/setup-wizard",
        scopes: [PERMISSIONS.SETTINGS_VIEW],
        features: [PLAN_FEATURES.SETTINGS],
      },
    ],
  },
];

/**
 * `true` when the user may see the item.
 *
 * @param {{scopes?: string[], features?: string[]}} item
 * @param {object} user
 */
export function canSeeItem(item, user) {
  const { planFeatures } = user || {};
  const userPlanFeatures = Array.isArray(planFeatures)
    ? planFeatures
    : typeof planFeatures === "string"
      ? planFeatures.split(",")
      : [];

  const requiredFeatures = item.features || [];
  if (
    requiredFeatures.length > 0 &&
    !requiredFeatures.some((feature) => userPlanFeatures.includes(feature))
  ) {
    return false;
  }

  const requirements = item.permissions || item.scopes || [];
  if (requirements.length === 0) return false;

  return hasPermission(user, requirements);
}

/**
 * Remove the items the user may not see, and drop empty section headers so
 * cashiers and chefs never see orphaned titles like "Close & Tax".
 *
 * @param {Array<object>} items
 * @param {object} user
 * @returns {Array<object>}
 */
export function filterNavbarItems(items, user) {
  const visible = items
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

  // Strip section headings that have no visible items before the next heading
  return visible.filter((item, idx) => {
    if (item.type !== "text") return true;
    const next = visible[idx + 1];
    return Boolean(next && next.type !== "text");
  });
}
