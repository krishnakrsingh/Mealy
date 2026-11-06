import React from "react";
import useSWR from "swr";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { IconChevronLeft, IconRefresh, IconShoppingBag } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { fetchGuestOrders } from "./guestApi";
import "../../../i18n/features/guest";

const STATUS_KEYS = ["received", "preparing", "ready", "served", "cancelled"];

function formatDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString();
  } catch (error) {
    return String(value);
  }
}

export default function GuestOrderHistoryPage({ qrcode: qrcodeProp, onBack, onSelectOrder }) {
  const { t } = useTranslation("guest");
  const params = useParams();
  const qrcode = qrcodeProp || params.qrcode;

  const fetcher = async (code) => {
    const data = await fetchGuestOrders(code);
    return data;
  };

  const { data, error, isLoading, mutate } = useSWR(qrcode ? qrcode : null, fetcher, {
    refreshInterval: 30000,
  });

  const orders = data?.orders || [];

  if (isLoading) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="flex items-center gap-2 text-gray-500">
          <IconRefresh className="animate-spin" size={20} stroke={iconStroke} />
          <span>{t("history.loading")}</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-6 text-center max-w-sm w-full border border-restro-border-green">
          <p className="text-sm text-gray-500">{t("history.load_error")}</p>
          <button
            onClick={() => mutate()}
            className="mt-4 bg-restro-green text-white px-5 py-2 rounded-lg"
          >
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (!orders.length) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-8 text-center max-w-sm w-full border border-restro-border-green">
          <IconShoppingBag size={44} className="mx-auto text-gray-400" stroke={iconStroke} />
          <p className="mt-3 text-sm text-gray-500">{t("history.empty")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-h-screen bg-gray-100 dark:bg-black pb-10">
      <div className="max-w-2xl mx-auto px-4 py-5">
        {onBack && (
          <button
            onClick={onBack}
            className="btn btn-circle btn-ghost btn-sm mb-2"
            aria-label={t("common.back")}
          >
            <IconChevronLeft size={22} stroke={iconStroke} />
          </button>
        )}

        <h1 className="text-2xl font-bold">{t("history.title")}</h1>

        <div className="flex flex-col gap-3 mt-4">
          {orders.map((order) => {
            const statusKey = STATUS_KEYS.includes(order.status) ? order.status : "received";
            return (
              <div
                key={order.id}
                className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-gray-500">{t("history.order_number")}</p>
                    <p className="font-bold text-lg">#{order.id}</p>
                    <p className="text-xs text-gray-500">
                      {t("history.placed_at")} {formatDate(order.date)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-gray-500">{t("history.total")}</p>
                    <p className="font-bold text-restro-green">
                      {order.currency} {Number(order.total_amount || 0).toFixed(2)}
                    </p>
                    <span className="badge badge-sm mt-1">{t(`status.${statusKey}`)}</span>
                  </div>
                </div>

                {onSelectOrder && (
                  <button
                    onClick={() => onSelectOrder(order.id)}
                    className="btn btn-sm btn-outline w-full mt-3"
                  >
                    {t("history.view")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
