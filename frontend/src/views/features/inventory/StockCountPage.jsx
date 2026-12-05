import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import {
  errorMessage,
  stockCountsApi,
  useLocations,
  useStockCount,
  useStockCounts,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  StatusPill,
  inputClass,
} from "./ui";

export default function StockCountPage() {
  const { t } = useTranslation("inventory");

  const [locationId, setLocationId] = useState("");
  const [notes, setNotes] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [counts, setCounts] = useState({});
  const [saving, setSaving] = useState(false);

  const { data: sessions, error, isLoading, mutate } = useStockCounts();
  const { data: locations } = useLocations();
  const {
    data: session,
    isLoading: sessionLoading,
    error: sessionError,
    mutate: mutateSession,
  } = useStockCount(selectedId);

  useEffect(() => {
    if (!locationId && locations?.length) {
      const preferred = locations.find((l) => l.is_default) || locations[0];
      if (preferred) setLocationId(String(preferred.id));
    }
  }, [locations, locationId]);

  useEffect(() => {
    if (!session) return;
    const initial = {};
    (session.items || []).forEach((item) => {
      initial[item.inventory_item_id] =
        item.counted_quantity === null || item.counted_quantity === undefined
          ? ""
          : item.counted_quantity;
    });
    setCounts(initial);
  }, [session]);

  const onStart = async (event) => {
    event.preventDefault();
    if (!locationId) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      const created = await stockCountsApi.create({
        location_id: Number(locationId),
        notes: notes || null,
      });
      toast.success(t("stock_count.created"));
      setNotes("");
      mutate();
      if (created?.data?.id) setSelectedId(created.data.id);
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const onRecord = async () => {
    const items = Object.entries(counts)
      .filter(([, value]) => value !== "" && value !== null && value !== undefined)
      .map(([itemId, value]) => ({
        inventory_item_id: Number(itemId),
        counted_quantity: Number(value),
      }));

    if (!items.length) {
      toast.error(t("common.required"));
      return;
    }
    setSaving(true);
    try {
      await stockCountsApi.record(selectedId, items);
      toast.success(t("stock_count.recorded"));
      mutateSession();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  const run = async (action, successKey) => {
    setSaving(true);
    try {
      await action();
      toast.success(t(successKey));
      mutateSession();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("stock_count.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("stock_count.title")}</h3>
        <p className="text-sm text-gray-500">{t("stock_count.subtitle")}</p>
      </div>

      <Card title={t("stock_count.new_count")}>
        <form onSubmit={onStart} className="grid gap-4 md:grid-cols-3">
          <Field label={t("stock_count.location")}>
            <select
              className={inputClass}
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
            >
              <option value="">{t("common.select")}</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("common.notes")}>
            <input
              className={inputClass}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </Field>
          <div className="flex items-end">
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? t("common.loading") : t("common.create")}
            </PrimaryButton>
          </div>
        </form>
      </Card>

      <Card>
        {sessions.length === 0 ? (
          <EmptyState label={t("stock_count.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("stock_count.count_number")}</th>
                  <th>{t("stock_count.location")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("stock_count.variance_value")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((row) => (
                  <tr key={row.id}>
                    <td>{row.count_number || `#${row.id}`}</td>
                    <td>{row.location_name || "-"}</td>
                    <td>
                      <StatusPill
                        status={row.status}
                        label={row.status ? t(`stock_count.status_${row.status}`) : "—"}
                      />
                    </td>
                    <td>{Number(row.total_variance || 0).toFixed(2)}</td>
                    <td>
                      <GhostButton type="button" onClick={() => setSelectedId(row.id)}>
                        {t("stock_count.record_count")}
                      </GhostButton>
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
          title={`${t("stock_count.title")} — ${session?.count_number || `#${selectedId}`}`}
          actions={
            <GhostButton type="button" onClick={() => setSelectedId(null)}>
              {t("common.close")}
            </GhostButton>
          }
        >
          {sessionLoading ? (
            <LoadingState label={t("common.loading")} />
          ) : sessionError ? (
            <ErrorState
              label={t("common.error_loading")}
              onRetry={() => mutateSession()}
              retryLabel={t("common.retry")}
            />
          ) : (session?.items || []).length === 0 ? (
            <EmptyState label={t("stock_count.empty")} />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="table table-sm w-full">
                  <thead>
                    <tr>
                      <th>{t("purchase_orders.item")}</th>
                      <th>{t("stock_count.system_quantity")}</th>
                      <th>{t("stock_count.counted_quantity")}</th>
                      <th>{t("stock_count.variance")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {session.items.map((item) => (
                      <tr key={item.id}>
                        <td>{item.title}</td>
                        <td>{item.system_quantity}</td>
                        <td>
                          <input
                            className={inputClass}
                            type="number"
                            min="0"
                            step="0.0001"
                            disabled={!["draft", "counted"].includes(session.status)}
                            value={counts[item.inventory_item_id] ?? ""}
                            onChange={(event) =>
                              setCounts((current) => ({
                                ...current,
                                [item.inventory_item_id]: event.target.value,
                              }))
                            }
                          />
                        </td>
                        <td
                          className={
                            Number(item.variance_quantity) < 0
                              ? "text-red-500"
                              : Number(item.variance_quantity) > 0
                                ? "text-green-600"
                                : ""
                          }
                        >
                          {item.variance_quantity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {["draft", "counted"].includes(session.status) ? (
                  <PrimaryButton type="button" disabled={saving} onClick={onRecord}>
                    {t("stock_count.record_count")}
                  </PrimaryButton>
                ) : null}
                {session.status === "counted" ? (
                  <GhostButton
                    type="button"
                    disabled={saving}
                    onClick={() => run(() => stockCountsApi.submit(selectedId), "stock_count.submitted")}
                  >
                    {t("stock_count.submit")}
                  </GhostButton>
                ) : null}
                {session.status === "pending_approval" ? (
                  <PrimaryButton
                    type="button"
                    disabled={saving}
                    onClick={() => run(() => stockCountsApi.approve(selectedId), "stock_count.approved")}
                  >
                    {t("stock_count.approve")}
                  </PrimaryButton>
                ) : null}
                {session.status === "approved" ? (
                  <PrimaryButton
                    type="button"
                    disabled={saving}
                    onClick={() => run(() => stockCountsApi.post(selectedId), "stock_count.posted")}
                  >
                    {t("stock_count.post")}
                  </PrimaryButton>
                ) : null}
              </div>
            </>
          )}
        </Card>
      ) : null}
    </Page>
  );
}
