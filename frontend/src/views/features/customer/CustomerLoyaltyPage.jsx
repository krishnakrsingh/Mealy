/**
 * The loyalty card of a customer: the points, the tier and the wallet.
 */

import React from "react";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { StateBlock } from "./ui";
import { usePortalProfile } from "./api";
import WalletButtons from "./WalletButtons";

export default function CustomerLoyaltyPage() {
  const { t } = useCustomerTranslation();
  const { data: profile, error, isLoading, mutate } = usePortalProfile();

  const loyalty = profile?.loyalty || null;

  return (
    <div className="px-4 py-6 sm:px-8">
      <h1 className="text-2xl font-light text-restro-text">{t("customer.loyalty.title")}</h1>
      <p className="mt-1 text-sm text-restro-gray">{t("customer.loyalty.subtitle")}</p>

      <StateBlock
        isLoading={isLoading}
        error={error}
        onRetry={mutate}
        loadingText={t("customer.common.loading")}
        errorText={t("customer.common.loading_failed")}
        isEmpty={!isLoading && !error && !loyalty}
        emptyText={t("customer.loyalty.no_membership")}
      >
        {loyalty ? (
          <div className="mt-6 grid gap-4 md:grid-cols-4">
            <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
              <p className="text-xs text-restro-gray">{t("customer.loyalty.points")}</p>
              <p className="mt-2 text-3xl text-restro-text">{loyalty.points}</p>
            </div>
            <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
              <p className="text-xs text-restro-gray">{t("customer.loyalty.stamps")}</p>
              <p className="mt-2 text-3xl text-restro-text">{loyalty.stamps}</p>
            </div>
            <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
              <p className="text-xs text-restro-gray">{t("customer.loyalty.lifetime")}</p>
              <p className="mt-2 text-3xl text-restro-text">{loyalty.lifetime_points}</p>
            </div>
            <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
              <p className="text-xs text-restro-gray">{t("customer.loyalty.tier")}</p>
              <p className="mt-2 text-3xl text-restro-text">{loyalty.tier?.name || "—"}</p>
            </div>
          </div>
        ) : null}

        {loyalty?.referral_code ? (
          <p className="mt-4 text-sm text-restro-gray">
            {t("customer.loyalty.referral")}:{" "}
            <span className="font-mono text-restro-text">{loyalty.referral_code}</span>
          </p>
        ) : null}

        <div className="mt-6 rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
          <WalletButtons />
        </div>
      </StateBlock>
    </div>
  );
}
