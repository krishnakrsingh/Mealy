import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/billing";
import { numberPolicyApi, errorMessage, fetcher } from "./api";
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

const ENTITIES = ["order", "invoice", "token", "kot", "purchase_order", "grn"];
const RESETS = ["never", "daily", "monthly", "yearly"];

const EMPTY_POLICY = {
  entity: "invoice",
  outlet_id: "",
  pattern: "{prefix}/{outlet}/{seq}/{yyyy}/{mm}/{dd}",
  padding: 4,
  reset: "daily",
  is_active: true,
};

export default function NumberPoliciesPage() {
  const { t } = useTranslation("billing");

  const { data, error, isLoading, mutate } = useSWR("/number-policies", fetcher);

  const [form, setForm] = useState(EMPTY_POLICY);
  const [editingId, setEditingId] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.pattern?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        ...form,
        outlet_id: form.outlet_id === "" ? null : Number(form.outlet_id),
        padding: Number(form.padding) || 4,
      };
      if (editingId) {
        await numberPolicyApi.update(editingId, payload);
      } else {
        await numberPolicyApi.save(payload);
      }
      toast.success(t("number_policies.saved"));
      setForm(EMPTY_POLICY);
      setEditingId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id) => {
    try {
      await numberPolicyApi.remove(id);
      toast.success(t("number_policies.deleted"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onPreview = async (entity, outletId) => {
    try {
      const res = await numberPolicyApi.preview({
        entity,
        outlet_id: outletId || undefined,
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
        <ErrorState
          label={t("number_policies.load_error")}
          onRetry={() => mutate()}
        />
      </Page>
    );
  }

  const policies = data?.data || [];

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("number_policies.title")}</h3>
        <p className="text-sm text-gray-500">{t("number_policies.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-3">
          <Field label={t("number_policies.entity")}>
            <select className={inputClass} value={form.entity} onChange={set("entity")}>
              {ENTITIES.map((entity) => (
                <option key={entity} value={entity}>
                  {entity}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("number_policies.outlet")}>
            <input
              type="number"
              min="0"
              className={inputClass}
              value={form.outlet_id}
              onChange={set("outlet_id")}
            />
          </Field>
          <Field label={t("number_policies.padding")}>
            <input
              type="number"
              min="1"
              max="12"
              className={inputClass}
              value={form.padding}
              onChange={set("padding")}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label={t("number_policies.pattern")} hint={t("number_policies.tokens_hint")}>
              <input
                className={inputClass}
                value={form.pattern}
                onChange={set("pattern")}
                placeholder={t("number_policies.pattern_placeholder")}
              />
            </Field>
          </div>
          <Field label={t("number_policies.reset")}>
            <select className={inputClass} value={form.reset} onChange={set("reset")}>
              {RESETS.map((reset) => (
                <option key={reset} value={reset}>
                  {t(`number_policies.reset_${reset}`)}
                </option>
              ))}
            </select>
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
          </div>

          <div className="flex gap-2 md:col-span-3">
            <PrimaryButton type="submit" disabled={busy}>
              {t("common.save")}
            </PrimaryButton>
            {editingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setForm(EMPTY_POLICY);
                  setEditingId(null);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card>
        {policies.length === 0 ? (
          <EmptyState label={t("number_policies.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("number_policies.entity")}</th>
                  <th>{t("number_policies.outlet")}</th>
                  <th>{t("number_policies.pattern")}</th>
                  <th>{t("number_policies.padding")}</th>
                  <th>{t("number_policies.reset")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {policies.map((policy) => (
                  <tr key={policy.id}>
                    <td>{policy.entity}</td>
                    <td>{policy.outlet_id ?? 0}</td>
                    <td className="font-mono text-xs">{policy.pattern}</td>
                    <td>{policy.padding}</td>
                    <td>{t(`number_policies.reset_${policy.reset}`)}</td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() =>
                          onPreview(policy.entity, policy.outlet_id)
                        }
                      >
                        {t("number_policies.preview")}
                      </GhostButton>
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(policy.id);
                          setForm({
                            ...EMPTY_POLICY,
                            ...policy,
                            outlet_id: policy.outlet_id ?? "",
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(policy.id)}>
                        <IconTrash size={16} />
                      </DangerButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {preview ? (
          <div className="mt-4 rounded-xl border border-restro-border-green p-3">
            <p className="text-sm text-gray-500">{t("number_policies.next_number")}</p>
            <p className="font-mono text-lg">{preview.number}</p>
          </div>
        ) : null}
      </Card>
    </Page>
  );
}
