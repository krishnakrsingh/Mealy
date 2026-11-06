import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { fetcher, errorMessage } from "./api";
import ApiClient from "../../../helpers/ApiClient";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

/** Contract templates (4.19): per-tenant templates + the country preset library. */
export default function ContractTemplatesPage() {
  const { t } = useTranslation("workforce");

  const [name, setName] = useState("");
  const [country, setCountry] = useState("IN");
  const [body, setBody] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [presetCountry, setPresetCountry] = useState("IN");
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);

  const { data, error, isLoading, mutate } = useSWR(`/contracts/templates`, fetcher);
  const { data: presets, mutate: mutatePresets } = useSWR(
    `/contracts/templates/presets?country=${presetCountry}`,
    fetcher
  );

  const rows = Array.isArray(data?.data) ? data.data : [];
  const presetData = presets?.data || null;

  const loadPresetIntoBody = (template) => {
    setEditingId(null);
    setName(template.name ? `${template.name} (copy)` : "");
    setCountry(template.country || presetCountry);
    setBody(template.body || "");
    setIsDefault(false);
  };

  const save = async () => {
    if (!name.trim() || !body.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        await ApiClient.put(`/contracts/templates/${editingId}`, {
          country, name: name.trim(), body, is_default: isDefault,
        });
      } else {
        await ApiClient.post("/contracts/templates", {
          country, name: name.trim(), body, is_default: isDefault,
        });
      }
      toast.success(t("contract_templates.saved"));
      setEditingId(null);
      setName("");
      setBody("");
      setIsDefault(false);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const installPreset = async () => {
    setBusy(true);
    try {
      await ApiClient.post("/contracts/templates/presets/install", { country: presetCountry });
      toast.success(t("contract_templates.installed"));
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    try {
      await ApiClient.delete(`/contracts/templates/${id}`);
      toast.success(t("contract_templates.deleted"));
      if (editingId === id) setEditingId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("contract_templates.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("contract_templates.title")}</h3>
        <p className="text-sm text-gray-500">{t("contract_templates.subtitle")}</p>
      </div>

      <Card title={editingId ? t("common.update") : t("common.create")}>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={t("contract_templates.name")}>
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("contract_templates.country")}>
            <select className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="IN">IN</option>
              <option value="US">US</option>
              <option value="AE">AE</option>
            </select>
          </Field>
          <label className="rounded-xl border border-restro-border-green p-3">
            <span className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="toggle toggle-sm"
                checked={isDefault}
                onChange={(e) => setIsDefault(e.target.checked)}
              />
              {t("contract_templates.is_default")}
            </span>
          </label>
        </div>
        <Field label={t("contract_templates.body")} hint={t("contract_templates.body_hint")}>
          <textarea
            rows={10}
            className={inputClass}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        <div className="mt-3 flex gap-2">
          <PrimaryButton type="button" disabled={busy} onClick={save}>
            {t("common.save")}
          </PrimaryButton>
          {editingId ? (
            <GhostButton
              type="button"
              onClick={() => {
                setEditingId(null);
                setName("");
                setBody("");
                setIsDefault(false);
              }}
            >
              {t("common.cancel")}
            </GhostButton>
          ) : null}
        </div>
      </Card>

      <Card title={t("contract_templates.presets")} subtitle={t("contract_templates.presets_hint")}>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <Field label={t("contract_templates.preset_country")}>
            <select className={inputClass} value={presetCountry} onChange={(e) => setPresetCountry(e.target.value)}>
              <option value="IN">IN</option>
              <option value="US">US</option>
              <option value="AE">AE</option>
            </select>
          </Field>
          <PrimaryButton type="button" disabled={busy} onClick={installPreset}>
            {t("contract_templates.install_preset")}
          </PrimaryButton>
        </div>
        {!presetData || (presetData.templates || []).length === 0 ? (
          <p className="text-sm text-gray-500">{t("contract_templates.empty")}</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {(presetData.templates || []).map((template) => (
              <button
                key={template.name}
                type="button"
                className="rounded-xl border border-restro-border-green p-3 text-left hover:bg-restro-button-hover"
                onClick={() => loadPresetIntoBody(template)}
              >
                <p className="text-sm font-semibold text-restro-text">{template.name}</p>
                <p className="mt-1 line-clamp-3 text-xs text-gray-500">
                  {(template.body || "").slice(0, 120)}
                </p>
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card title={t("contract_templates.title")}>
        {rows.length === 0 ? (
          <EmptyState label={t("contract_templates.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("contract_templates.name")}</th>
                  <th>{t("contract_templates.country")}</th>
                  <th>{t("contract_templates.is_default")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((template) => (
                  <tr key={template.id}>
                    <td>{template.name}</td>
                    <td>{template.country}</td>
                    <td>
                      <span className={`badge badge-sm ${Number(template.is_default) === 1 ? "badge-success" : "badge-ghost"}`}>
                        {Number(template.is_default) === 1 ? t("common.yes") : t("common.no")}
                      </span>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-2">
                        <GhostButton
                          type="button"
                          onClick={async () => {
                            const response = await ApiClient.get(`/contracts/templates/${template.id}`);
                            const templateData = response.data?.data || {};
                            setEditingId(templateData.id);
                            setName(templateData.name || "");
                            setCountry(templateData.country || "IN");
                            setBody(templateData.body || "");
                            setIsDefault(Number(templateData.is_default) === 1);
                          }}
                        >
                          {t("common.edit")}
                        </GhostButton>
                        <GhostButton type="button" onClick={() => remove(template.id)}>
                          {t("common.delete")}
                        </GhostButton>
                      </div>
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
