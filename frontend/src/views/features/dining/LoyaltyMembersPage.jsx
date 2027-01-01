/**
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
 * Loyalty members — the list of the members, their points and their ledger.
 */

import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconCoins, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  adjustLoyaltyPoints,
  deleteLoyaltyMember,
  joinLoyalty,
  redeemLoyaltyPoints,
  useLoyaltyMembers,
  useLoyaltyTransactions,
} from "./api";
import { Modal, StateBlock } from "./ui";

const EMPTY_FORM = { phone: "", name: "", email: "", birth_date: "", referral_code: "" };

export default function LoyaltyMembersPage() {
  const { t } = useDiningTranslation();
  const [search, setSearch] = useState("");
  const { data: members, error, isLoading, mutate } = useLoyaltyMembers(
    search ? { search } : {}
  );

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [points, setPoints] = useState("");
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setPoints("");
    setModal({ mode: "create" });
  };

  const openRedeem = (member) => {
    setPoints(String(member.points_balance || 0));
    setModal({ mode: "redeem", member });
  };

  const openAdjust = (member) => {
    setPoints("0");
    setModal({ mode: "adjust", member });
  };

  const save = async () => {
    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));

      if (modal.mode === "create") {
        await joinLoyalty({
          ...form,
          birth_date: form.birth_date || null,
        });
        toast.dismiss();
        toast.success(t("dining.members.created"));
      } else if (modal.mode === "redeem") {
        await redeemLoyaltyPoints(modal.member.id, { points: Number(points || 0) });
        toast.dismiss();
        toast.success(t("dining.members.redeemed"));
      } else if (modal.mode === "adjust") {
        await adjustLoyaltyPoints(modal.member.id, {
          points: Number(points || 0),
          description: "Manual adjustment",
        });
        toast.dismiss();
        toast.success(t("dining.members.adjusted"));
      }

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

  const remove = async (member) => {
    if (!window.confirm(t("dining.common.confirm"))) return;
    try {
      await deleteLoyaltyMember(member.id);
      toast.success(t("dining.members.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.loyalty} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("dining.members.title")}</h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.members.subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("dining.common.search_placeholder")}
            className="text-sm rounded-lg px-3 py-2 border border-mealy-border-green bg-transparent"
          />
          <button
            onClick={openCreate}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
          >
            <IconPlus size={22} stroke={iconStroke} /> {t("dining.members.join")}
          </button>
        </div>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && members.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.members.load_error")}
        emptyText={t("dining.members.empty")}
      >
        <div className="mt-8 overflow-x-auto">
          <table className="table">
            <thead>
              <tr className="text-mealy-text">
                <th>{t("dining.common.name")}</th>
                <th>{t("dining.common.phone")}</th>
                <th>{t("dining.members.points")}</th>
                <th>{t("dining.members.stamps")}</th>
                <th>{t("dining.members.lifetime_points")}</th>
                <th>{t("dining.members.referral_code")}</th>
                <th className="text-right">{t("dining.common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className="text-mealy-text">
                  <td>{member.name || "—"}</td>
                  <td>{member.phone}</td>
                  <td>{member.points_balance}</td>
                  <td>{member.stamps_balance}</td>
                  <td>{member.lifetime_points}</td>
                  <td>{member.referral_code || "—"}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <button
                        title={t("dining.members.redeem")}
                        onClick={() => openRedeem(member)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-text hover:bg-mealy-button-hover"
                      >
                        <IconCoins size={18} stroke={iconStroke} />
                      </button>
                      <button
                        title={t("dining.members.adjust")}
                        onClick={() => openAdjust(member)}
                        className="px-2 h-8 rounded-full text-xs flex items-center justify-center text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover"
                      >
                        {t("dining.members.adjust")}
                      </button>
                      <button
                        title={t("dining.common.delete")}
                        onClick={() => remove(member)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-red hover:bg-mealy-button-hover"
                      >
                        <IconTrash size={18} stroke={iconStroke} />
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
        title={
          modal?.mode === "create"
            ? t("dining.members.join")
            : modal?.mode === "redeem"
              ? t("dining.members.redeem")
              : t("dining.members.adjust")
        }
        onClose={() => setModal(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModal(null)}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-mealy-text border-mealy-border-green bg-mealy-card-bg hover:bg-mealy-button-hover"
            >
              {t("dining.common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={save}
              className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-mealy-border-green bg-mealy-green hover:bg-mealy-green-button-hover"
            >
              {t("dining.common.save")}
            </button>
          </>
        }
      >
        {modal?.mode === "create" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="member-phone">
                {t("dining.common.phone")}
              </label>
              <input
                id="member-phone"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder={t("dining.members.phone_placeholder")}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="member-name">
                {t("dining.common.name")}
              </label>
              <input
                id="member-name"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={t("dining.members.name_placeholder")}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="member-email">
                {t("dining.common.email")}
              </label>
              <input
                id="member-email"
                type="email"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="member-birthday">
                {t("dining.members.birth_date")}
              </label>
              <input
                id="member-birthday"
                type="date"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.birth_date}
                onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="member-referral">
                {t("dining.members.referral_code")}
              </label>
              <input
                id="member-referral"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.referral_code}
                onChange={(e) => setForm({ ...form, referral_code: e.target.value })}
              />
            </div>
          </div>
        ) : (
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="member-points">
              {modal?.mode === "redeem"
                ? t("dining.members.points_amount")
                : t("dining.members.adjust_points")}
            </label>
            <input
              id="member-points"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={points}
              onChange={(e) => setPoints(e.target.value)}
            />
          </div>
        )}
      </Modal>
    </Page>
  );
}
