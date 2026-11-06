/**
 * The gift cards of a customer.
 */

import React from "react";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { StateBlock, StatusBadge } from "./ui";
import { useGiftCards } from "./api";

export default function CustomerGiftCardsPage() {
  const { t } = useCustomerTranslation();
  const { data: cards, error, isLoading, mutate } = useGiftCards();

  return (
    <div className="px-4 py-6 sm:px-8">
      <h1 className="text-2xl font-light text-restro-text">{t("customer.gift_cards.title")}</h1>
      <p className="mt-1 text-sm text-restro-gray">{t("customer.gift_cards.subtitle")}</p>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && cards.length === 0}
        onRetry={mutate}
        loadingText={t("customer.common.loading")}
        errorText={t("customer.common.loading_failed")}
        emptyText={t("customer.gift_cards.empty")}
      >
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <div
              key={card.id}
              className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium text-restro-text">{card.card_number}</p>
                <StatusBadge status={card.status} />
              </div>
              <p className="mt-3 text-2xl text-restro-text">{card.balance}</p>
              <p className="mt-1 text-xs text-restro-gray">
                {t("customer.gift_cards.expires_at")}: {card.expires_at || "—"}
              </p>
            </div>
          ))}
        </div>
      </StateBlock>
    </div>
  );
}
