import React, { useState } from "react";
import { toast } from "react-hot-toast";
import { useDiningTranslation } from "../i18n/features/dining";
import {
  cancelReservation as cancelV2Reservation,
  completeReservation as completeV2Reservation,
  confirmReservation as confirmV2Reservation,
  markNoShow as markV2NoShow,
  seatReservation as seatV2Reservation,
  useReservations as useV2Reservations,
} from "../views/features/dining/api";
import { StatusBadge } from "../views/features/dining/ui";

/**
 * Reservation status board (v2 lifecycle actions for staff).
 * Extracted from ReservationPage.jsx.
 */
export default function ReservationStatusBoard({ onBack, refreshToken }) {
  const { t } = useDiningTranslation();

  const today = new Date();
  const todayString = today.toISOString().slice(0, 10);

  const [from, setFrom] = useState(todayString);
  const [to, setTo] = useState(todayString);
  const [busyId, setBusyId] = useState(null);

  const { data: reservations, error, isLoading, mutate } = useV2Reservations({
    from,
    to,
  });

  React.useEffect(() => {
    if (refreshToken) mutate();
  }, [refreshToken, mutate]);

  const act = async (reservation, action) => {
    setBusyId(reservation.id);
    try {
      toast.loading(t('dining.common.loading'));

      if (action === 'confirm') {
        await confirmV2Reservation(reservation.id, reservation.table_id);
      } else if (action === 'seat') {
        await seatV2Reservation(reservation.id, reservation.table_id);
      } else if (action === 'complete') {
        await completeV2Reservation(reservation.id);
      } else if (action === 'no_show') {
        await markV2NoShow(reservation.id);
      } else if (action === 'cancel') {
        await cancelV2Reservation(reservation.id, 'Cancelled by the staff');
      }

      toast.dismiss();
      toast.success(t('dining.common.success'));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t('dining.common.error'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <input
            type="date"
            className="text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <input
            type="date"
            className="text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>

        {onBack ? (
          <button
            onClick={onBack}
            className="text-sm rounded-lg border px-3 py-1 text-mealy-text border-mealy-border-green hover:bg-mealy-button-hover"
          >
            {t('dining.common.back')}
          </button>
        ) : null}
      </div>

      {isLoading ? (
        <div className="mt-10 flex items-center justify-center gap-3 text-mealy-text">
          <span className="loading loading-spinner loading-md" />
          <span>{t('dining.common.loading')}</span>
        </div>
      ) : error ? (
        <div className="mt-10 rounded-2xl border border-mealy-border-green p-8 text-center">
          <p className="text-mealy-text">{t('dining.common.error_loading')}</p>
          <p className="text-xs text-mealy-gray mt-2">{error?.message}</p>
        </div>
      ) : reservations.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-mealy-border-green p-12 text-center">
          <p className="text-mealy-text">{t('dining.common.empty')}</p>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="table">
            <thead>
              <tr className="text-mealy-text">
                <th>{t('dining.common.date')}</th>
                <th>{t('dining.common.time')}</th>
                <th>{t('dining.common.guest')}</th>
                <th>{t('dining.common.guests')}</th>
                <th>{t('dining.common.table')}</th>
                <th>{t('dining.common.status')}</th>
                <th className="text-right">{t('dining.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((reservation) => (
                <tr key={reservation.id} className="text-mealy-text">
                  <td>{reservation.booking_date}</td>
                  <td>{String(reservation.booking_time || '').slice(0, 5)}</td>
                  <td>{reservation.guest_name || reservation.customer_id || '—'}</td>
                  <td>{reservation.people_count}</td>
                  <td>{reservation.table_title || '—'}</td>
                  <td>
                    <StatusBadge status={reservation.status} />
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      {reservation.status === 'pending' ? (
                        <button
                          disabled={busyId === reservation.id}
                          onClick={() => act(reservation, 'confirm')}
                          className="px-2 h-8 rounded-full text-xs text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover disabled:opacity-40"
                        >
                          {t('dining.public_reservation.status_confirmed')}
                        </button>
                      ) : null}
                      {reservation.status === 'confirmed' ? (
                        <button
                          disabled={busyId === reservation.id}
                          onClick={() => act(reservation, 'seat')}
                          className="px-2 h-8 rounded-full text-xs text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover disabled:opacity-40"
                        >
                          {t('dining.public_reservation.status_seated')}
                        </button>
                      ) : null}
                      {reservation.status === 'seated' ? (
                        <button
                          disabled={busyId === reservation.id}
                          onClick={() => act(reservation, 'complete')}
                          className="px-2 h-8 rounded-full text-xs text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover disabled:opacity-40"
                        >
                          {t('dining.public_reservation.status_completed')}
                        </button>
                      ) : null}
                      {['pending', 'confirmed'].includes(reservation.status) ? (
                        <>
                          <button
                            disabled={busyId === reservation.id}
                            onClick={() => act(reservation, 'no_show')}
                            className="px-2 h-8 rounded-full text-xs text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover disabled:opacity-40"
                          >
                            {t('dining.public_reservation.status_no_show')}
                          </button>
                          <button
                            disabled={busyId === reservation.id}
                            onClick={() => act(reservation, 'cancel')}
                            className="px-2 h-8 rounded-full text-xs text-mealy-red border border-mealy-border-green hover:bg-mealy-button-hover disabled:opacity-40"
                          >
                            {t('dining.public_reservation.status_cancelled')}
                          </button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
