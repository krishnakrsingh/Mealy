/**
 * Waitlist — the queue of the guests waiting for a table.
 */

import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconBell, IconPlus, IconTable, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  cancelWaitlistEntry,
  convertWaitlistEntry,
  joinWaitlist,
  notifyWaitlistEntry,
  seatWaitlistEntry,
  useTables,
  useWaitlist,
} from "./api";
import { Modal, StateBlock, StatusBadge } from "./ui";

// No email control exists on this form; sending an empty string would fail
// the server's optional-email validation, so omit it entirely.
const EMPTY_FORM = { guest_name: "", phone: "", party_size: 2, notes: "" };

export default function WaitlistPage() {
  const { t } = useDiningTranslation();
  const { data: entries, error, isLoading, mutate } = useWaitlist();
  const { data: tables } = useTables();

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "create" });
  };

  const save = async () => {
    if (!form.guest_name.trim()) {
      toast.error(t("dining.common.required"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      await joinWaitlist({
        ...form,
        party_size: Number(form.party_size || 2),
      });
      toast.dismiss();
      toast.success(t("dining.waitlist.created"));
      await mutate();
      setModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const act = async (entry, action) => {
    try {
      toast.loading(t("dining.common.loading"));
      if (action === "notify") {
        await notifyWaitlistEntry(entry.id);
        toast.dismiss();
        toast.success(t("dining.waitlist.notified"));
      } else if (action === "seat") {
        await seatWaitlistEntry(entry.id, entry.table_id || null);
        toast.dismiss();
        toast.success(t("dining.waitlist.seated"));
      } else if (action === "cancel") {
        await cancelWaitlistEntry(entry.id);
        toast.dismiss();
        toast.success(t("dining.waitlist.cancelled"));
      } else if (action === "convert") {
        await convertWaitlistEntry(entry.id, {});
        toast.dismiss();
        toast.success(t("dining.waitlist.converted"));
      }
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("dining.waitlist.title")}</h3>
          <p className="text-sm text-restro-gray mt-1">{t("dining.waitlist.subtitle")}</p>
        </div>
        <button
          onClick={openCreate}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
        >
          <IconPlus size={22} stroke={iconStroke} /> {t("dining.waitlist.join")}
        </button>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && entries.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.waitlist.load_error")}
        emptyText={t("dining.waitlist.empty")}
      >
        <div className="mt-8 overflow-x-auto">
          <table className="table">
            <thead>
              <tr className="text-restro-text">
                <th>{t("dining.waitlist.position")}</th>
                <th>{t("dining.common.guest")}</th>
                <th>{t("dining.waitlist.party_size")}</th>
                <th>{t("dining.common.phone")}</th>
                <th>{t("dining.waitlist.wait")}</th>
                <th>{t("dining.common.status")}</th>
                <th className="text-right">{t("dining.common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id} className="text-restro-text">
                  <td>#{entry.position}</td>
                  <td>{entry.guest_name}</td>
                  <td>{entry.party_size}</td>
                  <td>{entry.phone || "—"}</td>
                  <td>
                    {entry.quoted_wait_minutes !== null
                      ? `${entry.quoted_wait_minutes} min`
                      : "—"}
                  </td>
                  <td>
                    <StatusBadge status={entry.status} />
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <button
                        title={t("dining.waitlist.notify")}
                        onClick={() => act(entry, "notify")}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-restro-text hover:bg-restro-button-hover"
                      >
                        <IconBell size={18} stroke={iconStroke} />
                      </button>
                      <button
                        title={t("dining.waitlist.seat")}
                        onClick={() => act(entry, "seat")}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-restro-text hover:bg-restro-button-hover"
                      >
                        <IconTable size={18} stroke={iconStroke} />
                      </button>
                      <button
                        title={t("dining.waitlist.convert")}
                        onClick={() => act(entry, "convert")}
                        className="px-2 h-8 rounded-full text-xs flex items-center justify-center text-restro-text border border-restro-border-green hover:bg-restro-button-hover"
                      >
                        {t("dining.waitlist.convert")}
                      </button>
                      <button
                        title={t("dining.waitlist.cancelled")}
                        onClick={() => act(entry, "cancel")}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-restro-red hover:bg-restro-button-hover"
                      >
                        <IconX size={18} stroke={iconStroke} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={t("dining.waitlist.join")}
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModal(null)}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-restro-text border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover"
            >
              {t("dining.common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={save}
              className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
            >
              {t("dining.common.save")}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="waitlist-name">
              {t("dining.common.guest")}
            </label>
            <input
              id="waitlist-name"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
              value={form.guest_name}
              onChange={(e) => setForm({ ...form, guest_name: e.target.value })}
              placeholder={t("dining.waitlist.guest_placeholder")}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="waitlist-phone">
              {t("dining.common.phone")}
            </label>
            <input
              id="waitlist-phone"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="waitlist-size">
              {t("dining.waitlist.party_size")}
            </label>
            <input
              id="waitlist-size"
              type="number"
              min={1}
              className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
              value={form.party_size}
              onChange={(e) => setForm({ ...form, party_size: e.target.value })}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="waitlist-notes">
              {t("dining.common.notes")}
            </label>
            <textarea
              id="waitlist-notes"
              className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
      </Modal>
    </Page>
  );
}
