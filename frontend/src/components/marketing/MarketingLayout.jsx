import React, { useEffect } from "react";
import { Link, NavLink } from "react-router-dom";
import { IconBuildingStore } from "@tabler/icons-react";
import CookieConsent from "./CookieConsent";
import { registerMarketingTranslations, useMarketingTranslation } from "./i18n";

/** The routes of the public marketing site. */
export const MARKETING_ROUTES = {
  home: "/",
  features: "/features",
  pricing: "/pricing",
  about: "/about",
  contact: "/contact",
  legal: "/legal",
};

/**
 * The shell of the public marketing site: the header, the content and the
 * footer. It never asks for an authentication — the whole site is public.
 */
export default function MarketingLayout({ children }) {
  const { t, i18n } = useMarketingTranslation();

  // The marketing catalogue is registered by the site itself, so the public
  // pages work even when the application router has not been loaded.
  useEffect(() => {
    registerMarketingTranslations(i18n);
  }, [i18n]);

  const links = [
    { to: MARKETING_ROUTES.features, label: t("nav.features") },
    { to: MARKETING_ROUTES.pricing, label: t("nav.pricing") },
    { to: MARKETING_ROUTES.about, label: t("nav.about") },
    { to: MARKETING_ROUTES.contact, label: t("nav.contact") },
    { to: MARKETING_ROUTES.legal, label: t("nav.legal") },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <header className="border-b border-restro-border-green">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 md:px-8">
          <Link to={MARKETING_ROUTES.home} className="flex items-center gap-2">
            <IconBuildingStore size={26} className="text-restro-green" />
            <span className="text-xl font-semibold text-restro-text">RestroPro</span>
          </Link>

          <nav className="hidden items-center gap-6 md:flex">
            {links.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={({ isActive }) =>
                  `text-sm transition ${
                    isActive ? "text-restro-green font-medium" : "text-restro-gray hover:text-restro-text"
                  }`
                }
              >
                {link.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link
              to="/login"
              className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover"
            >
              {t("nav.signIn")}
            </Link>
            <Link
              to="/register"
              className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover"
            >
              {t("nav.getStarted")}
            </Link>
          </div>
        </div>

        <nav className="flex gap-4 overflow-x-auto px-4 pb-3 md:hidden">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                `whitespace-nowrap text-sm ${
                  isActive ? "text-restro-green font-medium" : "text-restro-gray"
                }`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-restro-border-green bg-restro-card-bg">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 md:flex-row md:justify-between md:px-8">
          <div>
            <p className="text-lg font-semibold text-restro-text">RestroPro</p>
            <p className="mt-1 text-sm text-restro-gray">{t("footer.builtWith")}</p>
          </div>

          <div className="flex flex-wrap gap-x-10 gap-y-4">
            <div>
              <p className="mb-2 text-sm font-semibold text-restro-text">{t("footer.product")}</p>
              <ul className="space-y-1 text-sm text-restro-gray">
                <li>
                  <Link to={MARKETING_ROUTES.features}>{t("nav.features")}</Link>
                </li>
                <li>
                  <Link to={MARKETING_ROUTES.pricing}>{t("nav.pricing")}</Link>
                </li>
              </ul>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-restro-text">{t("footer.company")}</p>
              <ul className="space-y-1 text-sm text-restro-gray">
                <li>
                  <Link to={MARKETING_ROUTES.about}>{t("nav.about")}</Link>
                </li>
                <li>
                  <Link to={MARKETING_ROUTES.contact}>{t("nav.contact")}</Link>
                </li>
              </ul>
            </div>
            <div>
              <p className="mb-2 text-sm font-semibold text-restro-text">{t("footer.legal")}</p>
              <ul className="space-y-1 text-sm text-restro-gray">
                <li>
                  <Link to={MARKETING_ROUTES.legal}>{t("nav.legal")}</Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="border-t border-restro-border-green">
          <div className="mx-auto max-w-6xl px-4 py-4 text-xs text-restro-gray md:px-8">
            © {new Date().getFullYear()} RestroPro. {t("footer.rights")}
          </div>
        </div>
      </footer>

      <CookieConsent />
    </div>
  );
}
