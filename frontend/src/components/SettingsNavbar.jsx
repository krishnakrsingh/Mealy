import React from "react";
import { iconStroke } from "../config/config";
import { Link, useLocation } from "react-router-dom";
import { clsx } from "clsx";
import {
  IconArmchair2,
  IconBellRinging,
  IconBook,
  IconBuildingStore,
  IconCreditCard,
  IconDevices,
  IconInfoSquareRounded,
  IconLifebuoy,
  IconPercentage,
  IconPrinter,
  IconReceiptTax,
  IconShieldCheck,
  IconTool,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../contexts/ThemeContext";
import { PLAN_FEATURES } from "../config/scopes";
import { PERMISSIONS } from "../config/permissions";
import { FEATURE_ROUTES } from "../config/featureRoutes";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { hasPermission } from "../helpers/permissionHelper";

/**
 * The navigation of the settings.
 *
 * Every entry carries the scopes and the plan features it needs, exactly like
 * the main navigation, so a user without the permission never sees the
 * screen.
 */
const getSettingsItems = (t) => [
  {
    icon: <IconInfoSquareRounded stroke={iconStroke} />,
    text: t("settings.details"),
    path: "/dashboard/settings",
    scopes: [PERMISSIONS.SETTINGS_STORE, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconPrinter stroke={iconStroke} />,
    text: t("settings.print_settings"),
    path: "/dashboard/settings/print-settings",
    scopes: [PERMISSIONS.SETTINGS_PRINTING, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconArmchair2 stroke={iconStroke} />,
    text: t("settings.tables"),
    path: "/dashboard/settings/tables",
    scopes: [PERMISSIONS.POS_TABLE_MANAGE, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconBook stroke={iconStroke} />,
    text: t("settings.menu_items"),
    path: "/dashboard/settings/menu-items",
    scopes: [PERMISSIONS.SETTINGS_GENERAL, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconReceiptTax stroke={iconStroke} />,
    text: t("settings.tax_setup"),
    path: "/dashboard/settings/tax-setup",
    scopes: [PERMISSIONS.SETTINGS_TAXES, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconCreditCard stroke={iconStroke} />,
    text: t("settings.payment_types"),
    path: "/dashboard/settings/payment-types",
    scopes: [PERMISSIONS.SETTINGS_PAYMENT_TYPES, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconPercentage stroke={iconStroke} />,
    text: t("navbar.gst_settings"),
    path: FEATURE_ROUTES.billing.gstSettings,
    scopes: [PERMISSIONS.SETTINGS_TAXES, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconTool stroke={iconStroke} />,
    text: t("navbar.number_policies"),
    path: FEATURE_ROUTES.billing.numberPolicies,
    scopes: [PERMISSIONS.SETTINGS_STORE, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconPrinter stroke={iconStroke} />,
    text: t("navbar.print_templates"),
    path: FEATURE_ROUTES.kitchen.printTemplates,
    scopes: [PERMISSIONS.SETTINGS_PRINTING, PERMISSIONS.KITCHEN_PRINT_MANAGE],
    features: [PLAN_FEATURES.SETTINGS, PLAN_FEATURES.KITCHEN],
  },
  {
    icon: <IconTool stroke={iconStroke} />,
    text: t("navbar.kitchen_stations"),
    path: FEATURE_ROUTES.kitchen.stations,
    scopes: [PERMISSIONS.KITCHEN_STATIONS_MANAGE, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.KITCHEN],
  },
  {
    icon: <IconBuildingStore stroke={iconStroke} />,
    text: t("navbar.outlets"),
    path: FEATURE_ROUTES.core.outlets,
    scopes: [PERMISSIONS.SETTINGS_OUTLETS, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconShieldCheck stroke={iconStroke} />,
    text: t("navbar.roles"),
    path: FEATURE_ROUTES.core.roles,
    scopes: [PERMISSIONS.SETTINGS_ROLES, PERMISSIONS.STAFF_ROLES_MANAGE],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconShieldCheck stroke={iconStroke} />,
    text: t("navbar.feature_flags"),
    path: FEATURE_ROUTES.core.featureFlags,
    scopes: [PERMISSIONS.SETTINGS_FEATURE_FLAGS, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconShieldCheck stroke={iconStroke} />,
    text: t("navbar.staff_invites"),
    path: FEATURE_ROUTES.core.staffInvites,
    scopes: [PERMISSIONS.STAFF_INVITE, PERMISSIONS.STAFF_CREATE],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconShieldCheck stroke={iconStroke} />,
    text: t("navbar.audit_log"),
    path: FEATURE_ROUTES.core.auditLog,
    scopes: [PERMISSIONS.SETTINGS_AUDIT, PERMISSIONS.REPORTS_VIEW],
    features: [PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconBellRinging stroke={iconStroke} />,
    text: t("navbar.integrations"),
    path: FEATURE_ROUTES.analytics.integrations,
    scopes: [PERMISSIONS.SETTINGS_GENERAL, PERMISSIONS.SETTINGS_VIEW],
    features: [PLAN_FEATURES.SETTINGS],
  },
  {
    icon: <IconDevices stroke={iconStroke} />,
    text: t("settings.devices"),
    path: "/dashboard/settings/devices",
    scopes: [],
    features: [],
  },
  {
    icon: <IconLifebuoy stroke={iconStroke} />,
    text: t("settings.contact_support"),
    path: "/dashboard/settings/contact-support",
    scopes: [],
    features: [],
  },
];

export default function SettingsNavbar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { theme } = useTheme();
  const user = getUserDetailsInLocalStorage();

  const { role: userRole, planFeatures } = user || {};
  const userPlanFeatures = Array.isArray(planFeatures)
    ? planFeatures
    : (typeof planFeatures === "string" ? planFeatures.split(",") : []);

  const items = getSettingsItems(t).filter((item) => {
    const requiredFeatures = item.features || [];
    if (requiredFeatures.length > 0 && !requiredFeatures.some((feature) => userPlanFeatures.includes(feature))) {
      return false;
    }
    const requiredScopes = item.scopes || [];
    if (requiredScopes.length === 0) return true;
    return hasPermission(user, requiredScopes);
  });

  return (
    <div className='w-20 md:w-60 h-full overflow-y-auto border-r md:px-4 py-3 flex items-center flex-col gap-1 md:gap-3 sticky  left-0 top-20 border-restro-border-green'>
      {items.map((item, index) => {
        const isActive = item.path === pathname;
        return (
          <Link
            to={item.path}
            key={`${item.path}-${index}`}
            aria-current={isActive ? "page" : undefined}
            className={clsx(
              "w-12 h-12 md:w-full md:h-auto md:min-w-fit flex items-center justify-center md:justify-normal gap-1 md:px-4 md:py-3 rounded-full transition group focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green",
              isActive
                ? theme === "dark"
                  ? "bg-[#353535] text-white font-medium"
                  : "bg-restro-border-green-light font-medium text-restro-green-dark"
                : theme === "dark"
                  ? "text-white hover:bg-[#353535]"
                  : "text-restro-green-dark hover:bg-restro-border-green-light"
            )}
          >
            <span className={clsx(
              "transition-colors",
              isActive
                ? theme === "dark" ? "text-white" : "text-restro-green-dark"
                : theme === "dark"
                  ? "text-white"
                  : ""
            )}>
              {React.cloneElement(item.icon, {
                className: "w-6 h-6",
              })}
            </span>
            <p className={clsx(
              "hidden md:block transition-colors",
              isActive
                ? theme === "dark" ? "text-white" : "text-restro-green-dark"
                : theme === "dark"
                  ? "text-white"
                  : ""
            )}>
              {item.text}
            </p>
          </Link>
        );
      })}
    </div>
  );
}
