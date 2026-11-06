import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/payments";
import { posProfilesApi, errorMessage, fetcher } from "./api";
import {
  Card,
  DangerButton,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const PRINT_FORMATS = ["standard", "compact", "detailed", "kiosk"];

const EMPTY_PROFILE = {
  name: "",
  outlet_id: "",
  allowed_payment_method_ids: [],
  allow_refunds: true,
  print_format: "standard",
  allow_negative_stock: false,
  is_default: false,
  is_active: true,
};

export default function PosProfilesPage() {
  const { t } = useTranslation("payments");

  const { data, error, isLoading, mutate } = useSWR("/pos-profiles", fetcher);
  const { data: effective } = useSWR("/pos-profiles/effective", fetcher);

  const [form, setForm] = useState(EMPTY_PROFILE);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  const profiles = data?.data || [];

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const toggleMethod = (id) => {
    setForm((current) => {
      const list = current.allowed_payment_method_ids || [];
      const next = list.includes(id) ? list.filter((m) => m !== id) : [...list, id];
      return { ...current, allowed_payment_method_ids: next };
    });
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
        outlet_id: form.outlet_id ? Number(form.outlet_id) : null,
      };
      if (editingId) {
        await posProfilesApi.update(editingId, payload);
      } else {
        await posProfilesApi.create(payload);
      }
      toast.success(t("pos_profiles.saved"));
      setForm(EMPTY_PROFILE);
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
      await posProfilesApi.remove(id);
      toast.success(t("pos_profiles.deleted"));
      mutate();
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

  const allowedMethods = effective?.data?.allowed_payment_methods || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("pos_profiles.title")}</h3>
        <p className="text-sm text-gray-500">{t("pos_profiles.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-4">
          <Field label={t("common.name")}>
            <input className={inputClass} value={form.name} onChange={set("name")} />
          </Field>
          <Field label={t("common.outlet")}>
            <input className={inputClass} value={form.outlet_id} onChange={set("outlet_id")} />
          </Field>
          <Field label={t("common.print_format")}>
            <select className={inputClass} value={form.print_format} onChange={set("print_format")}>
              {PRINT_FORMATS.map((format) => (
                <option key={format} value={format}>
                  {format}
                </option>
              ))}
            </select>
          </Field>

          <div className="flex flex-wrap items-center gap-4 md:col-span-4">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.allow_refunds)}
                onChange={set("allow_refunds")}
              />
              {t("pos_profiles.allow_refunds")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.allow_negative_stock)}
                onChange={set("allow_negative_stock")}
              />
              {t("pos_profiles.negative_stock")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_default)}
                onChange={set("is_default")}
              />
              {t("pos_profiles.is_default")}
            </label>
          </div>

          <div className="md:col-span-4">
            <span className="mb-1 block text-sm text-gray-500">
              {t("pos_profiles.allowed_methods")}
            </span>
            <div className="flex flex-wrap gap-3">
              {allowedMethods.map((method) => (
                <label key={method.id} className="flex items-center gap-2 text-sm text-restro-text">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={(form.allowed_payment_method_ids || []).includes(method.id)}
                    onChange={() => toggleMethod(method.id)}
                  />
                  {method.title}
                </label>
              ))}
            </div>
          </div>

          <div className="flex gap-2 md:col-span-4">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_PROFILE);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card title={t("pos_profiles.title")}>
        {profiles.length === 0 ? (
          <EmptyState label={t("pos_profiles.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("common.outlet")}</th>
                  <th>{t("common.print_format")}</th>
                  <th>{t("pos_profiles.allow_refunds")}</th>
                  <th>{t("pos_profiles.negative_stock")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => {
                  let allowed = [];
                  try {
                    allowed = JSON.parse(profile.allowed_payment_method_ids || "[]");
                  } catch (e) {
                    allowed = [];
                  }
                  return (
                    <tr key={profile.id}>
                      <td className="font-medium">
                        {profile.name}
                        {profile.is_default ? (
                          <span className="badge badge-sm badge-info ml-2">
                            {t("pos_profiles.is_default")}
                          </span>
                        ) : null}
                      </td>
                      <td>{profile.outlet_id ?? "-"}</td>
                      <td>{profile.print_format}</td>
                      <td>{profile.allow_refunds ? t("common.yes") : t("common.no")}</td>
                      <td>{profile.allow_negative_stock ? t("common.yes") : t("common.no")}</td>
                      <td className="flex gap-2">
                        <GhostButton
                          type="button"
                          onClick={() => {
                            setEditingId(profile.id);
                            let allowedIds = [];
                            try {
                              allowedIds = JSON.parse(profile.allowed_payment_method_ids || "[]");
                            } catch (e) {
                              allowedIds = [];
                            }
                            setForm({
                              ...EMPTY_PROFILE,
                              ...profile,
                              outlet_id: profile.outlet_id ?? "",
                              allowed_payment_method_ids: allowedIds,
                            });
                          }}
                        >
                          {t("common.edit")}
                        </GhostButton>
                        <DangerButton type="button" onClick={() => onDelete(profile.id)}>
                          <IconTrash size={16} />
                        </DangerButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("pos_profiles.effective")}>
        {allowedMethods.length === 0 ? (
          <EmptyState label={t("pos_profiles.effective_empty")} />
        ) : (
          <ul className="list-disc pl-5 text-sm text-restro-text">
            {allowedMethods.map((method) => (
              <li key={method.id}>
                {method.title} — {method.method_type}
                {method.is_refundable ? ` · ${t("common.refunds")}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}
