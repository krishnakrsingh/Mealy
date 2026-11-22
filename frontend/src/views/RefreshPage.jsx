import { useEffect } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useNavigate } from "react-router-dom";
import { signIn, signOut } from "../controllers/auth.controller";
import {
  clearUserDetailsInLocalStorage,
  getUserDetailsInLocalStorage,
  saveUserDetailsInLocalStorage,
} from "../helpers/UserDetails";
import Cookie from "js-cookie";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { getDefaultDashboardRoute } from "../helpers/routeHelper";

// One-click demo logins are a testing convenience only. Fail closed in
// production: available in dev builds or with VITE_ENABLE_DEMO_LOGIN=true.
const DEMO_LOGIN_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEMO_LOGIN === "true";

export default function RefreshPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();

  useEffect(() => {
    clearUserDetailsInLocalStorage();
    Cookie.remove("restroprosaas__authenticated");
    const timer = setTimeout(() => {
      navigate("/login", { replace: true });
    }, 1200);
    return () => clearTimeout(timer);
  }, [navigate]);

  const handleTryAgain = () => {
    clearUserDetailsInLocalStorage();
    Cookie.remove("restroprosaas__authenticated");
    navigate("/login", { replace: true });
  };

  const btnLogout = async () => {
    try {
      toast.loading(t("refresh_page.buttons.login_again"));
      await signOut().catch(() => {});
    } finally {
      clearUserDetailsInLocalStorage();
      Cookie.remove("restroprosaas__authenticated");
      toast.dismiss();
      navigate("/login", { replace: true });
    }
  };

  const handleQuickLogin = async (username, password) => {
    if (!DEMO_LOGIN_ENABLED) return;
    try {
      toast.loading("Signing in...");
      clearUserDetailsInLocalStorage();
      Cookie.remove("restroprosaas__authenticated");
      const res = await signIn(username, password);
      if (res.status === 200) {
        toast.dismiss();
        toast.success("Login Successful!");
        const result = res.data.user;
        let planFeatures = [];
        try {
          if (Array.isArray(result?.features)) planFeatures = result.features;
          else if (typeof result?.features === "string") planFeatures = JSON.parse(result.features);
        } catch { planFeatures = []; }

        let features_description = null;
        try {
          if (typeof result?.features_description === "string") {
            features_description = JSON.parse(result.features_description);
          } else {
            features_description = result?.features_description || null;
          }
        } catch { features_description = null; }

        const user = {
          ...result,
          planFeatures,
          features_description,
        };
        saveUserDetailsInLocalStorage(user);
        navigate(getDefaultDashboardRoute(user), { replace: true });
      }
    } catch (e) {
      toast.dismiss();
      toast.error(e?.response?.data?.message || "Login failed");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 px-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-lg p-8 text-center">
        
        {/* Icon */}
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-100">
          <IconAlertTriangle className="h-7 w-7 text-red-600" />
        </div>

        {/* Title */}
        <h1 className="text-2xl font-semibold text-gray-900">
          {t("refresh_page.title")}
        </h1>

        {/* Description */}
        <p className="mt-3 text-sm text-gray-600 leading-relaxed">
          {t("refresh_page.description")}
        </p>

        {/* Actions */}
        <div className="mt-8 flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={handleTryAgain}
            className="flex items-center justify-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-100 transition text-sm font-medium"
          >
            {t("refresh_page.buttons.refresh")}
          </button>

          <button
            onClick={btnLogout}
            className="flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-white hover:bg-emerald-700 transition text-sm font-medium"
          >
            {t("refresh_page.buttons.login_again")}
          </button>
        </div>

        {/* 1-Click Fast Recover / Demo Tiles — dev/test only */}
        {DEMO_LOGIN_ENABLED && (
          <div className="mt-6 pt-6 border-t border-gray-200">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Instant Demo Sign In</p>
            <div className="flex flex-col gap-2">
              <button
                onClick={() => handleQuickLogin("owner@demo.test", "Admin@123")}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition"
              >
                <span>👑 Owner / Admin</span>
                <span className="text-[10px] text-emerald-600 font-mono">owner@demo.test →</span>
              </button>
              <button
                onClick={() => handleQuickLogin("manager@demo.test", "Admin@123")}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200 rounded-lg hover:bg-blue-100 transition"
              >
                <span>📋 Operations Manager</span>
                <span className="text-[10px] text-blue-600 font-mono">manager@demo.test →</span>
              </button>
              <button
                onClick={() => handleQuickLogin("cashier@demo.test", "Admin@123")}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 rounded-lg hover:bg-amber-100 transition"
              >
                <span>💵 Cashier / Till</span>
                <span className="text-[10px] text-amber-600 font-mono">cashier@demo.test →</span>
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
