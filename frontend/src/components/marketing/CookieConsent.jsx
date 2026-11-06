import React, { useEffect, useState } from "react";
import { IconCookie } from "@tabler/icons-react";
import { useMarketingTranslation } from "./i18n";

/** The cookie that remembers the choice of the visitor. */
const CONSENT_KEY = "restropro.cookie.consent";

/**
 * The cookie consent banner.
 *
 * It is only shown to a visitor that has not answered yet. The choice is
 * stored in a local cookie (there is no tracking cookie and no third party).
 */
export default function CookieConsent() {
  const { t } = useMarketingTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const stored = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${CONSENT_KEY}=`));
    setVisible(!stored);
  }, []);

  const decide = (value) => {
    if (typeof document !== "undefined") {
      const oneYear = 60 * 60 * 24 * 365;
      document.cookie = `${CONSENT_KEY}=${value}; path=/; max-age=${oneYear}; SameSite=Lax`;
    }
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 md:left-8 md:right-auto md:max-w-md z-50 rounded-2xl border border-restro-border-green bg-restro-card-bg p-5 shadow-xl">
      <div className="flex items-start gap-3">
        <IconCookie size={22} className="mt-1 shrink-0 text-restro-green" />
        <div>
          <p className="font-semibold text-restro-text">{t("cookie.title")}</p>
          <p className="mt-1 text-sm text-restro-gray">{t("cookie.body")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => decide("all")}
              className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover"
            >
              {t("cookie.accept")}
            </button>
            <button
              type="button"
              onClick={() => decide("necessary")}
              className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover"
            >
              {t("cookie.reject")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
