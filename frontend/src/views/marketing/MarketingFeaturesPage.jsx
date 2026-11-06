import React from "react";
import Seo from "../../components/marketing/Seo";
import { MARKETING_ROUTES, useMarketingTranslation } from "../../components/marketing";

/** The features page of the public marketing site. */
export default function MarketingFeaturesPage() {
  const { t } = useMarketingTranslation();

  const items = [
    "pos",
    "kitchen",
    "inventory",
    "workforce",
    "loyalty",
    "delivery",
    "reports",
    "platform",
  ];

  return (
    <>
      <Seo
        title={t("nav.features")}
        description={t("features.subtitle")}
        path={MARKETING_ROUTES.features}
      />

      <section className="mx-auto max-w-6xl px-4 py-16 md:px-8">
        <h1 className="text-center text-3xl font-bold text-restro-text md:text-4xl">
          {t("features.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-restro-gray">
          {t("features.subtitle")}
        </p>

        <div className="mt-12 grid gap-4 md:grid-cols-2">
          {items.map((item) => (
            <div
              key={item}
              className="rounded-2xl border border-restro-border-green p-6 transition hover:shadow-md"
            >
              <h2 className="font-semibold text-restro-text">{t(`features.items.${item}`)}</h2>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
