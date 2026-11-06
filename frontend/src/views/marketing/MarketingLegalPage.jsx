import React from "react";
import Seo from "../../components/marketing/Seo";
import { MARKETING_ROUTES, useMarketingTranslation } from "../../components/marketing";

/** The legal pages of the public marketing site. */
export default function MarketingLegalPage() {
  const { t } = useMarketingTranslation();

  const documents = ["terms", "privacy", "cookies"];

  return (
    <>
      <Seo
        title={t("legal.title")}
        description={t("legal.subtitle")}
        path={MARKETING_ROUTES.legal}
      />

      <section className="mx-auto max-w-3xl px-4 py-16 md:px-8">
        <h1 className="text-center text-3xl font-bold text-restro-text md:text-4xl">
          {t("legal.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-restro-gray">
          {t("legal.subtitle")}
        </p>

        <div className="mt-10 space-y-8">
          {documents.map((document) => (
            <article
              key={document}
              className="rounded-2xl border border-restro-border-green p-6"
            >
              <h2 className="text-lg font-semibold text-restro-text">
                {t(`legal.${document}.title`)}
              </h2>
              <p className="mt-2 whitespace-pre-line text-sm text-restro-gray">
                {t(`legal.${document}.body`)}
              </p>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
