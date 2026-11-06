/**
 * Public booking — the guest facing reservation request.
 */

import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import { createPublicReservation, usePublicSlots } from "./api";
import { StateBlock } from "./ui";

const EMPTY_FORM = {
  guest_name: "",
  phone: "",
  email: "",
  people_count: 2,
  client_notes: "",
  occasion: "",
};

export default function PublicBookingPage() {
  const { t } = useDiningTranslation();
  const [params] = useSearchParams();

  const qrcode = params.get("qrcode") || "";
  const outletCode = params.get("outlet_code") || "";
  const scope = qrcode ? { qrcode } : outletCode ? { outlet_code: outletCode } : {};

  const today = new Date();
  const defaultDate = today.toISOString().slice(0, 10);

  const [form, setForm] = useState(EMPTY_FORM);
  const [bookingDate, setBookingDate] = useState(defaultDate);
  const [bookingTime, setBookingTime] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const {
    data: slots,
    isLoading: slotsLoading,
    error: slotsError,
  } = usePublicSlots({ ...scope, from: bookingDate, to: bookingDate });

  const scopeKey = qrcode || outletCode;

  useEffect(() => {
    if (!bookingTime) return;
    const stillAvailable = (slots || []).some(
      (slot) => String(slot.slot_time).slice(0, 5) === bookingTime
    );
    if (!stillAvailable && !slotsLoading) setBookingTime("");
  }, [slots, slotsLoading, bookingTime]);

  const submit = async () => {
    if (!form.guest_name.trim()) {
      toast.error(t("dining.common.required"));
      return;
    }
    if (!bookingTime) {
      toast.error(t("dining.common.required"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      const res = await createPublicReservation(
        {
          ...form,
          people_count: Number(form.people_count || 1),
          booking_date: bookingDate,
          booking_time: bookingTime,
          source: "public",
        },
        scope
      );
      toast.dismiss();
      toast.success(t("dining.public_booking.success"));
      setDone(res?.data || null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const availableSlots = (slots || []).filter(
    (slot) => !slot.is_blocked && Number(slot.available || 0) >= Number(form.people_count || 1)
  );

  if (done) {
    return (
      <div className="min-h-screen bg-restro-bg-gray dark:bg-black px-4 py-8">
        <div className="max-w-xl mx-auto px-5 py-6 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg">
          <h2 className="text-xl">{t("dining.public_booking.success")}</h2>
          <p className="mt-2 text-sm text-restro-gray">
            {done.booking_date} {String(done.booking_time || "").slice(0, 5)} ·{" "}
            {done.people_count} {t("dining.common.guests")}
          </p>
          {done.public_token ? (
            <p className="mt-3 text-xs text-restro-gray break-all">
              {done.public_token}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-restro-bg-gray dark:bg-black px-4 py-8">
      <div className="max-w-xl mx-auto">
        <h2 className="text-2xl font-light text-restro-text">
          {t("dining.public_booking.title")}
        </h2>
        <p className="text-sm text-restro-gray mt-1">{t("dining.public_booking.subtitle")}</p>

        <div className="mt-6 px-5 py-5 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-name">
                {t("dining.public_booking.name")}
              </label>
              <input
                id="booking-name"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                value={form.guest_name}
                onChange={(e) => setForm({ ...form, guest_name: e.target.value })}
              />
            </div>

            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-phone">
                {t("dining.public_booking.phone")}
              </label>
              <input
                id="booking-phone"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>

            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-email">
                {t("dining.public_booking.email")}
              </label>
              <input
                id="booking-email"
                type="email"
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>

            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-size">
                {t("dining.public_booking.party_size")}
              </label>
              <input
                id="booking-size"
                type="number"
                min={1}
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                value={form.people_count}
                onChange={(e) => setForm({ ...form, people_count: e.target.value })}
              />
            </div>

            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-date">
                {t("dining.public_booking.booking_date")}
              </label>
              <input
                id="booking-date"
                type="date"
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                value={bookingDate}
                onChange={(e) => setBookingDate(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-occasion">
                {t("dining.public_booking.occasion")}
              </label>
              <input
                id="booking-occasion"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                value={form.occasion}
                onChange={(e) => setForm({ ...form, occasion: e.target.value })}
              />
            </div>
          </div>

          <div className="mt-4">
            <span className="mb-1 block text-gray-500 text-sm">
              {t("dining.public_booking.booking_time")}
            </span>
            <StateBlock
              isLoading={slotsLoading}
              error={slotsError}
              isEmpty={!slotsLoading && !slotsError && availableSlots.length === 0}
              loadingText={t("dining.common.loading")}
              errorText={t("dining.common.error_loading")}
              emptyText={t("dining.public_booking.no_slots")}
            >
              <div className="flex flex-wrap gap-2">
                {availableSlots.map((slot) => (
                  <button
                    key={slot.id}
                    onClick={() => setBookingTime(String(slot.slot_time).slice(0, 5))}
                    className={`px-3 py-1 rounded-lg text-sm border ${
                      bookingTime === String(slot.slot_time).slice(0, 5)
                        ? "text-white bg-restro-green border-restro-border-green"
                        : "text-restro-text border-restro-border-green hover:bg-restro-button-hover"
                    }`}
                  >
                    {String(slot.slot_time).slice(0, 5)}
                  </button>
                ))}
              </div>
            </StateBlock>
          </div>

          <div className="mt-4">
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="booking-notes">
              {t("dining.public_booking.notes")}
            </label>
            <textarea
              id="booking-notes"
              className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
              value={form.client_notes}
              onChange={(e) => setForm({ ...form, client_notes: e.target.value })}
            />
          </div>

          {error ? (
            <p className="mt-3 text-xs text-restro-red">{error?.message}</p>
          ) : null}

          <button
            onClick={submit}
            disabled={busy || !scopeKey}
            className="mt-5 w-full text-sm rounded-lg border px-4 py-2 text-white bg-restro-green border-restro-border-green hover:bg-restro-green-button-hover disabled:opacity-40"
          >
            {t("dining.public_booking.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}
