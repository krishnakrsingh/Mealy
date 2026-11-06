import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { methodDiscountsApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  Money,
  PrimaryButton,
  inputClass,
} from "./ui";

const EMPTY_DISCOUNT = {
  name: "",
  description: "",
  payment_method_id: "",
  type: "percentage",
  value: 5,
  max_discount_amount: "",
  min_order_amount: "",
  tax_treatment: "tax_after_discount",
  stacking_mode: "allow",
  priority: 100,
  is_active: true,
};

export default function PaymentMethodDiscountsPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR(
    "/gateways/payment-method-discounts",
    fetcher
  );
  const { data: methodsData } = useSWR("/payments/methods", fetcher);

  const [form, setForm] = useState(EMPTY_DISCOUNT);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(null);

  const discounts = data?.data || [];
  const methods = methodsData?.data || [];

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.name?.trim() || !form.payment_method_id) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        payment_method_id: Number(form.payment_method_id),
        value: Number(form.value) || 0,
        max_discount_amount:
          form.max_discount_amount === "" ? null : Number(form.max_discount_amount),
        min_order_amount:
          form.min_order_amount === "" ? null : Number(form.min_order_amount),
      };
      if (editingId) {
        await methodDiscountsApi.update(editingId, payload);
      } else {
        await methodDiscountsApi.create(payload);
      }
      toast.success(t("method_discounts.saved"));
      setForm(EMPTY_DISCOUNT);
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
      await methodDiscountsApi.remove(id);
      toast.success(t("method_discounts.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onPreview = async () => {
    try {
      const res = await methodDiscountsApi.preview({
        payment_method_id: form.payment_method_id ? Number(form.payment_method_id) : null,
        total_minor: 10000,
      });
      setPreview(res.data?.data || null);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("method_discounts.title")}</h3>
        <p className="text-sm text-gray-500">{t("method_discounts.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-4">
          <Field label={t("common.name")}>
            <input className={inputClass} value={form.name} onChange={set("name")} />
          </Field>
          <Field label={t("method_discounts.method")}>
            <select
              className={inputClass}
              value={form.payment_method_id}
              onChange={set("payment_method_id")}
            >
              <option value="">—</option>
              {methods.map((method) => (
                <option key={method.id} value={method.id}>
                  {method.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("common.type")}>
            <select className={inputClass} value={form.type} onChange={set("type")}>
              <option value="percentage">{t("common.value")} %</option>
              <option value="fixed">{t("common.amount")}</option>
            </select>
          </Field>
          <Field label={t("common.value")}>
            <input
              className={inputClass}
              type="number"
              min="0"
              step="0.01"
              value={form.value}
              onChange={set("value")}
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
          </div>

          <div className="flex gap-2 md:col-span-4">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            <GhostButton type="button" onClick={onPreview}>
              {t("method_discounts.preview")}
            </GhostButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_DISCOUNT);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>

        {preview ? (
          <div className="mt-4 rounded-lg border border-restro-border-green p-3 text-sm">
            <p className="text-gray-500">{t("method_discounts.preview_hint")}</p>
            <p>
              {t("common.discount")}: <Money minor={preview.totals?.discount_minor || 0} />
            </p>
            <p>
              {t("common.total")}: <Money minor={preview.totals?.total_minor || 0} />
            </p>
          </div>
        ) : null}
      </Card>

      <Card title={t("method_discounts.title")}>
        {discounts.length === 0 ? (
          <EmptyState label={t("method_discounts.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("method_discounts.method")}</th>
                  <th>{t("common.type")}</th>
                  <th>{t("common.value")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {discounts.map((discount) => (
                  <tr key={discount.id}>
                    <td className="font-medium">{discount.name}</td>
                    <td>{discount.payment_method_title || discount.payment_method_id}</td>
                    <td>{discount.type}</td>
                    <td>
                      {discount.type === "percentage"
                        ? `${discount.value}%`
                        : Number(discount.value).toFixed(2)}
                    </td>
                    <td>{discount.is_active ? t("common.active") : t("common.inactive")}</td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(discount.id);
                          setForm({
                            ...EMPTY_DISCOUNT,
                            ...discount,
                            payment_method_id: String(discount.payment_method_id),
                            max_discount_amount: discount.max_discount_amount ?? "",
                            min_order_amount: discount.min_order_amount ?? "",
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(discount.id)}>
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
    </Page>
  );
}
