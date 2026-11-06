import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { discountsApi, errorMessage, fetcher } from "./api";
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

const EMPTY_DISCOUNT = {
  name: "",
  description: "",
  type: "percentage",
  value: 10,
  scope: "order",
  application: "manual",
  stacking_mode: "allow",
  priority: 100,
  tax_treatment: "tax_after_discount",
  is_active: true,
  requires_approval: false,
};

const DISCOUNT_TYPES = ["percentage", "fixed", "buy_x_get_y"];
const SCOPES = ["order", "item", "category", "table", "order_type", "payment_type"];
const STACKING_MODES = ["allow", "prevent", "highest_wins", "priority"];
const TAX_TREATMENTS = ["tax_before_discount", "tax_after_discount", "inclusive", "exclusive"];

export default function DiscountsPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR("/discounts", fetcher);
  const { data: reasons, mutate: mutateReasons } = useSWR("/discounts/reasons", fetcher);

  const [form, setForm] = useState(EMPTY_DISCOUNT);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reasonForm, setReasonForm] = useState({
    reason: "",
    requires_manager: false,
    max_percent: "",
    max_amount: "",
  });

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const resetForm = () => {
    setForm(EMPTY_DISCOUNT);
    setEditingId(null);
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.name?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        value: Number(form.value) || 0,
        priority: Number(form.priority) || 100,
        max_discount_amount: form.max_discount_amount || null,
        min_order_amount: form.min_order_amount || null,
        buy_x_quantity: form.buy_x_quantity ? Number(form.buy_x_quantity) : null,
        get_y_quantity: form.get_y_quantity ? Number(form.get_y_quantity) : null,
      };
      if (editingId) {
        await discountsApi.update(editingId, payload);
        toast.success(t("discounts.updated"));
      } else {
        await discountsApi.create(payload);
        toast.success(t("discounts.created"));
      }
      resetForm();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await discountsApi.remove(id);
      toast.success(t("discounts.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onSaveReason = async (event) => {
    event.preventDefault();
    if (!reasonForm.reason?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    try {
      await discountsApi.saveReason({
        ...reasonForm,
        max_percent: reasonForm.max_percent === "" ? null : Number(reasonForm.max_percent),
        max_amount: reasonForm.max_amount === "" ? null : Number(reasonForm.max_amount),
      });
      toast.success(t("common.success"));
      setReasonForm({
        reason: "",
        requires_manager: false,
        max_percent: "",
        max_amount: "",
      });
      mutateReasons();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("discounts.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  const discounts = data?.data || [];

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">{t("discounts.title")}</h3>
          <p className="text-sm text-gray-500">{t("discounts.subtitle")}</p>
        </div>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-3">
          <Field label={t("common.name")}>
            <input
              className={inputClass}
              value={form.name}
              onChange={set("name")}
              placeholder={t("discounts.name_placeholder")}
            />
          </Field>
          <Field label={t("common.description")}>
            <input
              className={inputClass}
              value={form.description}
              onChange={set("description")}
              placeholder={t("discounts.description_placeholder")}
            />
          </Field>
          <Field label={t("common.type")}>
            <select className={inputClass} value={form.type} onChange={set("type")}>
              {DISCOUNT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`common.${type}`)}
                </option>
              ))}
            </select>
          </Field>

          {form.type === "percentage" ? (
            <Field label={t("common.value")}>
              <input
                type="number"
                min="0"
                max="100"
                className={inputClass}
                value={form.value}
                onChange={set("value")}
              />
            </Field>
          ) : null}

          {form.type === "fixed" ? (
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
          ) : null}

          {form.type === "buy_x_get_y" ? (
            <>
              <Field label={t("discounts.buy_x")}>
                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  value={form.buy_x_quantity || ""}
                  onChange={set("buy_x_quantity")}
                />
              </Field>
              <Field label={t("discounts.get_y")}>
                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  value={form.get_y_quantity || ""}
                  onChange={set("get_y_quantity")}
                />
              </Field>
              <Field label={t("discounts.free_percent")}>
                <input
                  type="number"
                  min="0"
                  max="100"
                  className={inputClass}
                  value={form.buy_x_get_y_discount_percent ?? 100}
                  onChange={set("buy_x_get_y_discount_percent")}
                />
              </Field>
            </>
          ) : null}

          <Field label={t("common.scope")}>
            <select className={inputClass} value={form.scope} onChange={set("scope")}>
              {SCOPES.map((scope) => (
                <option key={scope} value={scope}>
                  {t(`common.${scope}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("common.application")}>
            <select
              className={inputClass}
              value={form.application}
              onChange={set("application")}
            >
              <option value="manual">{t("common.manual")}</option>
              <option value="automatic">{t("common.automatic")}</option>
            </select>
          </Field>
          <Field label={t("common.stacking")}>
            <select
              className={inputClass}
              value={form.stacking_mode}
              onChange={set("stacking_mode")}
            >
              {STACKING_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`common.${mode === "priority" ? "priority_mode" : mode}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("common.tax_treatment")}>
            <select
              className={inputClass}
              value={form.tax_treatment}
              onChange={set("tax_treatment")}
            >
              {TAX_TREATMENTS.map((treatment) => (
                <option key={treatment} value={treatment}>
                  {t(`common.${treatment}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("common.priority")}>
            <input
              type="number"
              className={inputClass}
              value={form.priority}
              onChange={set("priority")}
            />
          </Field>
          <Field label={t("discounts.max_discount_placeholder")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={form.max_discount_amount || ""}
              onChange={set("max_discount_amount")}
            />
          </Field>
          <Field label={t("discounts.min_order_placeholder")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={form.min_order_amount || ""}
              onChange={set("min_order_amount")}
            />
          </Field>

          <div className="flex items-center gap-4 md:col-span-3">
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
                checked={Boolean(form.requires_approval)}
                onChange={set("requires_approval")}
              />
              {t("discounts.requires_approval")}
            </label>
          </div>

          <div className="flex gap-2 md:col-span-3">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton type="button" onClick={resetForm}>
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card>
        {discounts.length === 0 ? (
          <EmptyState label={t("discounts.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("common.type")}</th>
                  <th>{t("common.value")}</th>
                  <th>{t("common.scope")}</th>
                  <th>{t("common.application")}</th>
                  <th>{t("common.stacking")}</th>
                  <th>{t("common.tax_treatment")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {discounts.map((discount) => (
                  <tr key={discount.id}>
                    <td className="font-medium">{discount.name}</td>
                    <td>{t(`common.${discount.type}`)}</td>
                    <td>
                      {discount.type === "percentage"
                        ? `${discount.value}%`
                        : Number(discount.value).toFixed(2)}
                    </td>
                    <td>{t(`common.${discount.scope}`)}</td>
                    <td>{t(`common.${discount.application}`)}</td>
                    <td>{t(`common.${discount.stacking_mode}`)}</td>
                    <td>{t(`common.${discount.tax_treatment}`)}</td>
                    <td>
                      <StatusBadge active={Boolean(discount.is_active)} />
                    </td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(discount.id);
                          setForm({
                            ...EMPTY_DISCOUNT,
                            ...discount,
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

      <Card title={t("discounts.reasons_title")} subtitle={t("discounts.reasons_subtitle")}>
        <form onSubmit={onSaveReason} className="grid gap-4 md:grid-cols-4">
          <Field label={t("common.reason")}>
            <input
              className={inputClass}
              value={reasonForm.reason}
              onChange={(e) =>
                setReasonForm((c) => ({ ...c, reason: e.target.value }))
              }
              placeholder={t("discounts.reason_placeholder")}
            />
          </Field>
          <Field label={t("discounts.max_percent")}>
            <input
              type="number"
              min="0"
              max="100"
              className={inputClass}
              value={reasonForm.max_percent}
              onChange={(e) =>
                setReasonForm((c) => ({ ...c, max_percent: e.target.value }))
              }
            />
          </Field>
          <Field label={t("discounts.max_amount")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={reasonForm.max_amount}
              onChange={(e) =>
                setReasonForm((c) => ({ ...c, max_amount: e.target.value }))
              }
            />
          </Field>
          <div className="flex items-end gap-2">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={reasonForm.requires_manager}
                onChange={(e) =>
                  setReasonForm((c) => ({ ...c, requires_manager: e.target.checked }))
                }
              />
              {t("discounts.requires_manager")}
            </label>
            <PrimaryButton type="submit">
              <IconPlus size={16} />
            </PrimaryButton>
          </div>
        </form>

        <div className="mt-4">
          {(reasons?.data || []).length === 0 ? (
            <EmptyState label={t("discounts.reasons_empty")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>{t("common.reason")}</th>
                    <th>{t("discounts.max_percent")}</th>
                    <th>{t("discounts.max_amount")}</th>
                    <th>{t("discounts.requires_manager")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(reasons?.data || []).map((reason) => (
                    <tr key={reason.id}>
                      <td>{reason.reason}</td>
                      <td>{reason.max_percent ?? "-"}</td>
                      <td>{reason.max_amount ?? "-"}</td>
                      <td>{reason.requires_manager ? t("common.yes") : t("common.no")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </Page>
  );
}
