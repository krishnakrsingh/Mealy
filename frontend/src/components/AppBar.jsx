import {
  IconArmchair,
  IconArmchair2,
  IconBook,
  IconChartArea,
  IconChefHat,
  IconChevronDown,
  IconChevronRight,
  IconCommand,
  IconDeviceTablet,
  IconDevices,
  IconFileInvoice,
  IconFriends,
  IconInfoSquareRounded,
  IconLayoutDashboard,
  IconLifebuoy,
  IconLogout,
  IconPrinter,
  IconReceiptTax,
  IconSearch,
  IconSparkles,
  IconToolsKitchen3,
  IconUser,
  IconUsersGroup,
  IconWifi,
  IconWifiOff,
  IconX,
} from "@tabler/icons-react";
import { Fragment, useEffect, useState } from "react";
import { iconStroke } from "../config/config";
import AvatarImg from "../assets/avatar.svg";
import { Menu, Transition } from "@headlessui/react";
import { signOut } from "../controllers/auth.controller";
import { toast } from "react-hot-toast";
import { Link, useNavigate } from "react-router-dom";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { PLAN_FEATURES } from "../config/scopes";
import { PERMISSIONS } from "../config/permissions";
import { hasPermission } from "../helpers/permissionHelper";
import AppBarDropdown from "./AppBarDropdown";
import { useTranslation } from "react-i18next";
import { useTheme } from "../contexts/ThemeContext";

export default function AppBar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const { theme } = useTheme();

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    const down = (e) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        btnShowSearchModal();
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const user = getUserDetailsInLocalStorage();
  const { role: userRole, planFeatures } = user || {};
  const userPlanFeatures = Array.isArray(planFeatures)
  ? planFeatures
  : (typeof planFeatures === "string" ? planFeatures.split(",") : []);

  const btnLogout = async () => {
    try {
      toast.loading("Please wait...");
      const response = await signOut();
      if (response.status == 200) {
        toast.dismiss();
        toast.success(response.data.message);
        navigate("/login", { replace: true });
      }
    } catch (error) {
      const message =
        error?.response?.data?.message || "Something went wrong! Try later!";
      console.error(error);
      toast.dismiss();
      toast.error(message);
    }
  };

  const btnShowSearchModal = () => {
    document.getElementById("search-modal").showModal();
  };

  const searchItems = [
    {
      title: t("appbar.dashboard"),
      description: "",
      icon: <IconLayoutDashboard stroke={iconStroke} />,
      link: "/dashboard/home",
      scopes: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW],
      features: [PLAN_FEATURES.DASHBOARD],
    },
    {
      title: t("appbar.pos"),
      description: "",
      icon: <IconDeviceTablet stroke={iconStroke} />,
      link: "/dashboard/pos",
      scopes: [PERMISSIONS.POS_ACCESS],
      features: [PLAN_FEATURES.POS],
    },
    {
      title: t("appbar.kitchen"),
      description: "",
      icon: <IconChefHat stroke={iconStroke} />,
      link: "/dashboard/kitchen",
      scopes: [PERMISSIONS.KITCHEN_VIEW, PERMISSIONS.KITCHEN_KOT_VIEW, PERMISSIONS.KITCHEN_DISPLAY_MANAGE],
      features: [PLAN_FEATURES.KITCHEN],
    },
    {
      title: t("appbar.orders"),
      description: "",
      icon: <IconToolsKitchen3 stroke={iconStroke} />,
      link: "/dashboard/orders",
      scopes: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.POS_ACCESS],
      features: [PLAN_FEATURES.ORDERS],
    },
    {
      title: t("appbar.reservations"),
      description: "",
      icon: <IconArmchair2 stroke={iconStroke} />,
      link: "/dashboard/reservation",
      scopes: [PERMISSIONS.RESERVATIONS_VIEW],
      features: [PLAN_FEATURES.RESERVATIONS],
    },
    {
      title: t("appbar.customers"),
      description: "",
      icon: <IconFriends stroke={iconStroke} />,
      link: "/dashboard/customers",
      scopes: [PERMISSIONS.CUSTOMERS_VIEW],
      features: [PLAN_FEATURES.CUSTOMERS],
    },
    {
      title: t("appbar.invoices"),
      description: "",
      icon: <IconFileInvoice stroke={iconStroke} />,
      link: "/dashboard/invoices",
      scopes: [PERMISSIONS.BILLING_VIEW, PERMISSIONS.FINANCE_VIEW],
      features: [PLAN_FEATURES.INVOICES],
    },
    {
      title: t("appbar.users"),
      description: "",
      icon: <IconUsersGroup stroke={iconStroke} />,
      link: "/dashboard/users",
      scopes: [PERMISSIONS.STAFF_VIEW],
      features: [PLAN_FEATURES.SETTINGS],
    },
    {
      title: t("appbar.reports"),
      description: "",
      icon: <IconChartArea stroke={iconStroke} />,
      link: "/dashboard/reports",
      scopes: [PERMISSIONS.REPORTS_VIEW],
      features: [PLAN_FEATURES.REPORTS],
    },
    {
      title: t("appbar.store_settings"),
      description: "",
      icon: <IconInfoSquareRounded stroke={iconStroke} />,
      link: "/dashboard/settings",
      scopes: [PERMISSIONS.SETTINGS_STORE, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.SETTINGS],
    },
    {
      title: t("appbar.print_settings"),
      description: "",
      icon: <IconPrinter stroke={iconStroke} />,
      link: "/dashboard/settings/print-settings",
      scopes: [PERMISSIONS.SETTINGS_PRINTING, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.SETTINGS],
    },
    {
      title: t("appbar.store_tables"),
      description: "",
      icon: <IconArmchair2 stroke={iconStroke} />,
      link: "/dashboard/settings/tables",
      scopes: [PERMISSIONS.POS_TABLE_MANAGE, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.SETTINGS],
    },
    {
      title: t("appbar.menu_items"),
      description: "",
      icon: <IconBook stroke={iconStroke} />,
      link: "/dashboard/settings/menu-items",
      scopes: [PERMISSIONS.SETTINGS_GENERAL, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.SETTINGS],
    },
    {
      title: t("appbar.tax_setup"),
      description: "",
      icon: <IconReceiptTax stroke={iconStroke} />,
      link: "/dashboard/settings/tax-setup",
      scopes: [PERMISSIONS.SETTINGS_TAXES, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.SETTINGS],
    },
    {
      title: t("appbar.devices"),
      description: "",
      icon: <IconDevices stroke={iconStroke} />,
      link: "/dashboard/devices",
      scopes: [],
      features: [],
    },
    {
      title: t("appbar.profile"),
      description: "",
      icon: <IconUser stroke={iconStroke} />,
      link: "/dashboard/profile",
      scopes: [],
      features: [],
    },
    {
      title: t("appbar.support"),
      description: "",
      icon: <IconLifebuoy stroke={iconStroke} />,
      link: "/dashboard/contact-support",
      scopes: [],
      features: [],
    },
    {
      title: "Ask Mealy AI",
      description: "Query live sales, stock & shift data",
      icon: <IconSparkles stroke={iconStroke} />,
      link: "/dashboard/ai/assistant",
      scopes: [PERMISSIONS.DASHBOARD_VIEW, PERMISSIONS.REPORTS_VIEW, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.DASHBOARD, PLAN_FEATURES.REPORTS, PLAN_FEATURES.SETTINGS],
    },
    {
      title: "Sync & Offline Status",
      description: "Queued offline orders & conflict queue",
      icon: <IconWifi stroke={iconStroke} />,
      link: "/dashboard/offline/sync-status",
      scopes: [PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW],
      features: [PLAN_FEATURES.POS, PLAN_FEATURES.SETTINGS],
    },
  ];

  return (
    <>
      <div className="flex items-center justify-between px-4 py-3 border-b w-full sticky top-0 backdrop-blur-md z-[9999] border-mealy-border-green">
        {/* search */}
        <button
          onClick={btnShowSearchModal}
          aria-label={t("appbar.search_placeholder")}
          className="rounded-full flex items-center px-3 py-2 gap-2 bg-mealy-green-light text-mealy-text focus:outline-none focus-visible:ring-2 focus-visible:ring-mealy-green"
        >
          <IconSearch stroke={iconStroke} />
          <div
            type="text"
            className="bg-transparent outline-none text-start w-48 md:flex items-center justify-between hidden"
            placeholder={t('appbar.search_placeholder')}
          >
            <p>{t('appbar.search_placeholder')}</p>
            <div className="flex items-center gap-2">
              <div className="kbd kbd-sm rounded-lg"><IconCommand stroke={iconStroke} size={20}/></div>
              <div className="kbd kbd-sm rounded-lg">K</div>
            </div>
          </div>
        </button>
        {/* search */}

        {/* connectivity + profile */}
        <div className="flex items-center gap-3">
          {hasPermission(user, [PERMISSIONS.POS_ACCESS, PERMISSIONS.SETTINGS_VIEW]) ? (
            <Link
              to="/dashboard/offline/sync-status"
              title={isOnline ? "Online — click for sync status" : "Offline — queued orders will sync on reconnect"}
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium border transition ${
                isOnline
                  ? "border-mealy-border-green text-mealy-green bg-mealy-green-light hover:bg-mealy-button-hover"
                  : "border-amber-400 text-amber-700 bg-amber-50 dark:bg-amber-950/40 dark:text-amber-300"
              }`}
            >
              {isOnline ? <IconWifi size={14} stroke={2} /> : <IconWifiOff size={14} stroke={2} />}
              <span>{isOnline ? "Online" : "Offline"}</span>
            </Link>
          ) : null}
          <AppBarDropdown />
        </div>
        {/* connectivity + profile */}
      </div>

      <dialog id="search-modal" className="modal">
        <div className="modal-box max-h-96 relative rounded-2xl">
          <div className= "flex items-center justify-between gap-4 sticky top-0 text-mealy-text">
            <input type="search" className="input input-bordered w-full rounded-2xl outline-none focus:ring-0" placeholder={t('appbar.search_placeholder')} autoFocus value={search} onChange={e=>setSearch(e.target.value)} />

            <div>
              <form method="dialog">
                {/* if there is a button in form, it will close the modal */}
                <button className="btn btn-circle" aria-label={t("appbar.press_esc_to_close")}>
                  <IconX stroke={iconStroke} />
                </button>
              </form>
            </div>
          </div>

          <div className="my-4">
            <form method="dialog">
            {
              searchItems
              .filter(item => {
                const requiredScopes = item.features;

                if(requiredScopes?.length == 0) {
                  return true;
                }
                 return requiredScopes?.some(scope => userPlanFeatures.includes(scope))
              })
              .filter((navItem)=>{
                const requiredScopes = navItem.scopes;
                if(!requiredScopes || requiredScopes.length == 0) {
                  return true;
                }

                return hasPermission(user, requiredScopes);
              })
              .filter((item)=>item.title.toLowerCase().includes(search.trim().toLowerCase())).map((item, index)=>{
                return <button
                  onClick={()=>navigate(item.link)}
                  key={index}
                  className="flex items-center w-full gap-2 px-4 py-3 mb-2 transition active:scale-90 rounded-2xl justify-between hover:bg-mealy-button-hover"
                >
                  <div className="flex items-center w-full transition-colors">
                    <div className="mr-2">
                      {item.icon}
                    </div>
                    <div className="flex-1 text-start">
                      <p className="transition-colors">{item.title}</p>
                      <p className="text-xs">{item.description}</p>
                    </div>
                    <div>
                      <IconChevronRight stroke={iconStroke} />
                    </div>
                  </div>
                </button>
              })
            }
            </form>
          </div>

          <p className="py-4 text-sm text-center text-slate-400">
            {t('appbar.press_esc_to_close')}
          </p>
        </div>
      </dialog>
    </>
  );
}
