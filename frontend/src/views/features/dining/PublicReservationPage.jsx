/**
 * Public reservation — the guest facing view of a booking.
 *
 * The guest opens the link they received; the token identifies the booking and
 * the QR code (or the outlet code) identifies the restaurant.
 */

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import { cancelPublicReservation, getPublicReservation } from "./api";
import { StateBlock, StatusBadge } from "./ui";

export default function PublicReservationPage() {
  const { t } = useDiningTranslation();
  const [params] = useSearchParams();

  const token = params.get("token") || "";
  const qrcode = params.get("qrcode") || "";
  const outletCode = params.get("outlet_code") || "";

  const [reservation, setReservation] = useState(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const scope = qrcode ? { qrcode } : outletCode ? { outlet_code: outletCode } : {};

  const load = useCallback(async () => {
    if (!token) {
      setError(new Error(t("dining.public_reservation.not_found")));
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await getPublicReservation(token, scope);
      setReservation(res?.data || null);
    } catch (err) {
      console.error(err);
      setError(err);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, qrcode, outletCode]);

  useEffect(() => {
    load();
  }, [load]);

  const cancel = async () => {
    if (!window.confirm(t("dining.public_reservation.cancel_confirm"))) return;

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      const res = await cancelPublicReservation(token, "Cancelled by the guest", scope);
      toast.dismiss();
      toast.success(t("dining.public_reservation.cancelled"));
      setReservation(res?.data || null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-restro-bg-gray dark:bg-black px-4 py-8">
      <div className="max-w-xl mx-auto">
        <h2 className="text-2xl font-light text-restro-text">
          {t("dining.public_reservation.title")}
        </h2>
        <p className="text-sm text-restro-gray mt-1">
          {t("dining.public_reservation.subtitle")}
        </p>

        <StateBlock
          isLoading={loading}
          error={error}
          isEmpty={!loading && !error && !reservation}
          onRetry={load}
          loadingText={t("dining.common.loading")}
          errorText={t("dining.public_reservation.not_found")}
          emptyText={t("dining.public_reservation.not_found")}
        >
          {reservation ? (
            <div className="mt-6 px-5 py-5 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg">
              <div className="flex items-center justify-between gap-2">
                <p className="text-lg font-medium">{reservation.guest_name}</p>
                <StatusBadge
                  status={reservation.status}
                  label={t(`dining.public_reservation.status_${reservation.status}`)}
                />
              </div>

              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-restro-gray">{t("dining.public_reservation.booking")}</dt>
                  <dd>
                    {reservation.booking_date} {reservation.booking_time?.slice(0, 5)}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-restro-gray">{t("dining.public_reservation.party_size")}</dt>
                  <dd>{reservation.people_count}</dd>
                </div>
                {reservation.table_title ? (
                  <div className="flex justify-between gap-4">
                    <dt className="text-restro-gray">{t("dining.common.table")}</dt>
                    <dd>{reservation.table_title}</dd>
                  </div>
                ) : null}
                {reservation.occasion ? (
                  <div className="flex justify-between gap-4">
                    <dt className="text-restro-gray">{t("dining.public_reservation.occasion")}</dt>
                    <dd>{reservation.occasion}</dd>
                  </div>
                ) : null}
              </dl>

              {reservation.cancellation_policy ? (
                <p className="mt-4 text-xs text-restro-gray">
                  {t("dining.public_reservation.policy")}: {reservation.cancellation_policy}
                </p>
              ) : null}

              {["pending", "confirmed", "waitlisted"].includes(reservation.status) ? (
                <button
                  onClick={cancel}
                  disabled={busy}
                  className="mt-5 w-full text-sm rounded-lg border px-4 py-2 text-restro-red border-restro-border-green hover:bg-restro-button-hover disabled:opacity-40"
                >
                  {t("dining.public_reservation.cancel")}
                </button>
              ) : null}
            </div>
          ) : null}
        </StateBlock>
      </div>
    </div>
  );
}
