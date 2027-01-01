/**
 * Loyalty programme — the programme settings and the tiers.
 */

import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import React, { useEffect, useState } from "react";
import Page from "../../../components/Page";
import { IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useDiningTranslation } from "../../../i18n/features/dining";
import {
  createLoyaltyTier,
  deleteLoyaltyTier,
  saveLoyaltyProgram,
  updateLoyaltyTier,
  useLoyaltyProgram,
  useLoyaltyTiers,
} from "./api";
import { Modal, StateBlock } from "./ui";

const EMPTY_PROGRAM = {
  name: "Loyalty",
  mode: "points",
  currency: "INR",
  earn_rate: 1,
  redeem_rate: 1,
  min_redemption_points: 100,
  points_expiry_days: "",
  birthday_bonus_points: 0,
  referral_bonus_points: 0,
  referral_invitee_bonus_points: 0,
  is_wallet_enabled: false,
  is_active: true,
};

const EMPTY_TIER = {
  name: "",
  min_lifetime_points: 0,
  earn_multiplier: 1,
  redeem_rate: 1,
  sort_order: 100,
};

export default function LoyaltyPage() {
  const { t } = useDiningTranslation();
  const { data: program, error, isLoading, mutate } = useLoyaltyProgram();
  const { data: tiers, mutate: mutateTiers } = useLoyaltyTiers();

  const [form, setForm] = useState(EMPTY_PROGRAM);
  const [tierModal, setTierModal] = useState(null);
  const [tierForm, setTierForm] = useState(EMPTY_TIER);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!program) return;
    setForm({
      ...EMPTY_PROGRAM,
      ...program,
      points_expiry_days: program.points_expiry_days ?? "",
    });
  }, [program]);

  const saveProgram = async () => {
    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      await saveLoyaltyProgram({
        ...form,
        earn_rate: Number(form.earn_rate || 0),
        redeem_rate: Number(form.redeem_rate || 0),
        min_redemption_points: Number(form.min_redemption_points || 0),
        points_expiry_days:
          form.points_expiry_days === "" ? null : Number(form.points_expiry_days),
        birthday_bonus_points: Number(form.birthday_bonus_points || 0),
        referral_bonus_points: Number(form.referral_bonus_points || 0),
        referral_invitee_bonus_points: Number(form.referral_invitee_bonus_points || 0),
      });
      toast.dismiss();
      toast.success(t("dining.loyalty.saved"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const saveTier = async () => {
    if (!tierForm.name.trim()) {
      toast.error(t("dining.common.required"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("dining.common.loading"));
      const payload = {
        ...tierForm,
        min_lifetime_points: Number(tierForm.min_lifetime_points || 0),
        earn_multiplier: Number(tierForm.earn_multiplier || 1),
        redeem_rate: Number(tierForm.redeem_rate || 1),
        sort_order: Number(tierForm.sort_order || 100),
      };

      if (tierModal.mode === "create") {
        await createLoyaltyTier(payload);
        toast.dismiss();
        toast.success(t("dining.loyalty.tier_created"));
      } else {
        await updateLoyaltyTier(tierModal.tier.id, payload);
        toast.dismiss();
        toast.success(t("dining.loyalty.tier_updated"));
      }
      await mutateTiers();
      setTierModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const removeTier = async (tier) => {
    if (!window.confirm(t("dining.common.confirm"))) return;
    try {
      await deleteLoyaltyTier(tier.id);
      toast.success(t("dining.loyalty.tier_deleted"));
      await mutateTiers();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("dining.common.error"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.loyalty} />
      <div>
        <h3 className="text-3xl font-light text-mealy-text">{t("dining.loyalty.title")}</h3>
        <p className="text-sm text-mealy-gray mt-1">{t("dining.loyalty.subtitle")}</p>
      </div>

      <StateBlock
        isLoading={isLoading}
        error={error}
        isEmpty={false}
        onRetry={mutate}
        loadingText={t("dining.common.loading")}
        errorText={t("dining.loyalty.load_error")}
      >
        <div className="mt-8 grid grid-cols-1 xl:grid-cols-2 gap-6">
          <div className="px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg">
            <h4 className="text-lg">{t("dining.loyalty.title")}</h4>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-name">
                  {t("dining.common.name")}
                </label>
                <input
                  id="program-name"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-mode">
                  {t("dining.loyalty.mode")}
                </label>
                <select
                  id="program-mode"
                  className="select select-bordered w-full bg-transparent"
                  value={form.mode}
                  onChange={(e) => setForm({ ...form, mode: e.target.value })}
                >
                  <option value="points">{t("dining.loyalty.mode_points")}</option>
                  <option value="stamps">{t("dining.loyalty.mode_stamps")}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-earn">
                  {t("dining.loyalty.earn_rate")}
                </label>
                <input
                  id="program-earn"
                  type="number"
                  step="0.0001"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.earn_rate}
                  onChange={(e) => setForm({ ...form, earn_rate: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-redeem">
                  {t("dining.loyalty.redeem_rate")}
                </label>
                <input
                  id="program-redeem"
                  type="number"
                  step="0.0001"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.redeem_rate}
                  onChange={(e) => setForm({ ...form, redeem_rate: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-min">
                  {t("dining.loyalty.min_redemption")}
                </label>
                <input
                  id="program-min"
                  type="number"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.min_redemption_points}
                  onChange={(e) => setForm({ ...form, min_redemption_points: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-expiry">
                  {t("dining.loyalty.expiry_days")}
                </label>
                <input
                  id="program-expiry"
                  type="number"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.points_expiry_days}
                  onChange={(e) => setForm({ ...form, points_expiry_days: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-birthday">
                  {t("dining.loyalty.birthday_bonus")}
                </label>
                <input
                  id="program-birthday"
                  type="number"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.birthday_bonus_points}
                  onChange={(e) => setForm({ ...form, birthday_bonus_points: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-referral">
                  {t("dining.loyalty.referral_bonus")}
                </label>
                <input
                  id="program-referral"
                  type="number"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.referral_bonus_points}
                  onChange={(e) => setForm({ ...form, referral_bonus_points: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="program-invitee">
                  {t("dining.loyalty.referral_invitee_bonus")}
                </label>
                <input
                  id="program-invitee"
                  type="number"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
                  value={form.referral_invitee_bonus_points}
                  onChange={(e) =>
                    setForm({ ...form, referral_invitee_bonus_points: e.target.value })
                  }
                />
              </div>
            </div>

            <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_wallet_enabled)}
                onChange={(e) => setForm({ ...form, is_wallet_enabled: e.target.checked })}
              />
              {t("dining.loyalty.wallet")}
            </label>

            <button
              onClick={saveProgram}
              disabled={busy}
              className="mt-5 text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-4 py-2 text-white bg-mealy-green border-mealy-border-green hover:bg-mealy-green-button-hover disabled:opacity-40"
            >
              {t("dining.common.save")}
            </button>
          </div>

          <div className="px-4 py-4 border rounded-2xl text-mealy-text border-mealy-border-green bg-mealy-card-bg">
            <div className="flex items-center justify-between">
              <h4 className="text-lg">{t("dining.loyalty.tiers")}</h4>
              <button
                onClick={() => {
                  setTierForm(EMPTY_TIER);
                  setTierModal({ mode: "create" });
                }}
                className="text-sm rounded-lg border px-3 py-1 flex items-center gap-1 text-mealy-text border-mealy-border-green hover:bg-mealy-button-hover"
              >
                <IconPlus size={16} stroke={iconStroke} /> {t("dining.common.add")}
              </button>
            </div>

            {tiers.length === 0 ? (
              <p className="mt-6 text-sm text-mealy-gray">{t("dining.loyalty.tiers_empty")}</p>
            ) : (
              <div className="mt-4 space-y-2">
                {tiers.map((tier) => (
                  <div
                    key={tier.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 border rounded-xl border-mealy-border-green"
                  >
                    <div>
                      <p className="text-sm font-medium">{tier.name}</p>
                      <p className="text-xs text-mealy-gray">
                        ≥ {tier.min_lifetime_points} · ×{tier.earn_multiplier} ·{" "}
                        {tier.redeem_rate}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <button
                        title={t("dining.common.edit")}
                        onClick={() => {
                          setTierForm({
                            name: tier.name,
                            min_lifetime_points: tier.min_lifetime_points,
                            earn_multiplier: tier.earn_multiplier,
                            redeem_rate: tier.redeem_rate,
                            sort_order: tier.sort_order,
                          });
                          setTierModal({ mode: "edit", tier });
                        }}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-text hover:bg-mealy-button-hover"
                      >
                        <IconPencil stroke={iconStroke} />
                      </button>
                      <button
                        title={t("dining.common.delete")}
                        onClick={() => removeTier(tier)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-mealy-red hover:bg-mealy-button-hover"
                      >
                        <IconTrash stroke={iconStroke} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </StateBlock>

      <Modal
        open={Boolean(tierModal)}
        title={
          tierModal?.mode === "create" ? t("dining.common.add") : t("dining.common.edit")
        }
        onClose={() => setTierModal(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setTierModal(null)}
              className="rounded-xl transition active:scale-95 border px-4 py-3 text-mealy-text border-mealy-border-green bg-mealy-card-bg hover:bg-mealy-button-hover"
            >
              {t("dining.common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={saveTier}
              className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-mealy-border-green bg-mealy-green hover:bg-mealy-green-button-hover"
            >
              {t("dining.common.save")}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="tier-name">
              {t("dining.loyalty.tier_name")}
            </label>
            <input
              id="tier-name"
              type="text"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={tierForm.name}
              onChange={(e) => setTierForm({ ...tierForm, name: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="tier-min">
              {t("dining.loyalty.min_lifetime_points")}
            </label>
            <input
              id="tier-min"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={tierForm.min_lifetime_points}
              onChange={(e) =>
                setTierForm({ ...tierForm, min_lifetime_points: e.target.value })
              }
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="tier-multiplier">
              {t("dining.loyalty.earn_multiplier")}
            </label>
            <input
              id="tier-multiplier"
              type="number"
              step="0.01"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={tierForm.earn_multiplier}
              onChange={(e) => setTierForm({ ...tierForm, earn_multiplier: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="tier-redeem">
              {t("dining.loyalty.redeem_rate")}
            </label>
            <input
              id="tier-redeem"
              type="number"
              step="0.0001"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={tierForm.redeem_rate}
              onChange={(e) => setTierForm({ ...tierForm, redeem_rate: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-gray-500 text-sm" htmlFor="tier-order">
              {t("dining.loyalty.sort_order")}
            </label>
            <input
              id="tier-order"
              type="number"
              className="text-sm w-full rounded-lg px-4 py-2 border border-mealy-border-green bg-transparent"
              value={tierForm.sort_order}
              onChange={(e) => setTierForm({ ...tierForm, sort_order: e.target.value })}
            />
          </div>
        </div>
      </Modal>
    </Page>
  );
}
