import React from "react";
import Seo from "../../components/marketing/Seo";
import PricingTable from "../../components/marketing/PricingTable";
import { MARKETING_ROUTES, useMarketingTranslation } from "../../components/marketing";

/**
 * The pricing page.
 *
 * The prices are read from the LIVE plans of the platform
 * (`GET /api/v1/plans/`), so the page never shows a stale price.
 */
export default function MarketingPricingPage() {
  const { t } = useMarketingTranslation();

  return (
    <>
      <Seo
        title={t("pricing.title")}
        description={t("pricing.subtitle")}
        path={MARKETING_ROUTES.pricing}
      />

      <section className="mx-auto max-w-6xl px-4 py-16 md:px-8">
        <h1 className="text-center text-3xl font-bold text-restro-text md:text-4xl">
          {t("pricing.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-center text-restro-gray">
          {t("pricing.subtitle")}
        </p>

        <div className="mt-12">
          <PricingTable />
        </div>
      </section>
    </>
  );
}
