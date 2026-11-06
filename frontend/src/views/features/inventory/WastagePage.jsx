import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import {
  errorMessage,
  useInventoryItemsProcurement,
  useLocations,
  useWastageAnalysis,
  useWastageEntries,
  useWastageReasons,
  wastageApi,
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
  StatTile,
  StatusPill,
  inputClass,
} from "./ui";

const CATEGORIES = [
  "spillage",
  "spoilage",
  "over_prep",
  "over_pour",
  "quality",
  "staff_meal",
  "complimentary",
  "other",
];

const EMPTY_REASON = {
  reason: "",
  category: "other",
  requires_note: false,
  requires_approval: false,
  is_active: true,
};

export default function WastagePage() {
  const { t } = useTranslation("inventory");

  const [reasonForm, setReasonForm] = useState(EMPTY_REASON);
  const [reasonEditingId, setReasonEditingId] = useState(null);
  const [entry, setEntry] = useState({
    inventory_item_id: "",
    reason_id: "",
    quantity: "",
    location_id: "",
    note: "",
  });
  const [saving, setSaving] = useState(false);

  const { data: reasons, error, isLoading, mutate } = useWastageReasons();
  const { data: entries, mutate: mutateEntries } = useWastageEntries();
  const { data: analysis } = useWastageAnalysis();
  const { data: items } = useInventoryItemsProcurement({ perPage: 200 });
  const { data: locations } = useLocations();

  useEffect(() => {
    if (!entry.reason_id && reasons?.length) {
      const preferred = reasons.find((reason) => reason.requires_approval === false) || reasons[0];
      if (preferred) setEntry((current) => ({ ...current, reason_id: String(preferred.id) }));
    }
  }, [reasons, entry.reason_id]);

  const setReason = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setReasonForm((current) => ({ ...current, [key]: value }));
  };

  const setEntryField = (key) => (event) => {
    const value = event?.target?.value;
    setEntry((current) => ({ ...current, [key]: value }));
  };

  const onSaveReason = async (event) => {
    event.preventDefault();
    if (!reasonForm.reason?.trim()) {
      toast.error(t("common.required"));
      return;
    }
    try {
      if (reasonEditingId) {
        await wastageApi.updateReason(reasonEditingId, reasonForm);
        toast.success(t("common.success"));
      } else {
        await wastageApi.createReason(reasonForm);
        toast.success(t("common.success"));
      }
      setReasonForm(EMPTY_REASON);
      setReasonEditingId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onRecord = async (event) => {
    event.preventDefault();
    if (!entry.inventory_item_id || !entry.reason_id || !Number(entry.quantity)) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      await wastageApi.record({
        inventory_item_id: Number(entry.inventory_item_id),
        reason_id: Number(entry.reason_id),
        quantity: Number(entry.quantity),
        location_id: entry.location_id ? Number(entry.location_id) : null,
        note: entry.note || null,
      });
      toast.success(t("wastage.recorded"));
      setEntry((current) => ({ ...current, quantity: "", note: "" }));
      mutateEntries();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onApprove = async (id) => {
    try {
      await wastageApi.approve(id);
      toast.success(t("wastage.approved"));
      mutateEntries();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onReject = async (id) => {
    try {
      await wastageApi.reject(id);
      toast.success(t("wastage.rejected"));
      mutateEntries();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("wastage.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  const selectedReason = reasons.find(
    (reason) => Number(reason.id) === Number(entry.reason_id)
  );

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("wastage.title")}</h3>
        <p className="text-sm text-gray-500">{t("wastage.subtitle")}</p>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatTile label={t("wastage.entries")} value={analysis?.total_entries ?? 0} />
        <StatTile label={t("wastage.total_quantity")} value={analysis?.total_quantity ?? 0} />
        <StatTile
          label={t("wastage.total_cost")}
          value={analysis?.total_cost_formatted ?? "-"}
          tone={analysis?.total_cost ? "bad" : "default"}
        />
      </div>

      <Card title={t("wastage.record_wastage")}>
        <form onSubmit={onRecord} className="grid gap-4 md:grid-cols-3">
          <Field label={t("purchase_orders.item")}>
            <select
              className={inputClass}
              value={entry.inventory_item_id}
              onChange={setEntryField("inventory_item_id")}
            >
              <option value="">{t("common.select")}</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} ({item.unit})
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("wastage.reason_text")}>
            <select
              className={inputClass}
              value={entry.reason_id}
              onChange={setEntryField("reason_id")}
            >
              <option value="">{t("common.select")}</option>
              {reasons.map((reason) => (
                <option key={reason.id} value={reason.id}>
                  {reason.reason}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("common.quantity")}>
            <input
              className={inputClass}
              type="number"
              min="0"
              step="0.0001"
              value={entry.quantity}
              onChange={setEntryField("quantity")}
            />
          </Field>
          <Field label={t("locations.location")}>
            <select
              className={inputClass}
              value={entry.location_id}
              onChange={setEntryField("location_id")}
            >
              <option value="">{t("common.none")}</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t("wastage.note")}
            hint={selectedReason?.requires_note ? t("common.required_field") : null}
          >
            <input
              className={inputClass}
              value={entry.note}
              onChange={setEntryField("note")}
            />
          </Field>
          <div className="flex items-end">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.save")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card title={t("wastage.reasons")}>
        <form onSubmit={onSaveReason} className="grid gap-4 md:grid-cols-4">
          <Field label={t("wastage.reason_text")}>
            <input
              className={inputClass}
              value={reasonForm.reason}
              onChange={setReason("reason")}
            />
          </Field>
          <Field label={t("wastage.category")}>
            <select
              className={inputClass}
              value={reasonForm.category}
              onChange={setReason("category")}
            >
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {t(`wastage.category_${category}`)}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex items-end gap-4">
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(reasonForm.requires_note)}
                onChange={setReason("requires_note")}
              />
              {t("wastage.requires_note")}
            </label>
            <label className="flex items-center gap-2 text-sm text-restro-text">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={Boolean(reasonForm.requires_approval)}
                onChange={setReason("requires_approval")}
              />
              {t("wastage.requires_approval")}
            </label>
          </div>
          <div className="flex items-end gap-2">
            <PrimaryButton type="submit">{t("common.add")}</PrimaryButton>
            {reasonEditingId ? (
              <GhostButton
                type="button"
                onClick={() => {
                  setReasonEditingId(null);
                  setReasonForm(EMPTY_REASON);
                }}
              >
                {t("common.cancel")}
              </GhostButton>
            ) : null}
          </div>
        </form>

        <div className="mt-4 overflow-x-auto">
          <table className="table table-sm w-full">
            <thead>
              <tr>
                <th>{t("wastage.reason_text")}</th>
                <th>{t("wastage.category")}</th>
                <th>{t("wastage.requires_note")}</th>
                <th>{t("wastage.requires_approval")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {reasons.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center text-gray-500">
                    {t("wastage.empty")}
                  </td>
                </tr>
              ) : (
                reasons.map((reason) => (
                  <tr key={reason.id}>
                    <td>{reason.reason}</td>
                    <td>{t(`wastage.category_${reason.category}`)}</td>
                    <td>{reason.requires_note ? t("common.yes") : t("common.no")}</td>
                    <td>{reason.requires_approval ? t("common.yes") : t("common.no")}</td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setReasonEditingId(reason.id);
                          setReasonForm({
                            reason: reason.reason,
                            category: reason.category,
                            requires_note: Boolean(reason.requires_note),
                            requires_approval: Boolean(reason.requires_approval),
                            is_active: Boolean(reason.is_active),
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton
                        type="button"
                        onClick={async () => {
                          try {
                            await wastageApi.removeReason(reason.id);
                            toast.success(t("common.success"));
                            mutate();
                          } catch (err) {
                            toast.error(errorMessage(err, t("common.error")));
                          }
                        }}
                      >
                        <IconTrash size={16} />
                      </DangerButton>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={t("wastage.entries")}>
        {entries.length === 0 ? (
          <EmptyState label={t("wastage.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.item")}</th>
                  <th>{t("wastage.reason_text")}</th>
                  <th>{t("common.quantity")}</th>
                  <th>{t("wastage.total_cost")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((row) => (
                  <tr key={row.id}>
                    <td>{row.item_title}</td>
                    <td>{row.reason_text}</td>
                    <td>
                      {row.quantity} {row.item_unit}
                    </td>
                    <td>{row.total_cost_formatted}</td>
                    <td>
                      <StatusPill status={row.status} label={row.status} />
                    </td>
                    <td className="flex gap-2">
                      {row.status === "pending_approval" ? (
                        <>
                          <GhostButton type="button" onClick={() => onApprove(row.id)}>
                            {t("wastage.approve")}
                          </GhostButton>
                          <DangerButton type="button" onClick={() => onReject(row.id)}>
                            {t("wastage.reject")}
                          </DangerButton>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("wastage.analysis")}>
        {!analysis || analysis.total_entries === 0 ? (
          <EmptyState label={t("wastage.empty")} />
        ) : (
          <div className="grid gap-6 md:grid-cols-3">
            <div>
              <h4 className="mb-2 text-sm font-semibold text-restro-text">
                {t("wastage.by_reason")}
              </h4>
              <table className="table table-sm w-full">
                <tbody>
                  {analysis.by_reason.map((row) => (
                    <tr key={row.reason_id}>
                      <td>{row.reason}</td>
                      <td className="text-end">{row.cost_formatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 className="mb-2 text-sm font-semibold text-restro-text">
                {t("wastage.by_category")}
              </h4>
              <table className="table table-sm w-full">
                <tbody>
                  {analysis.by_category.map((row) => (
                    <tr key={row.category}>
                      <td>{t(`wastage.category_${row.category}`)}</td>
                      <td className="text-end">{row.cost_formatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h4 className="mb-2 text-sm font-semibold text-restro-text">
                {t("wastage.by_item")}
              </h4>
              <table className="table table-sm w-full">
                <tbody>
                  {analysis.by_item.map((row) => (
                    <tr key={row.inventory_item_id}>
                      <td>{row.item_title}</td>
                      <td className="text-end">{row.cost_formatted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>
    </Page>
  );
}
