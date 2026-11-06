import React from "react";
import { Link } from "react-router-dom";
import {
  IconChefHat,
  IconBuildingStore,
  IconCash,
  IconTruckDelivery,
  IconUsersGroup,
  IconClipboardCheck,
} from "@tabler/icons-react";
import Seo from "../../components/marketing/Seo";
import { MARKETING_ROUTES, useMarketingTranslation } from "../../components/marketing";

/** The home page of the public marketing site. */
export default function MarketingHomePage() {
  const { t } = useMarketingTranslation();

  const highlights = [
    { key: "billing", Icon: IconCash },
    { key: "kitchen", Icon: IconChefHat },
    { key: "inventory", Icon: IconBuildingStore },
    { key: "staff", Icon: IconUsersGroup },
    { key: "qr", Icon: IconClipboardCheck },
    { key: "delivery", Icon: IconTruckDelivery },
  ];

  return (
    <>
      <Seo
        title={t("nav.home")}
        description={t("home.subtitle")}
        path={MARKETING_ROUTES.home}
      />

      <section className="mx-auto max-w-6xl px-4 py-16 text-center md:px-8 md:py-24">
        <h1 className="mx-auto max-w-3xl text-4xl font-bold leading-tight text-restro-text md:text-5xl">
          {t("home.title")}
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-restro-gray">{t("home.subtitle")}</p>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            to="/register"
            className="rounded-lg bg-restro-green px-6 py-3 font-medium text-white transition hover:bg-restro-green-button-hover"
          >
            {t("home.ctaPrimary")}
          </Link>
          <Link
            to={MARKETING_ROUTES.pricing}
            className="rounded-lg border border-restro-border-green px-6 py-3 font-medium text-restro-text transition hover:bg-restro-button-hover"
          >
            {t("home.ctaSecondary")}
          </Link>
        </div>
      </section>

      <section className="border-t border-restro-border-green bg-restro-card-bg">
        <div className="mx-auto max-w-6xl px-4 py-16 md:px-8">
          <h2 className="text-center text-2xl font-semibold text-restro-text">
            {t("home.trustTitle")}
          </h2>

          <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {highlights.map(({ key, Icon }) => (
              <div key={key} className="rounded-2xl border border-restro-border-green p-6">
                <Icon size={26} className="text-restro-green" />
                <h3 className="mt-4 font-semibold text-restro-text">{t(`home.highlights.${key}.title`)}</h3>
                <p className="mt-2 text-sm text-restro-gray">{t(`home.highlights.${key}.body`)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
