/**
 * The customer portal — the landing screen of a signed-in customer.
 *
 * It shows the profile, the loyalty balance and tier, the gift cards and the
 * last orders, and it links to the dedicated screens.
 */

import React from "react";
import { Link } from "react-router-dom";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { StateBlock, StatusBadge } from "./ui";
import { useOrders, usePortalProfile } from "./api";
import WalletButtons from "./WalletButtons";

export default function CustomerPortalPage({ links = {} }) {
  const { t } = useCustomerTranslation();
  const { data: profile, error, isLoading, mutate } = usePortalProfile();
  const { data: orders } = useOrders({ perPage: 3 });

  const loyalty = profile?.loyalty || null;

  return (
    <div className="px-4 py-6 sm:px-8">
      <h1 className="text-2xl font-light text-restro-text">{t("customer.portal.title")}</h1>
      <p className="mt-1 text-sm text-restro-gray">{t("customer.portal.subtitle")}</p>

      <StateBlock
        isLoading={isLoading}
        error={error}
        onRetry={mutate}
        loadingText={t("customer.common.loading")}
        errorText={t("customer.common.loading_failed")}
      >
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
            <p className="text-xs text-restro-gray">{t("customer.portal.tab_profile")}</p>
            <p className="mt-2 text-lg text-restro-text">
              {profile?.account?.name || profile?.account?.email || "—"}
            </p>
            {profile?.account && !profile.account.email_verified ? (
              <p className="mt-1 text-xs text-restro-red">{t("customer.portal.verify_email")}</p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
            <p className="text-xs text-restro-gray">{t("customer.portal.tab_loyalty")}</p>
            <p className="mt-2 text-2xl text-restro-text">
              {loyalty ? loyalty.points : "—"}
              <span className="ml-1 text-xs text-restro-gray">{t("customer.portal.points")}</span>
            </p>
            {loyalty?.tier ? (
              <p className="mt-1 text-xs text-restro-gray">
                {t("customer.portal.tier")}: {loyalty.tier.name}
              </p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
            <p className="text-xs text-restro-gray">{t("customer.portal.tab_gift_cards")}</p>
            <p className="mt-2 text-2xl text-restro-text">
              {profile?.gift_cards?.length ?? 0}
            </p>
          </div>

          <div className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
            <p className="text-xs text-restro-gray">{t("customer.portal.tab_orders")}</p>
            <p className="mt-2 text-2xl text-restro-text">{orders.length}</p>
          </div>
        </div>

        <div className="mt-6 rounded-2xl border border-restro-border-green bg-restro-card-bg p-5">
          <WalletButtons />
        </div>

        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {[
            { to: links.orders || "/customer/orders", label: t("customer.portal.tab_orders") },
            { to: links.loyalty || "/customer/loyalty", label: t("customer.portal.tab_loyalty") },
            {
              to: links.giftCards || "/customer/gift-cards",
              label: t("customer.portal.tab_gift_cards"),
            },
            {
              to: links.profile || "/customer/profile",
              label: t("customer.portal.tab_profile"),
            },
          ].map((entry) => (
            <Link
              key={entry.to}
              to={entry.to}
              className="rounded-xl px-4 py-3 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
            >
              {entry.label}
            </Link>
          ))}
        </div>

        {orders.length ? (
          <div className="mt-8">
            <h2 className="text-lg text-restro-text">{t("customer.orders.title")}</h2>
            <div className="mt-3 grid gap-3">
              {orders.map((order) => (
                <div
                  key={order.id}
                  className="rounded-xl px-4 py-3 flex items-center justify-between border border-restro-border-green bg-restro-card-bg"
                >
                  <div>
                    <p className="text-restro-text">
                      {t("customer.orders.token")} {order.token_no ?? "—"}
                    </p>
                    <p className="text-xs text-restro-gray">{order.date}</p>
                  </div>
                  <StatusBadge status={order.state} />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </StateBlock>
    </div>
  );
}
