/**
 * Gift cards — issue, activate, reload and redeem.
 */

import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconPlus, IconRefresh } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  activateGiftCard,
  issueGiftCard,
  reloadGiftCard,
  useGiftCards,
  useGiftCardTransactions,
  writeOffGiftCard,
} from "./api";
import { Modal, StateBlock, StatusBadge } from "./ui";

const EMPTY_FORM = {
  customer_name: "",
  customer_phone: "",
  amount: "",
  expires_at: "",
  pin: "",
};

export default function GiftCardsPage() {
  const { t } = useDiningTranslation();
  const [search, setSearch] = useState("");
  const { data: cards, error, isLoading, mutate } = useGiftCards(
    search ? { search } : {}
  );

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);

  const openIssue = () => {
    setForm(EMPTY_FORM);
    setModal({ mode: "issue" });
  };

  const openReload = (card) => {
    setAmount("");
    setModal({ mode: "reload", card });
  };

  const save = async () => {
    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));

      if (modal.mode === "issue") {
        await issueGiftCard({
          customer_name: form.customer_name || null,
          customer_phone: form.customer_phone || null,
          amount: Number(form.amount || 0),
          expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
          pin: form.pin || undefined,
        });
        toast.dismiss();
        toast.success(t("dining.gift_cards.issued"));
      } else if (modal.mode === "reload") {
        await reloadGiftCard(modal.card.id, { amount: Number(amount || 0) });
        toast.dismiss();
        toast.success(t("dining.gift_cards.reloaded"));
      } else if (modal.mode === "activate") {
        await activateGiftCard(modal.card.id, form.pin || undefined);
        toast.dismiss();
        toast.success(t("dining.gift_cards.activated"));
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

  const breakCard = async (card) => {
    if (!window.confirm(t("dining.gift_cards.breakage_confirm"))) return;
    try {
      await writeOffGiftCard(card.id, "Breakage write-off");
      toast.success(t("dining.gift_cards.broken"));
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
          <h3 className="text-3xl font-light text-mealy-text">
            {t("dining.gift_cards.title")}
          </h3>
          <p className="text-sm text-mealy-gray mt-1">{t("dining.gift_cards.subtitle")}</p>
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
            onClick={openIssue}
            className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-mealy-text bg-mealy-gray border-mealy-border-green hover:bg-mealy-button-hover"
          >
            <IconPlus size={22} stroke={iconStroke} /> {t("dining.gift_cards.issue")}
          </button>
        </div>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={!isLoading && !error && cards.length === 0}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.gift_cards.load_error")}
        emptyText={t("dining.gift_cards.empty")}
      >
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {cards.map((card) => (
            <div
              key={card.id}
              className="px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{card.card_number}</p>
                  <p className="text-xs text-mealy-gray">
                    {card.customer_name || "—"} · {card.customer_phone || "—"}
                  </p>
                </div>
                <StatusBadge status={card.status} />
              </div>

              <p className="mt-3 text-2xl">{card.balance}</p>
              <p className="text-xs text-mealy-gray">
                {t("dining.gift_cards.expires_at")}: {card.expires_at || "—"}
              </p>

              <div className="mt-3 flex flex-wrap gap-1">
                {card.status === "inactive" ? (
                  <button
                    onClick={() => {
                      setForm({ ...form, pin: "" });
                      setModal({ mode: "activate", card });
                    }}
                    className="px-2 h-8 rounded-full text-xs flex items-center justify-center text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover"
                  >
                    {t("dining.gift_cards.activate")}
                  </button>
                ) : null}

                <button
                  onClick={() => openReload(card)}
                  className="px-2 h-8 rounded-full text-xs flex items-center gap-1 text-mealy-text border border-mealy-border-green hover:bg-mealy-button-hover"
                >
                  <IconRefresh size={14} stroke={iconStroke} /> {t("dining.gift_cards.reload")}
                </button>

                {Number(card.balance_minor) > 0 ? (
                  <button
                    onClick={() => breakCard(card)}
                    className="px-2 h-8 rounded-full text-xs flex items-center justify-center text-mealy-red border border-mealy-border-green hover:bg-mealy-button-hover"
                  >
                    {t("dining.gift_cards.breakage")}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </StateBlock>

      <Modal
        open={Boolean(modal)}
        title={
          modal?.mode === "issue"
            ? t("dining.gift_cards.issue")
            : modal?.mode === "reload"
              ? t("dining.gift_cards.reload")
              : t("dining.gift_cards.activate")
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
        {modal?.mode === "issue" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="card-name">
                {t("dining.gift_cards.customer_name")}
              </label>
              <input
                id="card-name"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.customer_name}
                onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="card-phone">
                {t("dining.gift_cards.customer_phone")}
              </label>
              <input
                id="card-phone"
                type="text"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.customer_phone}
                onChange={(e) => setForm({ ...form, customer_phone: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="card-amount">
                {t("dining.gift_cards.value")}
              </label>
              <input
                id="card-amount"
                type="number"
                step="0.01"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="card-expiry">
                {t("dining.gift_cards.expires_at")}
              </label>
              <input
                id="card-expiry"
                type="date"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.expires_at}
                onChange={(e) => setForm({ ...form, expires_at: e.target.value })}
              />
            </div>
            <div>
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="card-pin">
                {t("dining.gift_cards.pin")}
              </label>
              <input
                id="card-pin"
                type="password"
                className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                value={form.pin}
                onChange={(e) => setForm({ ...form, pin: e.target.value })}
              />
            </div>
          </div>
        ) : modal?.mode === "reload" ? (
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="reload-amount">
              {t("dining.gift_cards.value")}
            </label>
            <input
              id="reload-amount"
              type="number"
              step="0.01"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
        ) : (
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="activate-pin">
              {t("dining.gift_cards.pin")}
            </label>
            <input
              id="activate-pin"
              type="password"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={form.pin}
              onChange={(e) => setForm({ ...form, pin: e.target.value })}
            />
          </div>
        )}
      </Modal>
    </Page>
  );
}
