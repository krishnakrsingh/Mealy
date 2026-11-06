import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { couponsApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusBadge,
  inputClass,
} from "./ui";

const EMPTY_COUPON = {
  code: "",
  description: "",
  type: "percentage",
  value: 10,
  min_order_amount: "",
  max_discount_amount: "",
  usage_limit: "",
  per_user_limit: "",
  is_stackable: false,
  first_order_only: false,
  is_active: true,
};

export default function CouponsPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR("/coupons", fetcher);
  const { data: redemptions, mutate: mutateRedemptions } = useSWR(
    "/coupons/redemptions",
    fetcher
  );
  const { data: selected, mutate: mutateSelected } = useSWR(
    "/coupons/redemptions?coupon_id=0",
    fetcher
  );

  const [form, setForm] = useState(EMPTY_COUPON);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [checkCode, setCheckCode] = useState("");
  const [checkResult, setCheckResult] = useState(null);

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.code?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        value: Number(form.value) || 0,
        min_order_amount: form.min_order_amount === "" ? null : Number(form.min_order_amount),
        max_discount_amount:
          form.max_discount_amount === "" ? null : Number(form.max_discount_amount),
        usage_limit: form.usage_limit === "" ? null : Number(form.usage_limit),
        per_user_limit: form.per_user_limit === "" ? null : Number(form.per_user_limit),
      };
      if (editingId) {
        await couponsApi.update(editingId, payload);
        toast.success(t("coupons.updated"));
      } else {
        await couponsApi.create(payload);
        toast.success(t("coupons.created"));
      }
      setForm(EMPTY_COUPON);
      setEditingId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await couponsApi.remove(id);
      toast.success(t("coupons.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onValidate = async (event) => {
    event.preventDefault();
    if (!checkCode?.trim()) return;
    try {
      const res = await couponsApi.validate({ code: checkCode, order_total_minor: 0 });
      setCheckResult(res.data?.data || null);
      if (res.data?.data?.valid) toast.success(t("coupons.valid"));
      else toast.error(t("coupons.invalid"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onShowRedemptions = async (id) => {
    try {
      const res = await couponsApi.redemptions({ coupon_id: id });
      mutateSelected({ data: res.data?.data || [] }, false);
      mutateRedemptions();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("coupons.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const coupons = data?.data || [];
  const redemptionRows = selected?.data?.length ? selected.data : redemptions?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("coupons.title")}</h3>
        <p className="text-sm text-gray-500">{t("coupons.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-4">
          <Field label={t("common.code")}>
            <input
              className={inputClass}
              value={form.code}
              onChange={set("code")}
              placeholder={t("coupons.code_placeholder")}
            />
          </Field>
          <Field label={t("common.description")}>
            <input
              className={inputClass}
              value={form.description}
              onChange={set("description")}
              placeholder={t("coupons.description_placeholder")}
            />
          </Field>
          <Field label={t("common.type")}>
            <select className={inputClass} value={form.type} onChange={set("type")}>
              <option value="percentage">{t("common.percentage")}</option>
              <option value="fixed">{t("common.fixed")}</option>
            </select>
          </Field>
          <Field label={t("common.value")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={form.value}
              onChange={set("value")}
            />
          </Field>
          <Field label={t("coupons.min_order_placeholder")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={form.min_order_amount}
              onChange={set("min_order_amount")}
            />
          </Field>
          <Field label={t("coupons.max_discount_placeholder")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={form.max_discount_amount}
              onChange={set("max_discount_amount")}
            />
          </Field>
          <Field label={t("coupons.usage_limit")}>
            <input
              type="number"
              min="0"
              className={inputClass}
              value={form.usage_limit}
              onChange={set("usage_limit")}
            />
          </Field>
          <Field label={t("coupons.per_user_limit")}>
            <input
              type="number"
              min="0"
              className={inputClass}
              value={form.per_user_limit}
              onChange={set("per_user_limit")}
            />
          </Field>

          <div className="flex flex-wrap items-center gap-4 md:col-span-4">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_active)}
                onChange={set("is_active")}
              />
              {t("common.active")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_stackable)}
                onChange={set("is_stackable")}
              />
              {t("coupons.is_stackable")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.first_order_only)}
                onChange={set("first_order_only")}
              />
              {t("coupons.first_order_only")}
            </label>
          </div>

          <div className="flex gap-2 md:col-span-4">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_COUPON);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card title={t("coupons.validate")}>
        <form onSubmit={onValidate} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <Field label={t("coupons.validate_placeholder")}>
              <input
                className={inputClass}
                value={checkCode}
                onChange={(e) => setCheckCode(e.target.value)}
                placeholder={t("coupons.validate_placeholder")}
              />
            </Field>
          </div>
          <PrimaryButton type="submit">{t("coupons.validate")}</PrimaryButton>
        </form>
        {checkResult ? (
          <div
            className={`mt-4 rounded-lg border p-3 text-sm ${
              checkResult.valid
                ? "border-green-500 text-green-600"
                : "border-red-500 text-red-500"
            }`}
          >
            {checkResult.valid
              ? `${t("coupons.valid")} — ${checkResult.discount_minor ?? 0} minor units`
              : `${t("coupons.invalid")} — ${checkResult.message || checkResult.code || ""}`}
          </div>
        ) : null}
      </Card>

      <Card>
        {coupons.length === 0 ? (
          <EmptyState label={t("coupons.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("common.code")}</th>
                  <th>{t("common.type")}</th>
                  <th>{t("common.value")}</th>
                  <th>{t("coupons.usage_limit")}</th>
                  <th>{t("coupons.used_count")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((coupon) => (
                  <tr key={coupon.id}>
                    <td className="font-mono font-medium">{coupon.code}</td>
                    <td>{t(`common.${coupon.type}`)}</td>
                    <td>
                      {coupon.type === "percentage"
                        ? `${coupon.value}%`
                        : Number(coupon.value).toFixed(2)}
                    </td>
                    <td>{coupon.usage_limit ?? "-"}</td>
                    <td>{coupon.used_count ?? 0}</td>
                    <td>
                      <StatusBadge active={Boolean(coupon.is_active)} />
                    </td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(coupon.id);
                          setForm({
                            ...EMPTY_COUPON,
                            ...coupon,
                            min_order_amount: coupon.min_order_amount ?? "",
                            max_discount_amount: coupon.max_discount_amount ?? "",
                            usage_limit: coupon.usage_limit ?? "",
                            per_user_limit: coupon.per_user_limit ?? "",
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <GhostButton type="button" onClick={() => onShowRedemptions(coupon.id)}>
                        {t("coupons.redemptions")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(coupon.id)}>
                        <IconTrash size={16} />
                      </DangerButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("coupons.redemptions")}>
        {redemptionRows.length === 0 ? (
          <EmptyState label={t("coupons.redemptions_empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("common.code")}</th>
                  <th>{t("coupons.order")}</th>
                  <th>{t("coupons.customer")}</th>
                  <th>{t("common.amount")}</th>
                  <th>{t("common.date")}</th>
                </tr>
              </thead>
              <tbody>
                {redemptionRows.map((row) => (
                  <tr key={row.id}>
                    <td className="font-mono">{row.coupon_code}</td>
                    <td>{row.order_id ?? "-"}</td>
                    <td>{row.customer_phone ?? "-"}</td>
                    <td>{Number(row.discount_amount || 0).toFixed(2)}</td>
                    <td>{row.created_at ? new Date(row.created_at).toLocaleString() : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </Page>
  );
}
