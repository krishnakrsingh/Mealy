/**
 * The order history of a customer.
 *
 * Every order carries its items, its totals and a receipt link: the link is a
 * signed, expiring public URL, so the customer can reprint a receipt without
 * signing in.
 */

import React, { useState } from "react";
import toast from "react-hot-toast";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { StateBlock, StatusBadge } from "./ui";
import { createReceiptLink, useOrders } from "./api";

export default function CustomerOrdersPage() {
  const { t } = useCustomerTranslation();
  const [page, setPage] = useState(1);
  const { data: orders, pagination, error, isLoading, mutate } = useOrders({ page, perPage: 10 });

  const copyReceiptLink = async (orderId) => {
    try {
      const response = await createReceiptLink(orderId);
      const url = response.data?.data?.receipt?.url || "";
      if (url && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
      }
      toast.success(t("customer.orders.receipt_copied"));
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || t("customer.common.error"));
    }
  };

  return (
    <div className="px-4 py-6 sm:px-8">
      <h1 className="text-2xl font-light text-restro-text">{t("customer.orders.title")}</h1>
      <p className="mt-1 text-sm text-restro-gray">{t("customer.orders.subtitle")}</p>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && orders.length === 0}
        onRetry={mutate}
        loadingText={t("customer.common.loading")}
        errorText={t("customer.orders.load_error")}
        emptyText={t("customer.orders.empty")}
      >
        <div className="mt-6 grid gap-4">
          {orders.map((order) => (
            <div
              key={order.id}
              className="rounded-2xl border border-restro-border-green bg-restro-card-bg p-5"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-restro-text">
                    {t("customer.orders.token")} {order.token_no ?? "—"}
                  </p>
                  <p className="text-xs text-restro-gray">{order.date}</p>
                </div>
                <StatusBadge status={order.state} />
              </div>

              <ul className="mt-4 grid gap-1">
                {(order.items || []).map((item) => (
                  <li key={item.id} className="flex items-center justify-between text-sm">
                    <span className="text-restro-text">
                      {item.quantity} x {item.title}
                    </span>
                    <span className="text-restro-gray">{item.price_minor}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-4 flex items-center justify-between">
                <span className="text-sm text-restro-gray">
                  {t("customer.common.total")}: {order.totals?.total}
                </span>
                <button
                  type="button"
                  onClick={() => copyReceiptLink(order.id)}
                  className="rounded-lg px-3 py-2 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
                >
                  {t("customer.orders.reprint")}
                </button>
              </div>
            </div>
          ))}
        </div>

        {pagination && pagination.totalPages > 1 ? (
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="rounded-lg px-3 py-2 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
            >
              {t("customer.common.back")}
            </button>
            <span className="text-sm text-restro-gray">
              {t("customer.orders.page")} {pagination.page} / {pagination.totalPages}
            </span>
            <button
              type="button"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((current) => current + 1)}
              className="rounded-lg px-3 py-2 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
            >
              {t("customer.common.save")}
            </button>
          </div>
        ) : null}
      </StateBlock>
    </div>
  );
}
