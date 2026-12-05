import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import {
  errorMessage,
  locationsApi,
  useLocationStock,
  useLocations,
} from "./api";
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
  StatTile,
  inputClass,
} from "./ui";

const LOCATION_TYPES = [
  "main_store",
  "kitchen",
  "bar",
  "warehouse",
  "storage",
  "other",
];

const EMPTY_LOCATION = {
  name: "",
  code: "",
  location_type: "main_store",
  is_active: true,
  is_default: false,
};

export default function LocationsPage() {
  const { t } = useTranslation("inventory");

  const [form, setForm] = useState(EMPTY_LOCATION);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const { data: locations, error, isLoading, mutate } = useLocations({
    includeInactive: "true",
  });
  const {
    data: stock,
    error: stockError,
    isLoading: stockLoading,
    mutate: mutateStock,
  } = useLocationStock(selectedId);

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (!form.name?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await locationsApi.update(editingId, form);
        toast.success(t("locations.updated"));
      } else {
        await locationsApi.create(form);
        toast.success(t("locations.created"));
      }
      setForm(EMPTY_LOCATION);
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
      await locationsApi.remove(id);
      toast.success(t("locations.deleted"));
      if (selectedId === id) setSelectedId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("locations.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  const totalQuantity = locations.reduce(
    (sum, location) => sum + (Number(location.total_quantity) || 0),
    0
  );

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("locations.title")}</h3>
        <p className="text-sm text-gray-500">{t("locations.subtitle")}</p>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatTile label={t("locations.title")} value={locations.length} />
        <StatTile label={t("locations.total_quantity")} value={totalQuantity.toFixed(2)} />
        <StatTile
          label={t("locations.default")}
          value={
            locations.find((location) => location.is_default)?.name ||
            locations[0]?.name ||
            "-"
          }
        />
      </div>

      <Card title={editingId ? t("common.edit") : t("common.create")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-4">
          <Field label={t("locations.name")}>
            <input className={inputClass} value={form.name} onChange={set("name")} />
          </Field>
          <Field label={t("locations.code")}>
            <input className={inputClass} value={form.code} onChange={set("code")} />
          </Field>
          <Field label={t("locations.type")}>
            <select
              className={inputClass}
              value={form.location_type}
              onChange={set("location_type")}
            >
              {LOCATION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`locations.type_${type}`)}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex items-end gap-4">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_active)}
                onChange={set("is_active")}
              />
              {t("locations.active")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(form.is_default)}
                onChange={set("is_default")}
              />
              {t("locations.default")}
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
                  setEditingId(null);
                  setForm(EMPTY_LOCATION);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>
      </Card>

      <Card>
        {locations.length === 0 ? (
          <EmptyState label={t("locations.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("locations.name")}</th>
                  <th>{t("locations.code")}</th>
                  <th>{t("locations.type")}</th>
                  <th>{t("locations.total_quantity")}</th>
                  <th>{t("locations.stock_lines")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {locations.map((location) => (
                  <tr key={location.id}>
                    <td>
                      <button
                        type="button"
                        className="text-left font-medium text-restro-text underline-offset-2 hover:underline"
                        onClick={() => setSelectedId(location.id)}
                      >
                        {location.name}
                        {location.is_default ? " ★" : ""}
                      </button>
                    </td>
                    <td>{location.code || "-"}</td>
                    <td>{location.location_type ? t(`locations.type_${location.location_type}`) : "—"}</td>
                    <td>{Number(location.total_quantity || 0).toFixed(2)}</td>
                    <td>{location.stock_lines}</td>
                    <td><StatusBadge active={location.is_active} /></td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(location.id);
                          setForm({
                            name: location.name || "",
                            code: location.code || "",
                            location_type: location.location_type || "main_store",
                            is_active: Boolean(location.is_active),
                            is_default: Boolean(location.is_default),
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(location.id)}>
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

      {selectedId ? (
        <Card
          title={t("locations.stock")}
          actions={
            <GhostButton type="button" onClick={() => setSelectedId(null)}>
              {t("common.close")}
            </GhostButton>
          }
        >
          {stockLoading ? (
            <LoadingState label={t("common.loading")} />
          ) : stockError ? (
            <ErrorState
              label={t("common.error_loading")}
              onRetry={() => mutateStock()}
              retryLabel={t("common.retry")}
            />
          ) : stock.length === 0 ? (
            <EmptyState label={t("locations.empty")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>{t("purchase_orders.item")}</th>
                    <th>{t("common.quantity")}</th>
                    <th>{t("recipe_cost.average_cost")}</th>
                  </tr>
                </thead>
                <tbody>
                  {stock.map((line) => (
                    <tr key={line.id}>
                      <td>{line.title}</td>
                      <td>
                        {line.quantity} {line.unit}
                      </td>
                      <td>{line.average_cost}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}
    </Page>
  );
}
