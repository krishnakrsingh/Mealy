import React, { useEffect, useState } from "react";
import useSWR from "swr";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  IconChevronLeft,
  IconCircleCheckFilled,
  IconClock,
  IconRefresh,
  IconX,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { cancelGuestOrder, fetchGuestOrder, fetchGuestOrders, getStoredSessionToken } from "./guestApi";
import socket, { initSocket } from "../../../utils/socket";
import "../../../i18n/features/guest";

const STAGES = ["received", "preparing", "ready", "served"];

function formatDate(value) {
  if (!value) return "";
  try {
    return new Date(value).toLocaleString();
  } catch (error) {
    return String(value);
  }
}

export default function GuestOrderStatusPage({
  qrcode: qrcodeProp,
  orderId: orderIdProp,
  onBack,
}) {
  const { t } = useTranslation("guest");
  const params = useParams();
  const qrcode = qrcodeProp || params.qrcode;
  const orderId = orderIdProp || params.orderId;

  const [cancelling, setCancelling] = useState(false);

  const fetcher = async ([code, id]) => {
    const data = await fetchGuestOrder(code, id);
    return data;
  };

  const historyFetcher = async (code) => {
    const data = await fetchGuestOrders(code);
    return data;
  };

  const { data: history } = useSWR(
    !orderId && qrcode ? qrcode : null,
    historyFetcher,
    { refreshInterval: 30000 }
  );

  const latestOrderId =
    orderId || (history?.orders && history.orders.length ? history.orders[0].id : null);

  const { data, error, isLoading, mutate } = useSWR(
    qrcode && latestOrderId ? [qrcode, latestOrderId] : null,
    fetcher,
    { refreshInterval: 15000, revalidateOnFocus: true }
  );

  /* Phase 4: live updates over the per-order socket room. The 15s poll
     above stays as the fallback when the socket is down. */
  useEffect(() => {
    if (!qrcode || !latestOrderId) return undefined;
    initSocket();
    const token = getStoredSessionToken(qrcode);
    const join = () => {
      if (token) socket.emit("join_guest_order", { orderId: Number(latestOrderId), sessionToken: token });
    };
    const onUpdate = (payload) => {
      if (Number(payload?.order_id) === Number(latestOrderId)) mutate();
    };
    const onConnect = () => {
      join();
      mutate(); // reconnect: never serve stale status
    };
    socket.on("order_update", onUpdate);
    socket.on("connect", onConnect);
    if (socket.connected) join();
    return () => {
      socket.off("order_update", onUpdate);
      socket.off("connect", onConnect);
    };
  }, [qrcode, latestOrderId, mutate]);

  const order = data?.order;
  const timeline = data?.timeline || [];
  const currentStatus = data?.status || "received";

  const handleCancel = async () => {
    if (!orderId) return;
    setCancelling(true);
    try {
      await cancelGuestOrder(qrcode, orderId);
      toast.success(t("status.cancelled_success"));
      await mutate();
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === "ORDER_NOT_CANCELLABLE") {
        toast.error(t("status.cancel_not_allowed"));
      } else {
        toast.error(err?.response?.data?.message || t("common.load_error"));
      }
    } finally {
      setCancelling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="flex items-center gap-2 text-gray-500">
          <IconRefresh className="animate-spin" size={20} stroke={iconStroke} />
          <span>{t("status.loading")}</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-6 text-center max-w-sm w-full border border-restro-border-green">
          <p className="text-sm text-gray-500">{t("status.load_error")}</p>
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

  if (!order) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-6 text-center max-w-sm w-full border border-restro-border-green">
          <p className="text-sm text-gray-500">{t("status.empty")}</p>
        </div>
      </div>
    );
  }

  const cancelled = currentStatus === "cancelled";
  const activeIndex = STAGES.indexOf(currentStatus);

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

        <h1 className="text-2xl font-bold">{t("status.title")}</h1>

        <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-gray-500">{t("status.order_number")}</p>
              <p className="font-bold text-lg">#{order.id}</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500">{t("status.total")}</p>
              <p className="font-bold text-lg text-restro-green">
                {order.currency} {Number(order.total_amount || 0).toFixed(2)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-gray-500 mt-3">
            <IconClock size={14} stroke={iconStroke} />
            <span>
              {t("status.placed_at")} {formatDate(order.date)}
            </span>
          </div>
        </div>

        {/* progress */}
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4">
          <p className="text-sm font-semibold mb-3">{t("status.timeline")}</p>

          {cancelled ? (
            <div className="flex items-center gap-3 text-restro-red">
              <IconX size={22} stroke={iconStroke} />
              <span className="font-semibold">{t("status.cancelled")}</span>
            </div>
          ) : (
            <ol className="flex flex-col gap-3">
              {STAGES.map((stage, index) => {
                const done = index <= activeIndex;
                const entry = [...timeline].reverse().find((e) => e.status === stage);
                return (
                  <li key={stage} className="flex items-start gap-3">
                    <span
                      className={`mt-1 h-3 w-3 rounded-full ${
                        done ? "bg-restro-green" : "bg-gray-300 dark:bg-gray-700"
                      }`}
                    />
                    <div>
                      <p
                        className={`text-sm ${
                          done ? "font-semibold" : "text-gray-400"
                        }`}
                      >
                        {t(`status.${stage}`)}
                      </p>
                      {entry?.at && (
                        <p className="text-xs text-gray-500">{formatDate(entry.at)}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {/* items */}
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4">
          <ul className="flex flex-col gap-2">
            {(data?.items || []).map((item) => (
              <li key={item.id} className="flex justify-between text-sm">
                <span>
                  {item.quantity} × {item.title}
                  {item.variant_title ? ` (${item.variant_title})` : ""}
                </span>
                <span className="text-gray-500">
                  {order.currency} {Number(item.line_total || 0).toFixed(2)}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {!cancelled && activeIndex >= 0 && activeIndex < STAGES.length - 1 && (
          <button
            onClick={handleCancel}
            disabled={cancelling}
            className="btn btn-outline btn-error w-full mt-4"
          >
            {cancelling ? t("common.loading") : t("status.cancel_order")}
          </button>
        )}

        {cancelled && (
          <div className="flex items-center justify-center gap-2 mt-4 text-sm text-gray-500">
            <IconCircleCheckFilled size={18} stroke={iconStroke} />
            {t("status.cancelled")}
          </div>
        )}
      </div>
    </div>
  );
}
