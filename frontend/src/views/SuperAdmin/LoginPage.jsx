import React, { useEffect, useState } from "react";
import Logo from "../../assets/logo.svg";
import LogoDark from "../../assets/LogoDark.svg";
import { toast } from "react-hot-toast";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isRestroUserAuthenticated } from "../../helpers/AuthStatus";
import {
  getUserDetailsInLocalStorage,
  saveUserDetailsInLocalStorage,
} from "../../helpers/UserDetails";
import { signIn } from "../../controllers/superadmin.controller";
import { useTheme } from "../../contexts/ThemeContext";

export default function SuperAdminLoginPage() {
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
      const { role } = user;
      if (role == "superadmin") {
        navigate("/superadmin/dashboard/home", {
          replace: true,
        });
        return;
      }
    }
  }, []);

  const executeLogin = async (userVal, passVal) => {
    if (!userVal) {
      toast.error(t("superadmin_login.username_error"));
      return;
    }

    if (!passVal) {
      toast.error(t("superadmin_login.password_error"));
      return;
    }

    try {
      toast.loading(t("superadmin_login.loading_message"));

      const res = await signIn(userVal, passVal);

      if (res.status == 200) {
        toast.dismiss();
        toast.success(t("superadmin_login.success_message"));

        const user = res.data.user;
        saveUserDetailsInLocalStorage(user);

        navigate("/superadmin/dashboard/home", {
          replace: true,
        });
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
        error?.response?.data?.message || t("superadmin_login.error_message");

      toast.dismiss();
      toast.error(message);
      return;
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    executeLogin(username, password);
  };

  const handleDemoClick = () => {
    const demoUser = "superadmin@restropro.example";
    const demoPass = "Admin@123";
    setUsername(demoUser);
    setPassword(demoPass);
    executeLogin(demoUser, demoPass);
  };

  return (
    <div className="relative overflow-x-hidden min-h-screen bg-restro-green-light dark:bg-restro-card-bg py-8">
      <img
        src="/assets/circle_illustration.svg"
        alt="illustration"
        className={`absolute w-96 lg:w-[1024px] h-96 lg:h-[1024px] lg:-bottom-96 lg:-right-52 -right-36 pointer-events-none ${
          theme === "dark" ? "opacity-80" : ""
        }`}
      />

      <div className="flex flex-col md:flex-row items-center justify-center md:justify-between gap-10 container mx-auto px-4 md:px-0 relative z-10 lg:px-12">
        <div className="max-w-md">
          <h3 className="text-2xl lg:text-6xl font-black text-restro-green-dark dark:text-restro-green-dark-mode">
            {t("superadmin_login.title")}
          </h3>
          <h3
            className={`text-2xl lg:text-6xl font-black outline-text mb-6 ${
              theme === "dark" ? "text-restro-green" : "text-restro-green-dark"
            }`}
          >
            {t("superadmin_login.login")}.
          </h3>

          <div className="bg-white/80 dark:bg-black/70 backdrop-blur-md border border-purple-500/30 rounded-2xl p-5 shadow-xl">
            <div className="text-sm font-bold text-purple-700 dark:text-purple-400 mb-2 flex items-center gap-2">
              <span>⚡</span> 1-Click Super Admin Demo
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              Test platform administration: Multi-tenant restaurants, subscription plans, platform revenue, and gateway setup.
            </p>
            <button
              type="button"
              onClick={handleDemoClick}
              className="w-full flex items-center justify-between p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 hover:bg-purple-100 dark:hover:bg-purple-900/40 border border-purple-300 dark:border-purple-800 text-left transition cursor-pointer group"
            >
              <div>
                <div className="text-xs font-bold text-purple-900 dark:text-purple-200">
                  🛡️ Platform Super Admin
                </div>
                <div className="text-[11px] font-mono text-purple-600 dark:text-purple-400">
                  superadmin@restropro.example
                </div>
              </div>
              <span className="text-xs font-bold text-purple-700 dark:text-purple-400 group-hover:translate-x-1 transition">
                Sign In ➔
              </span>
            </button>
            <div className="mt-3 text-right">
              <Link to="/login" className="text-xs text-gray-500 hover:text-emerald-500 hover:underline">
                ← Back to Restaurant POS Login
              </Link>
            </div>
          </div>
        </div>

        <div
          className={`bg-white dark:bg-black border ${
            theme === "dark"
              ? "border-restro-border-green"
              : "border-restro-green-light"
          } rounded-2xl px-8 py-8 w-full sm:w-96 mx-8 sm:mx-0 shadow-2xl`}
        >
          <div className="flex items-center justify-between">
            <div
              className={`text-xl font-medium ${
                theme === "dark" ? "text-foreground" : "text-restro-green-dark"
              }`}
            >
              {t("superadmin_login.login")}
            </div>
            <div>
              <img src={theme === "dark" ? LogoDark : Logo} className="h-16" alt="Logo" />
            </div>
          </div>

          <form className="mt-6" onSubmit={handleSubmit}>
            <div>
              <label htmlFor="username" className="text-restro-text text-sm font-medium">
                {t("superadmin_login.email_label")}
              </label>
              <input
                type="text"
                id="username"
                name="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("superadmin_login.email_placeholder")}
                className="mt-1 block w-full px-4 py-3 rounded-xl outline-none focus-visible:ring-1 bg-restro-gray text-restro-text focus-visible:ring-restro-ring text-sm"
              />
            </div>

            <div className="mt-4">
              <label htmlFor="password" className="text-restro-text text-sm font-medium">
                {t("superadmin_login.password_label")}
              </label>
              <input
                type="password"
                id="password"
                name="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("superadmin_login.password_placeholder")}
                className="mt-1 block w-full px-4 py-3 rounded-xl outline-none focus-visible:ring-1 bg-restro-gray text-restro-text focus-visible:ring-restro-ring text-sm"
              />
            </div>

            <button
              type="submit"
              className="block w-full mt-6 text-white rounded-xl px-4 py-3 transition hover:scale-105 active:scale-95 hover:shadow-md outline-none focus-visible:ring-1 bg-restro-green focus-visible:ring-restro-ring hover:bg-restro-green-button-hover font-bold text-sm"
            >
              {t("superadmin_login.login_button")}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
