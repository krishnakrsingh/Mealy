import React, { useMemo, useState } from "react";
import useSWR from "swr";
import { Link } from "react-router-dom";
import { IconCheck, IconSparkles } from "@tabler/icons-react";
import { useMarketingTranslation } from "./i18n";
import { getPlans } from "../../controllers/plans.controller";

const plansFetcher = () => getPlans().then((res) => res.data);

/**
 * The pricing table of the public site.
 *
 * The plans come from the LIVE `plans` / `plan_prices` tables
 * (`GET /api/v1/plans/` is a public endpoint), so a price change in the
 * platform console is reflected on the marketing site immediately.
 */
export default function PricingTable() {
  const { t } = useMarketingTranslation();
  const [frequency, setFrequency] = useState("monthly");

  const { data, error, isLoading } = useSWR("/plans/", plansFetcher);
  const plans = useMemo(() => {
    const list = data?.data;
    return Array.isArray(list) ? list.filter((plan) => !plan.is_trial) : [];
  }, [data]);

  /** The price of a plan for the selected frequency. */
  const priceOf = (plan) => {
    const prices = (plan.prices || []).filter((price) => price.is_active !== 0);
    const match =
      prices.find((price) => price.frequency === frequency && price.is_default === 1) ||
      prices.find((price) => price.frequency === frequency) ||
      prices.find((price) => price.is_default === 1) ||
      prices[0];
    if (!match) return null;
    return {
      amount: Number(match.amount || 0),
      currency: match.currency || "INR",
      symbol: match.symbol || "",
      frequency: match.frequency || "monthly",
    };
  };

  return (
    <div>
      <div className="mb-8 flex justify-center">
        <div className="inline-flex rounded-full border border-restro-border-green p-1">
          {["monthly", "yearly"].map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setFrequency(option)}
              className={`rounded-full px-5 py-2 text-sm transition ${
                frequency === option
                  ? "bg-restro-green text-white"
                  : "text-restro-gray hover:text-restro-text"
              }`}
            >
              {option === "monthly" ? t("pricing.monthly") : t("pricing.yearly")}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <p className="py-16 text-center text-restro-gray">{t("pricing.loading")}</p>
      ) : error ? (
        <p className="py-16 text-center text-red-500">{t("pricing.error")}</p>
      ) : !plans.length ? (
        <p className="py-16 text-center text-restro-gray">{t("pricing.empty")}</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => {
            const price = priceOf(plan);
            const features = Array.isArray(plan.features_description)
              ? plan.features_description
              : [];

            return (
              <div
                key={plan.id}
                className={`flex flex-col rounded-2xl border p-6 ${
                  plan.is_recommended
                    ? "border-restro-green shadow-lg"
                    : "border-restro-border-green"
                }`}
              >
                {plan.is_recommended ? (
                  <span className="mb-2 inline-flex w-fit items-center gap-1 rounded-full bg-restro-green px-3 py-1 text-xs font-medium text-white">
                    <IconSparkles size={12} /> {t("pricing.recommended")}
                  </span>
                ) : null}

                <h3 className="text-xl font-semibold text-restro-text">{plan.title}</h3>

                <div className="mt-4 flex items-end gap-1">
                  <span className="text-3xl font-bold text-restro-text">
                    {price ? `${price.symbol}${price.amount}` : t("pricing.custom")}
                  </span>
                  {price ? (
                    <span className="pb-1 text-sm text-restro-gray">{t("pricing.perMonth")}</span>
                  ) : null}
                </div>

                {plan.is_trial && plan.trial_days ? (
                  <p className="mt-2 text-sm text-restro-green">
                    {plan.trial_days} {t("pricing.trialDays")} {t("pricing.trial")}
                  </p>
                ) : null}

                <ul className="mt-6 flex-1 space-y-2">
                  {features.map((feature, index) => (
                    <li key={index} className="flex items-start gap-2 text-sm text-restro-gray">
                      <IconCheck size={16} className="mt-0.5 shrink-0 text-restro-green" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <Link
                  to="/register"
                  className={`mt-6 rounded-lg px-4 py-2 text-center text-sm font-medium transition ${
                    plan.is_recommended
                      ? "bg-restro-green text-white hover:bg-restro-green-button-hover"
                      : "border border-restro-border-green text-restro-text hover:bg-restro-button-hover"
                  }`}
                >
                  {t("pricing.choose")}
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
