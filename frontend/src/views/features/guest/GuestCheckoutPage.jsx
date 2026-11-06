import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  IconAlertTriangle,
  IconChevronLeft,
  IconCircleCheckFilled,
  IconCreditCard,
  IconLock,
  IconRefresh,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import {
  confirmCheckout,
  createCheckout,
  fetchCheckout,
  makeIdempotencyKey,
} from "./guestApi";
import "../../../i18n/features/guest";

/* Phase 1: cart scoped to this QR code — no mixing across restaurants. */
const CART_KEY_PREFIX = "RESTROPROSAAS__CART__";

function cartKey(qrcode) {
  return `${CART_KEY_PREFIX}${qrcode || "default"}`;
}

function readLocalCart(qrcode) {
  try {
    const raw = window.localStorage.getItem(cartKey(qrcode));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function clearLocalCart(qrcode) {
  try {
    window.localStorage.removeItem(cartKey(qrcode));
  } catch (error) {
    /* storage disabled */
  }
}

/**
 * Self-order checkout.
 *
 * The amount is computed on the server; the phone only sends the item ids.
 * A sandbox payment is always labelled as such — the UI never claims that a
 * simulated payment settled.
 */
export default function GuestCheckoutPage({
  qrcode: qrcodeProp,
  items: itemsProp,
  onBack,
  onPaid,
}) {
  const { t } = useTranslation("guest");
  const params = useParams();
  const qrcode = qrcodeProp || params.qrcode;

  const items = useMemo(() => {
    if (Array.isArray(itemsProp) && itemsProp.length) return itemsProp;
    return readLocalCart(qrcode);
  }, [itemsProp, qrcode]);

  const [checkout, setCheckout] = useState(null);
  const [state, setState] = useState("loading"); // loading | ready | paying | success | error
  const [errorMessage, setErrorMessage] = useState("");
  const idempotencyKeyRef = useRef(makeIdempotencyKey("checkout"));

  const startCheckout = async () => {
    if (!items.length) {
      setState("error");
      setErrorMessage(t("checkout.empty"));
      return;
    }
    setState("loading");
    setErrorMessage("");
    try {
      const data = await createCheckout(
        qrcode,
        items.map((item) => ({
          item_id: item.item_id ?? item.id,
          variant_id: item.variant_id ?? null,
          addon_ids: item.addons_ids ?? item.addon_ids ?? [],
          quantity: item.quantity ?? 1,
          notes: item.notes ?? null,
        })),
        idempotencyKeyRef.current
      );
      setCheckout(data);
      setState("ready");
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || t("checkout.load_error"));
      setState("error");
    }
  };

  useEffect(() => {
    startCheckout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrcode]);

  const handlePay = async () => {
    if (!checkout?.checkout_token) return;
    setState("paying");
    try {
      const data = await confirmCheckout(qrcode, checkout.checkout_token, {});
      const updated = data.checkout || (await fetchCheckout(qrcode, checkout.checkout_token));
      setCheckout(updated);
      setState("success");
      toast.success(t("checkout.success"));
      clearLocalCart(qrcode); // Phase 1: placed items must not resurrect
      if (onPaid) onPaid(updated);
    } catch (err) {
      setErrorMessage(err?.response?.data?.message || t("checkout.failed"));
      setState("error");
    }
  };

  const isSandbox = Boolean(checkout?.is_sandbox);
  const totals = checkout?.totals;
  const payable = totals?.payable_total_minor ?? 0;
  const payableFormatted =
    totals?.payable_total_formatted ||
    `${checkout?.currency || "INR"} ${(payable / 100).toFixed(2)}`;

  if (state === "loading") {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="flex items-center gap-2 text-gray-500">
          <IconRefresh className="animate-spin" size={20} stroke={iconStroke} />
          <span>{t("checkout.loading")}</span>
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

        <h1 className="text-2xl font-bold">{t("checkout.title")}</h1>

        {isSandbox && (
          <div className="alert alert-warning mt-4 text-sm">
            <IconAlertTriangle size={18} stroke={iconStroke} />
            <span>{t("checkout.sandbox_notice")}</span>
          </div>
        )}

        {state === "error" && (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-6 mt-4 text-center">
            <p className="text-sm text-restro-red">{errorMessage || t("checkout.failed")}</p>
            <button
              onClick={startCheckout}
              className="mt-4 bg-restro-green text-white px-5 py-2 rounded-lg"
            >
              {t("checkout.retry_payment")}
            </button>
          </div>
        )}

        {state === "success" && (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-6 mt-4 text-center">
            <IconCircleCheckFilled size={54} className="text-restro-green mx-auto" />
            <p className="mt-3 font-semibold">{t("checkout.success")}</p>
            {checkout?.order_id && (
              <p className="text-sm text-gray-500 mt-1">
                {t("checkout.order_number")} #{checkout.order_id}
              </p>
            )}
            {checkout?.payment_status === "captured" &&
              checkout?.settlement_status !== "settled" && (
                <p className="text-xs text-gray-500 mt-2">
                  {t("checkout.not_settled_notice")}
                </p>
              )}
            {checkout?.status === "failed" && (
              <p className="text-xs text-restro-red mt-2">{t("checkout.paid_notice")}</p>
            )}
          </div>
        )}

        {(state === "ready" || state === "paying") && checkout && (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-gray-500">{t("checkout.amount")}</span>
              <span className="font-bold text-xl text-restro-green">{payableFormatted}</span>
            </div>

            <ul className="mt-4 flex flex-col gap-1 text-sm text-gray-600">
              {items.map((item, index) => (
                <li key={index} className="flex justify-between">
                  <span>
                    {item.quantity} × {item.title}
                  </span>
                </li>
              ))}
            </ul>

            <button
              onClick={handlePay}
              disabled={state === "paying"}
              className="btn bg-restro-green text-white w-full mt-4"
            >
              <IconCreditCard size={18} stroke={iconStroke} />
              {state === "paying" ? t("checkout.paying") : t("checkout.pay_now")}
            </button>

            <p className="text-xs text-gray-500 flex items-center justify-center gap-1 mt-3">
              <IconLock size={12} stroke={iconStroke} />
              {t("checkout.sandbox_notice")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
