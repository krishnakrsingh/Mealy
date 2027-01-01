import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { IconArrowRight, IconShieldLock, IconToolsKitchen2 } from "@tabler/icons-react";
import LoginHero from "../assets/login-hero.jpg";
import { signIn, verifyTwoFactorLogin } from "../controllers/auth.controller";
import { isRestroUserAuthenticated } from "../helpers/AuthStatus";
import {
  clearUserDetailsInLocalStorage,
  getUserDetailsInLocalStorage,
  saveUserDetailsInLocalStorage,
} from "../helpers/UserDetails";
import { getDefaultDashboardRoute } from "../helpers/routeHelper";

// One-click demo logins are strictly a dev/staging convenience and tree-shaken
// out of production bundles unless VITE_ENABLE_DEMO_LOGIN=true.
const DEMO_LOGIN_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEMO_LOGIN === "true";

const DEMO_ROLES = DEMO_LOGIN_ENABLED
  ? [
      { label: "Owner", username: "owner@demo.test", password: "Admin@123" },
      { label: "Manager", username: "manager@demo.test", password: "Admin@123" },
      { label: "Cashier", username: "cashier@demo.test", password: "Admin@123" },
      { label: "Waiter", username: "waiter@demo.test", password: "Admin@123" },
      { label: "Chef", username: "chef@demo.test", password: "Admin@123" },
    ]
  : [];

export default function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [twoFactor, setTwoFactor] = useState(null);
  const [twoFactorCode, setTwoFactorCode] = useState("");

  useEffect(() => {
    const isAuth = isRestroUserAuthenticated();
    if (!isAuth) return;
    const user = getUserDetailsInLocalStorage();
    if (!user) return;
    if (user.role === "superadmin") {
      navigate("/superadmin/dashboard/home", { replace: true });
      return;
    }
    navigate(getDefaultDashboardRoute(user), { replace: true });
  }, [navigate]);

  const completeSignIn = (result) => {
    let planFeatures = [];
    try {
      if (Array.isArray(result?.features)) planFeatures = result.features;
      else if (typeof result?.features === "string") planFeatures = JSON.parse(result.features);
    } catch {
      planFeatures = [];
    }

    let features_description = null;
    try {
      if (typeof result?.features_description === "string") {
        features_description = JSON.parse(result.features_description);
      } else {
        features_description = result?.features_description || null;
      }
    } catch {
      features_description = null;
    }

    const user = { ...result, planFeatures, features_description };
    saveUserDetailsInLocalStorage(user);
    toast.dismiss();
    toast.success(t("login.success_message"));
    navigate(getDefaultDashboardRoute(user), { replace: true });
  };

  const executeLogin = async (userVal, passVal) => {
    if (!userVal) {
      toast.error(t("login.username_error"));
      return;
    }
    if (!passVal) {
      toast.error(t("login.password_error"));
      return;
    }

    setSubmitting(true);
    try {
      toast.loading(t("login.loading_message"));
      const res = await signIn(userVal, passVal);

      if (res.status == 200) {
        if (res.data?.requiresTwoFactor) {
          toast.dismiss();
          setTwoFactor({
            challengeToken: res.data.challengeToken,
            user: res.data.user,
          });
          setTwoFactorCode("");
          return;
        }
        completeSignIn(res.data.user);
        return;
      }
      toast.dismiss();
      toast.error(res.data.message);
    } catch (error) {
      console.error(error);
      toast.dismiss();
      toast.error(error?.response?.data?.message || t("login.error_message"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    executeLogin(username, password);
  };

  const handleTwoFactorSubmit = async (e) => {
    e.preventDefault();
    if (!twoFactorCode || !twoFactor?.challengeToken) return;
    setSubmitting(true);
    try {
      toast.loading(t("login.loading_message"));
      const res = await verifyTwoFactorLogin(twoFactor.challengeToken, twoFactorCode);
      completeSignIn(res.data.user);
    } catch (error) {
      toast.dismiss();
      toast.error(error?.response?.data?.message || t("login.error_message"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoSignIn = (demo) => {
    if (!DEMO_LOGIN_ENABLED) return;
    clearUserDetailsInLocalStorage();
    setUsername(demo.username);
    setPassword(demo.password);
    executeLogin(demo.username, demo.password);
  };

  return (
    <div className="min-h-screen w-full bg-[#f5f5f4] dark:bg-[#0e0e0d] text-[#000000] dark:text-[#f5f5f4] grid grid-cols-1 lg:grid-cols-12">
      {/* Left: Full-bleed editorial photograph */}
      <aside className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between overflow-hidden bg-[#1c1c1c]">
        <img
          src={LoginHero}
          alt="Minimalist morning dining room"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(0,0,0,0.32) 0%, rgba(0,0,0,0.06) 45%, rgba(0,0,0,0.62) 100%)",
          }}
        />

        {/* Minimal wordmark */}
        <div className="relative z-10 flex items-center justify-between px-10 pt-8">
          <div className="flex items-center gap-2.5 text-white">
            <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-white/15 backdrop-blur-sm border border-white/25">
              <IconToolsKitchen2 size={15} stroke={1.6} />
            </span>
            <span className="text-[15px] font-medium tracking-[-0.02em]">Mealy</span>
          </div>
        </div>

        {/* Quiet bottom headline + full-width hairline */}
        <div className="relative z-10 px-10 pb-9">
          <h1
            className="text-white text-[36px] leading-[1.1] tracking-[-0.54px] max-w-md"
            style={{ fontWeight: 450 }}
          >
            Calm software for modern dining rooms.
          </h1>
          <div className="mt-8 pt-5 border-t border-white/20 flex items-center gap-6 text-[13px] text-white/85">
            <Link to="/m/demo" className="hover:text-white transition inline-flex items-center gap-1">
              QR Menu <IconArrowRight size={13} stroke={1.5} />
            </Link>
            <Link to="/dashboard/waiter" className="hover:text-white transition inline-flex items-center gap-1">
              Waiter Mode <IconArrowRight size={13} stroke={1.5} />
            </Link>
            <Link to="/superadmin/login" className="hover:text-white transition inline-flex items-center gap-1">
              Super Admin <IconArrowRight size={13} stroke={1.5} />
            </Link>
          </div>
        </div>
      </aside>

      {/* Right: Quiet sign-in canvas */}
      <main className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between px-6 sm:px-12 py-8 bg-[#f5f5f4] dark:bg-[#0e0e0d]">
        {/* Top utility row */}
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="flex h-7 w-7 items-center justify-center rounded-[8px] bg-[#1c1c1c] dark:bg-[#f5f5f4] text-white dark:text-[#000000]">
              <IconToolsKitchen2 size={15} stroke={1.6} />
            </span>
            <span className="text-[15px] font-medium tracking-[-0.02em]">Mealy</span>
          </div>
          <Link
            to="/register"
            className="text-[13px] text-[#525250] dark:text-[#9c9c98] hover:text-[#000000] dark:hover:text-white transition"
          >
            Create account
          </Link>
        </div>

        {/* Centered clean form */}
        <div className="w-full max-w-[340px] mx-auto my-12 lg:my-0">
          <h2
            className="text-[28px] leading-[1.15] tracking-[-0.56px] text-[#000000] dark:text-[#f5f5f4]"
            style={{ fontWeight: 500 }}
          >
            {twoFactor ? "Verify identity" : "Welcome back"}
          </h2>
          <p className="mt-2 text-[14px] leading-[1.4] tracking-[-0.16px] text-[#525250] dark:text-[#9c9c98]">
            {twoFactor
              ? "Enter the 6-digit code from your authenticator app."
              : "Sign in with your email to continue."}
          </p>

          {!twoFactor ? (
            <form onSubmit={handleSubmit} className="mt-8 space-y-4">
              <div>
                <label htmlFor="username" className="block text-[13px] font-medium mb-1.5">
                  Email
                </label>
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="you@restaurant.com"
                  className="w-full h-[40px] px-3.5 rounded-[10px] bg-white dark:bg-[#161615] border border-[#dcdcdb] dark:border-[#2a2a28] text-[14px] placeholder:text-[#8a8a86] dark:placeholder:text-[#666662] focus:outline-none focus:ring-2 focus:ring-[#1c1c1c] dark:focus:ring-[#f5f5f4] focus:border-transparent transition"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="password" className="block text-[13px] font-medium">
                    Password
                  </label>
                  <Link
                    to="/forgot-password"
                    className="text-[12px] text-[#525250] dark:text-[#9c9c98] hover:text-[#000000] dark:hover:text-white transition"
                  >
                    Forgot?
                  </Link>
                </div>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-[40px] px-3.5 rounded-[10px] bg-white dark:bg-[#161615] border border-[#dcdcdb] dark:border-[#2a2a28] text-[14px] placeholder:text-[#8a8a86] dark:placeholder:text-[#666662] focus:outline-none focus:ring-2 focus:ring-[#1c1c1c] dark:focus:ring-[#f5f5f4] focus:border-transparent transition"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full !mt-6 h-[40px] rounded-[32px] bg-[#1c1c1c] dark:bg-[#f5f5f4] text-white dark:text-[#000000] text-[14px] font-medium hover:opacity-90 active:scale-[0.99] disabled:opacity-50 transition cursor-pointer"
              >
                {submitting ? "Signing in…" : "Continue"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleTwoFactorSubmit} className="mt-8 space-y-4">
              <div>
                <label htmlFor="twoFactorCode" className="block text-[13px] font-medium mb-1.5">
                  Authenticator code
                </label>
                <div className="relative">
                  <IconShieldLock
                    size={16}
                    stroke={1.5}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#525250]"
                  />
                  <input
                    id="twoFactorCode"
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    maxLength={8}
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder="123456"
                    className="w-full h-[40px] pl-10 pr-3.5 rounded-[10px] bg-white dark:bg-[#161615] border border-[#dcdcdb] dark:border-[#2a2a28] text-[14px] tracking-[0.2em] focus:outline-none focus:ring-2 focus:ring-[#1c1c1c] dark:focus:ring-[#f5f5f4]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-[40px] rounded-[32px] bg-[#1c1c1c] dark:bg-[#f5f5f4] text-white dark:text-[#000000] text-[14px] font-medium hover:opacity-90 disabled:opacity-50 transition"
              >
                {submitting ? "Verifying…" : "Verify & continue"}
              </button>
              <button
                type="button"
                onClick={() => setTwoFactor(null)}
                className="w-full h-[38px] text-[13px] text-[#525250] dark:text-[#9c9c98] hover:text-[#000000] dark:hover:text-white transition"
              >
                Back to sign in
              </button>
            </form>
          )}

          {/* Minimal single-line demo role switcher (dev/staging only) */}
          {DEMO_LOGIN_ENABLED && !twoFactor ? (
            <div className="mt-10 pt-5 border-t border-[#dcdcdb] dark:border-[#222220]">
              <p className="text-[11px] uppercase tracking-[0.06em] text-[#6e6e6a] dark:text-[#7a7a76] mb-2.5">
                Quick demo
              </p>
              <div className="flex flex-wrap gap-1.5">
                {DEMO_ROLES.map((r) => (
                  <button
                    key={r.username}
                    type="button"
                    onClick={() => handleDemoSignIn(r)}
                    className="rounded-full border border-[#dcdcdb] dark:border-[#2a2a28] px-3 py-1 text-[12px] text-[#3d3d3b] dark:text-[#c8c8c4] hover:bg-[#1c1c1c] hover:text-white hover:border-[#1c1c1c] dark:hover:bg-[#f5f5f4] dark:hover:text-[#000000] dark:hover:border-[#f5f5f4] transition cursor-pointer"
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Quiet footer */}
        <footer className="flex items-center justify-between text-[12px] text-[#6e6e6a] dark:text-[#7a7a76]">
          <span>Mealy</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                clearUserDetailsInLocalStorage();
                toast.success("Session cleared");
              }}
              className="hover:text-[#000000] dark:hover:text-white transition cursor-pointer"
            >
              Clear session
            </button>
            <Link to="/superadmin/login" className="hover:text-[#000000] dark:hover:text-white transition">
              Admin
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
