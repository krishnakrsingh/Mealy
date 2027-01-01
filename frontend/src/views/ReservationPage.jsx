import React, { useState } from "react";
import { toast } from "react-hot-toast";
import { IconPlus, IconX } from "@tabler/icons-react";
import Page from "../components/Page";
import ReservationStatusBoard from "../components/ReservationStatusBoard";
import { useDiningTranslation } from "../i18n/features/dining";
import { createReservation } from "./features/dining/api";
import { getUserDetailsInLocalStorage } from "../helpers/UserDetails";
import { hasPermission } from "../helpers/permissionHelper";
import { PERMISSIONS } from "../config/permissions";

/**
 * Unified Reservations page powered exclusively by `/api/v1/reservations/v2/*`.
 * Replaces the legacy v1 CRUD table with the v2 lifecycle status board and a
 * direct create modal.
 */
export default function ReservationPage() {
  const { t: dt } = useDiningTranslation();
  const user = getUserDetailsInLocalStorage();
  const canManage = hasPermission(user, [
    PERMISSIONS.RESERVATIONS_MANAGE,
    PERMISSIONS.RESERVATIONS_CREATE,
    PERMISSIONS.POS_TABLE_MANAGE,
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [form, setForm] = useState({
    guest_name: "",
    phone: "",
    booking_date: today,
    booking_time: "19:00",
    people_count: 2,
    notes: "",
  });

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.guest_name.trim()) {
      toast.error(dt("dining.common.error"));
      return;
    }
    setSubmitting(true);
    try {
      await createReservation({
        guest_name: form.guest_name.trim(),
        phone: form.phone.trim() || undefined,
        booking_date: form.booking_date,
        booking_time: form.booking_time,
        people_count: Number(form.people_count) || 2,
        notes: form.notes.trim() || undefined,
      });
      toast.success(dt("dining.common.success"));
      setModalOpen(false);
      setForm({
        guest_name: "",
        phone: "",
        booking_date: today,
        booking_time: "19:00",
        people_count: 2,
        notes: "",
      });
      setRefreshToken((n) => n + 1);
    } catch (err) {
      toast.error(err?.response?.data?.message || dt("dining.common.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Page>
      <div className="flex flex-wrap gap-4 flex-col md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="text-2xl">{dt("dining.reservations.title")}</h3>
          <p className="text-sm text-mealy-text mt-1">
            {dt("dining.reservations.subtitle")}
          </p>
        </div>

        {canManage ? (
          <button
            onClick={() => setModalOpen(true)}
            className="rounded-lg border bg-mealy-gray-light hover:bg-mealy-button-hover transition active:scale-95 hover:shadow-lg px-3 py-2 text-sm flex items-center gap-1.5 text-mealy-text border-mealy-border-green"
          >
            <IconPlus size={18} stroke={1.8} />
            {dt("dining.common.add") || "New Reservation"}
          </button>
        ) : null}
      </div>

      <ReservationStatusBoard refreshToken={refreshToken} />

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-mealy-background border border-mealy-border-green p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-lg font-medium text-mealy-text">
                {dt("dining.reservations.title")}
              </h4>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-full hover:bg-mealy-button-hover text-mealy-text"
                aria-label="Close"
              >
                <IconX size={18} />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="text-xs text-mealy-gray block mb-1">
                  {dt("dining.common.guest")}
                </label>
                <input
                  required
                  type="text"
                  className="w-full text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text"
                  value={form.guest_name}
                  onChange={(e) => setForm({ ...form, guest_name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-mealy-gray block mb-1">
                    {dt("dining.common.date")}
                  </label>
                  <input
                    required
                    type="date"
                    className="w-full text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text"
                    value={form.booking_date}
                    onChange={(e) => setForm({ ...form, booking_date: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs text-mealy-gray block mb-1">
                    {dt("dining.common.time")}
                  </label>
                  <input
                    required
                    type="time"
                    className="w-full text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text"
                    value={form.booking_time}
                    onChange={(e) => setForm({ ...form, booking_time: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-mealy-gray block mb-1">
                    {dt("dining.common.guests")}
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={100}
                    className="w-full text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text"
                    value={form.people_count}
                    onChange={(e) => setForm({ ...form, people_count: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs text-mealy-gray block mb-1">Phone</label>
                  <input
                    type="tel"
                    className="w-full text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-mealy-gray block mb-1">Notes</label>
                <textarea
                  rows={2}
                  className="w-full text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent text-mealy-text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm rounded-lg border border-mealy-border-green text-mealy-text hover:bg-mealy-button-hover"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm rounded-lg bg-mealy-green text-white hover:opacity-90 disabled:opacity-50"
                >
                  {submitting ? dt("dining.common.loading") : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </Page>
  );
}
