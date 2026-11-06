import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { IconPlus } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import { errorMessage, reorderApi, useLowStockAlerts, useReorderSuggestions } from "./api";
import {
  Card,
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

export default function ReorderPage() {
  const { t } = useTranslation("inventory");

  const [days, setDays] = useState(30);
  const [creating, setCreating] = useState(false);

  const {
    data: suggestions,
    error,
    isLoading,
    mutate,
  } = useReorderSuggestions({ days });
  const { data: lowStock } = useLowStockAlerts();

  const onCreatePo = async (supplierId) => {
    setCreating(true);
    try {
      const response = await reorderApi.createDraftPO({
        supplierId: supplierId || undefined,
        days,
      });
      toast.success(t("reorder.draft_created"));
      if (response?.data?.id) {
        window.location.href = `/dashboard/inventory/purchase-orders/${response.data.id}`;
      }
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setCreating(false);
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState
          label={t("reorder.load_error")}
          onRetry={() => mutate()}
          retryLabel={t("common.retry")}
        />
      </Page>
    );
  }

  const needs = suggestions?.items_needing_reorder || [];
  const summary = suggestions?.summary;

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">{t("reorder.title")}</h3>
          <p className="text-sm text-gray-500">{t("reorder.subtitle")}</p>
        </div>
        <div className="flex items-end gap-2">
          <Field label={t("reorder.velocity_days")}>
            <input
              className={`${inputClass} w-28`}
              type="number"
              min="1"
              max="365"
              value={days}
              onChange={(event) => setDays(Number(event.target.value) || 30)}
            />
          </Field>
        </div>
      </div>

      {summary ? (
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <StatTile label={t("reorder.suggestions")} value={summary.needs_reorder} />
          <StatTile label={t("reorder.alert_out")} value={summary.out_of_stock} tone="bad" />
          <StatTile label={t("reorder.estimated_cost")} value={summary.estimated_total_cost.toFixed(2)} />
        </div>
      ) : null}

      <Card
        title={t("reorder.suggestions")}
        actions={
          <PrimaryButton type="button" disabled={creating} onClick={() => onCreatePo(null)}>
            <IconPlus size={16} /> {t("reorder.create_draft_po")}
          </PrimaryButton>
        }
      >
        {needs.length === 0 ? (
          <EmptyState label={t("reorder.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.item")}</th>
                  <th>{t("reorder.on_hand")}</th>
                  <th>{t("reorder.reorder_level")}</th>
                  <th>{t("reorder.daily_consumption")}</th>
                  <th>{t("reorder.lead_time")}</th>
                  <th>{t("reorder.suggested_quantity")}</th>
                  <th>{t("reorder.estimated_cost")}</th>
                  <th>{t("reorder.supplier")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {needs.map((item) => (
                  <tr key={item.inventory_item_id}>
                    <td>{item.title}</td>
                    <td>{item.quantity}</td>
                    <td>{item.reorder_level}</td>
                    <td>{item.daily_consumption}</td>
                    <td>{item.lead_time_days || "-"}</td>
                    <td>{item.suggested_quantity}</td>
                    <td>{item.estimated_cost.toFixed(2)}</td>
                    <td>{item.supplier_name || "-"}</td>
                    <td>
                      <GhostButton
                        type="button"
                        disabled={creating}
                        onClick={() => onCreatePo(item.supplier_id)}
                      >
                        {t("reorder.create_draft_po")}
                      </GhostButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t("reorder.low_stock")}>
        {(lowStock || []).length === 0 ? (
          <EmptyState label={t("reorder.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("purchase_orders.item")}</th>
                  <th>{t("reorder.on_hand")}</th>
                  <th>{t("reorder.reorder_level")}</th>
                  <th>{t("common.status")}</th>
                </tr>
              </thead>
              <tbody>
                {lowStock.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td>
                      {item.quantity} {item.unit}
                    </td>
                    <td>{item.min_quantity_threshold}</td>
                    <td>
                      <StatusPill
                        status={item.alert_level}
                        label={
                          item.alert_level === "out"
                            ? t("reorder.alert_out")
                            : t("reorder.alert_low")
                        }
                      />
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
