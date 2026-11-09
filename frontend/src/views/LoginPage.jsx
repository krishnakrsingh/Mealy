import React, { useEffect, useState } from "react";
import { clsx } from "clsx";
import Logo from "../assets/logo.svg";
import LogoDark from "../assets/LogoDark.svg";
import { toast } from "react-hot-toast";
import { signIn } from "../controllers/auth.controller";
import { Link, useNavigate } from "react-router-dom";
import { isRestroUserAuthenticated } from "../helpers/AuthStatus";
import {
  getUserDetailsInLocalStorage,
  saveUserDetailsInLocalStorage,
} from "../helpers/UserDetails";
import { SCOPES } from "../config/scopes";
import { useTranslation } from "react-i18next";
import { useTheme } from "../contexts/ThemeContext";

const DEMO_ROLES = [
  {
    role: "Owner / Admin",
    username: "owner@demo.test",
    password: "Admin@123",
    icon: "👑",
    desc: "Full Control (POS, Kitchen, Invoices, Settings)",
  },
  {
    role: "Operations Manager",
    username: "manager@demo.test",
    password: "Admin@123",
    icon: "📋",
    desc: "Floor Ops, Staff, Shifts, Stock, Customers",
  },
  {
    role: "Cashier / Till",
    username: "cashier@demo.test",
    password: "Admin@123",
    icon: "💵",
    desc: "POS Register, Cash Drawer, Bills, Receipts",
  },
  {
    role: "Floor Waiter",
    username: "waiter@demo.test",
    password: "Admin@123",
    icon: "🍽️",
    desc: "Table Ordering, KOT Dispatch, Reservations",
  },
  {
    role: "Kitchen Chef",
    username: "chef@demo.test",
    password: "Admin@123",
    icon: "👨‍🍳",
    desc: "Live KDS Kitchen Board, Station Routing",
  },
  {
    role: "Finance Accountant",
    username: "accountant@demo.test",
    password: "Admin@123",
    icon: "📊",
    desc: "General Ledger, Trial Balance, P&L, GST",
  },
  {
    role: "Store Manager",
    username: "storemanager@demo.test",
    password: "Admin@123",
    icon: "🏬",
    desc: "Single Outlet Ops, Inventory Rota & Staff",
  },
];

export default function LoginPage() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    const restroAuthenticated = isRestroUserAuthenticated();
    if (restroAuthenticated) {
      const user = getUserDetailsInLocalStorage();
      if (!user) return;

      const { role, scope } = user;

      if (role == "superadmin") {
        navigate("/superadmin/dashboard/home", {
          replace: true,
        });
        return;
      }
      if (role == "admin") {
        navigate("/dashboard/home", {
          replace: true,
        });
        return;
      }
      const userScopes = scope ? scope.split(",") : [];
      if (userScopes.includes(SCOPES.DASHBOARD)) {
        navigate("/dashboard/home", {
          replace: true,
        });
        return;
      } else if (userScopes.includes(SCOPES.KITCHEN) || userScopes.includes(SCOPES.KITCHEN_DISPLAY)) {
        navigate("/dashboard/kitchen", {
          replace: true,
        });
        return;
      } else if (userScopes.includes(SCOPES.POS)) {
        navigate("/dashboard/pos", {
          replace: true,
        });
        return;
      } else {
        navigate("/dashboard/profile", {
          replace: true,
        });
      }
    }
  }, []);

  const executeLogin = async (userVal, passVal) => {
    if (!userVal) {
      toast.error(t("login.username_error"));
      return;
    }

    if (!passVal) {
      toast.error(t("login.password_error"));
      return;
    }

    try {
      toast.loading(t("login.loading_message"));

      const res = await signIn(userVal, passVal);

      if (res.status == 200) {
        toast.dismiss();
        toast.success(t("login.success_message"));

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

        const { role, scope } = getUserDetailsInLocalStorage();
        if (role == "admin") {
          navigate("/dashboard/home", {
            replace: true,
          });
          return;
        }
        const userScopes = scope ? scope.split(",") : [];
        if (userScopes.includes(SCOPES.DASHBOARD)) {
          navigate("/dashboard/home", {
            replace: true,
          });
          return;
        } else if (userScopes.includes(SCOPES.KITCHEN) || userScopes.includes(SCOPES.KITCHEN_DISPLAY)) {
          navigate("/dashboard/kitchen", {
            replace: true,
          });
          return;
        } else if (userScopes.includes(SCOPES.POS)) {
          navigate("/dashboard/pos", {
            replace: true,
          });
          return;
        } else {
          navigate("/dashboard/profile", {
            replace: true,
          });
        }

        return;
      } else {
        const message = res.data.message;
        toast.dismiss();
        toast.error(message);
        return;
      }
    } catch (error) {
      console.error(error);
      const message =
        error?.response?.data?.message || t("login.error_message");

      toast.dismiss();
      toast.error(message);
      return;
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    executeLogin(username, password);
  };

  const handleTileClick = (demoUser, demoPass) => {
    setUsername(demoUser);
    setPassword(demoPass);
    executeLogin(demoUser, demoPass);
  };

  return (
    <div className="relative overflow-x-hidden min-h-screen bg-restro-green-light dark:bg-restro-card-bg py-8">
      <img
        src="/assets/circle_illustration.svg"
        alt="illustration"
        className="absolute w-96 lg:w-[1024px] h-96 lg:h-[1024px] lg:-bottom-96 lg:-right-52 -right-36 black:opacity-80 pointer-events-none"
      />

      <div className="flex flex-col lg:flex-row items-center justify-center lg:justify-between gap-8 container mx-auto px-4 md:px-8 relative z-10">
        
        {/* Left column: Branding + 1-Click Demo Tiles */}
        <div className="w-full lg:max-w-2xl">
          <h3 className="text-2xl lg:text-5xl font-black text-restro-green-dark dark:text-restro-green-dark-mode">
            {t("home.cafe_restaurant")}
          </h3>
          <h3 className="text-2xl lg:text-5xl font-black outline-text text-restro-green-light dark:text-restro-green mb-6">
            {t("home.hotel_bar")}
          </h3>

          {/* Quick Demo Tiles Card */}
          <div className="bg-white/90 dark:bg-black/80 backdrop-blur-md border border-restro-green-light dark:border-gray-800 rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-extrabold flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <span>⚡</span> 1-Click Demo Role Login
              </span>
              <a
                href="/test-checklist.html"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 bg-blue-50 dark:bg-blue-950/40 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-900"
              >
                📋 Open QA Checklist ↗
              </a>
            </div>

            <p className="text-xs text-gray-600 dark:text-gray-400 mb-3">
              Click any tile below to instantly authenticate into that operational role (Password: <code className="bg-gray-100 dark:bg-gray-800 px-1 py-0.5 rounded text-emerald-600 dark:text-emerald-400 font-mono font-bold">Admin@123</code>):
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DEMO_ROLES.map((r) => (
                <button
                  key={r.username}
                  type="button"
                  onClick={() => handleTileClick(r.username, r.password)}
                  className="flex items-start gap-2.5 p-2.5 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-emerald-500 dark:hover:border-emerald-500 bg-gray-50/90 dark:bg-gray-900/70 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 transition text-left group cursor-pointer"
                >
                  <span className="text-xl p-1 rounded-lg bg-white dark:bg-gray-800 shadow-sm">{r.icon}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-xs truncate text-gray-900 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
                        {r.role}
                      </div>
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold opacity-0 group-hover:opacity-100 transition">
                        Login ➔
                      </span>
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                      {r.desc}
                    </div>
                    <div className="text-[10px] font-mono text-gray-400 dark:text-gray-500 truncate mt-0.5">
                      {r.username}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-4 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between flex-wrap gap-2 text-xs">
              <Link
                to="/superadmin/login"
                className="text-purple-600 dark:text-purple-400 font-bold hover:underline flex items-center gap-1"
              >
                🛡️ Platform Super Admin Login ➔
              </Link>
              <div className="flex items-center gap-3 text-gray-500 font-medium">
                <a href="/menu/1" target="_blank" className="hover:text-emerald-500 hover:underline">
                  📱 QR Menu
                </a>
                <span>•</span>
                <a href="/display/1" target="_blank" className="hover:text-emerald-500 hover:underline">
                  🖥️ Customer Display
                </a>
                <span>•</span>
                <a href="/waiter" target="_blank" className="hover:text-emerald-500 hover:underline">
                  🍽️ Waiter Mode
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* Right column: Standard Login Form */}
        <div className="w-full sm:w-96 shadow-2xl rounded-2xl px-8 py-8 bg-white dark:bg-black border border-restro-green-light dark:border-gray-800">
          <div className="flex items-center justify-between">
            <div className="text-xl font-medium">{t("login.title")}</div>
            <div>
              <img src={theme === "dark" ? LogoDark : Logo} className="h-16" alt="Logo" />
            </div>
          </div>

          <form className="mt-6" onSubmit={handleSubmit}>
            <div>
              <label htmlFor="username" className="text-restro-text text-sm font-medium">
                {t("login.email_label")}
              </label>
              <input
                type="text"
                id="username"
                name="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("login.email_placeholder")}
                className="mt-1 block w-full px-4 py-3 rounded-xl outline-none focus-visible:ring-1 bg-restro-gray focus-visible:ring-restro-ring text-sm"
                tabIndex={1}
              />
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="text-restro-text text-sm font-medium">
                  {t("login.password_label")}
                </label>
                <Link
                  tabIndex={5}
                  className="block text-xs text-restro-text hover:underline"
                  to="/forgot-password"
                >
                  {t("login.forgot_password")}
                </Link>
              </div>
              <input
                type="password"
                id="password"
                name="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("login.password_placeholder")}
                className="mt-1 block w-full px-4 py-3 rounded-xl outline-none focus-visible:ring-1 bg-restro-gray focus-visible:ring-restro-ring text-sm"
                tabIndex={2}
              />
            </div>

            <button
              type="submit"
              className="block w-full mt-6 text-white rounded-xl px-4 py-3 transition hover:scale-105 active:scale-95 hover:shadow-md outline-none focus-visible:ring-1 bg-restro-green focus-visible:ring-restro-ring hover:bg-restro-green-button-hover font-bold text-sm"
              tabIndex={3}
            >
              {t("login.login_button")}
            </button>

            <div className="flex items-center gap-4 my-4">
              <div className="flex-1 border-b border-restro-gray"></div>
              <p className="text-sm text-gray-400">{t("login.or")}</p>
              <div className="flex-1 border-b border-restro-gray"></div>
            </div>

            <Link
              to="/register"
              className="block w-full text-center rounded-xl px-4 py-3 transition hover:scale-105 active:scale-95 hover:shadow-xl outline-none focus-visible:ring-1 bg-restro-gray hover:bg-restro-button-hover focus-visible:ring-restro-ring dark:focus-visible:ring-restro-ring-dark text-sm font-medium"
              tabIndex={4}
            >
              {t("login.create_account")}
            </Link>

            <button
              type="button"
              onClick={() => {
                localStorage.clear();
                sessionStorage.clear();
                document.cookie.split(";").forEach((c) => {
                  document.cookie = c
                    .replace(/^ +/, "")
                    .replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
                });
                toast.success("Session reset! Reloading...");
                setTimeout(() => window.location.reload(), 300);
              }}
              className="mt-3 block w-full text-center text-xs text-gray-400 hover:text-red-400 hover:underline transition"
            >
              🧹 Reset Session & Clear Stale Cookies
            </button>
          </form>
        </div>

      </div>
    </div>
  );
}

