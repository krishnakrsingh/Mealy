import React from "react";
import Seo from "../../components/marketing/Seo";
import { MARKETING_ROUTES, useMarketingTranslation } from "../../components/marketing";

/** The about page of the public marketing site. */
export default function MarketingAboutPage() {
  const { t } = useMarketingTranslation();

  const values = ["honest", "fast", "owned", "support"];

  return (
    <>
      <Seo
        title={t("about.title")}
        description={t("about.body")}
        path={MARKETING_ROUTES.about}
      />

      <section className="mx-auto max-w-4xl px-4 py-16 md:px-8">
        <h1 className="text-center text-3xl font-bold text-restro-text md:text-4xl">
          {t("about.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-restro-gray">
          {t("about.subtitle")}
        </p>

        <p className="mt-10 text-restro-gray">{t("about.body")}</p>

        <h2 className="mt-12 text-xl font-semibold text-restro-text">{t("about.valuesTitle")}</h2>
        <ul className="mt-4 space-y-3">
          {values.map((value) => (
            <li key={value} className="rounded-xl border border-restro-border-green p-4 text-restro-gray">
              {t(`about.values.${value}`)}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
