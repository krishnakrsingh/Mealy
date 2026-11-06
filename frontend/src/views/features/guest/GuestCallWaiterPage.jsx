import React, { useState } from "react";
import useSWR from "swr";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  IconBellRinging,
  IconChevronLeft,
  IconCircleCheckFilled,
  IconLock,
  IconRefresh,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import {
  callWaiter,
  fetchTableStatus,
  makeIdempotencyKey,
  verifyTablePin,
} from "./guestApi";
import "../../../i18n/features/guest";

const TABLE_STATUS_KEYS = [
  "available",
  "occupied",
  "reserved",
  "ordering",
  "preparing",
  "ready",
  "billing",
  "cleaning",
  "unavailable",
];

export default function GuestCallWaiterPage({ qrcode: qrcodeProp, tableId: tableIdProp, onBack }) {
  const { t } = useTranslation("guest");
  const params = useParams();
  const qrcode = qrcodeProp || params.qrcode;
  const tableId = tableIdProp;

  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [note, setNote] = useState("");
  const [calling, setCalling] = useState(false);
  const [called, setCalled] = useState(false);

  const fetcher = async ([code, id]) => {
    const data = await fetchTableStatus(code, id);
    return data;
  };

  const { data, error, isLoading, mutate } = useSWR(
    qrcode && tableId ? [qrcode, tableId] : null,
    fetcher
  );

  const table = data?.table;

  const handleVerifyPin = async () => {
    if (!/^\d{4}$/.test(pin)) {
      setPinError(t("waiter.pin_required"));
      return;
    }
    setVerifying(true);
    setPinError("");
    try {
      await verifyTablePin(qrcode, tableId, pin);
      setUnlocked(true);
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === "PIN_RATE_LIMITED") setPinError(t("waiter.pin_rate_limited"));
      else if (code === "PIN_NOT_SET" || code === "PIN_EXPIRED") {
        setPinError(err?.response?.data?.message || t("waiter.pin_invalid"));
      } else setPinError(t("waiter.pin_invalid"));
    } finally {
      setVerifying(false);
    }
  };

  const handleCall = async () => {
    setCalling(true);
    try {
      await callWaiter(
        qrcode,
        { note: note.trim() || null, table_id: tableId ? Number(tableId) : null },
        makeIdempotencyKey("call-waiter")
      );
      setCalled(true);
      toast.success(t("waiter.called"));
    } catch (err) {
      toast.error(err?.response?.data?.message || t("common.load_error"));
    } finally {
      setCalling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="flex items-center gap-2 text-gray-500">
          <IconRefresh className="animate-spin" size={20} stroke={iconStroke} />
          <span>{t("waiter.loading")}</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-6 text-center max-w-sm w-full border border-restro-border-green">
          <p className="text-sm text-gray-500">{t("waiter.load_error")}</p>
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

  const needsPin = Boolean(table?.has_pin) && !unlocked;
  const statusKey = TABLE_STATUS_KEYS.includes(table?.status) ? table.status : "available";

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

        <h1 className="text-2xl font-bold">{t("waiter.title")}</h1>

        {table && (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-gray-500">{t("waiter.table")}</p>
              <p className="font-bold text-lg">{table.table_title || "—"}</p>
              {table.floor && (
                <p className="text-xs text-gray-500">
                  {t("table.floor")}: {table.floor}
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-xs text-gray-500">{t("waiter.status")}</p>
              <p className="font-semibold">{t(`table.${statusKey}`)}</p>
            </div>
          </div>
        )}

        {needsPin && (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4">
            <p className="text-sm font-semibold flex items-center gap-2">
              <IconLock size={16} stroke={iconStroke} />
              {t("waiter.pin_label")}
            </p>
            <div className="flex gap-2 mt-3">
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                placeholder={t("waiter.pin_placeholder")}
                className="input input-bordered w-full bg-transparent"
              />
              <button
                onClick={handleVerifyPin}
                disabled={verifying}
                className="btn bg-restro-green text-white"
              >
                {t("waiter.pin_verify")}
              </button>
            </div>
            {pinError && <p className="text-xs text-restro-red mt-2">{pinError}</p>}
          </div>
        )}

        {called ? (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-6 mt-4 text-center">
            <IconCircleCheckFilled size={54} className="text-restro-green mx-auto" />
            <p className="mt-3 font-semibold">{t("waiter.called")}</p>
          </div>
        ) : (
          <div className="bg-white dark:bg-restro-card-bg rounded-2xl border border-restro-border-green p-4 mt-4">
            <label className="text-sm font-semibold" htmlFor="waiter-note">
              {t("waiter.note_label")}
            </label>
            <textarea
              id="waiter-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("waiter.note_placeholder")}
              className="textarea textarea-bordered w-full mt-2 bg-transparent"
              maxLength={250}
            />
            <button
              onClick={handleCall}
              disabled={calling || needsPin}
              className="btn bg-restro-green text-white w-full mt-3"
            >
              <IconBellRinging size={18} stroke={iconStroke} />
              {calling ? t("common.loading") : t("waiter.call")}
            </button>
            {needsPin && (
              <p className="text-xs text-gray-500 mt-2">{t("waiter.pin_required")}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
