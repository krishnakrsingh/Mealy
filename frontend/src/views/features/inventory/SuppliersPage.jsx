import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import { IconPlus, IconTrash, IconRefresh } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/inventory";
import { suppliersApi, errorMessage, useSupplier, useSupplierBalance, useSupplierPerformance, useSuppliers } from "./api";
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

const EMPTY_SUPPLIER = {
  name: "",
  contact_person: "",
  phone: "",
  email: "",
  address: "",
  gstin: "",
  payment_terms: "",
  credit_limit: "",
  is_active: true,
  notes: "",
};

export default function SuppliersPage() {
  const { t } = useTranslation("inventory");

  const [search, setSearch] = useState("");
  const [form, setForm] = useState(EMPTY_SUPPLIER);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const { data: suppliers, error, isLoading, mutate } = useSuppliers({ search });

  const {
    data: selected,
    error: selectedError,
    isLoading: selectedLoading,
    mutate: mutateSelected,
  } = useSupplier(selectedId);

  const { data: performance, error: performanceError, isLoading: performanceLoading } =
    useSupplierPerformance(selectedId);

  const { data: balance, error: balanceError, isLoading: balanceLoading, mutate: mutateBalance } =
    useSupplierBalance(selectedId);

  useEffect(() => {
    if (!selected) return;
    setForm({
      name: selected.name || "",
      contact_person: selected.contact_person || "",
      phone: selected.phone || "",
      email: selected.email || "",
      address: selected.address || "",
      gstin: selected.gstin || "",
      payment_terms: selected.payment_terms || "",
      credit_limit: selected.credit_limit ?? "",
      is_active: Boolean(selected.is_active),
      notes: selected.notes || "",
    });
  }, [selected]);

  const set = (key) => (event) => {
    const target = event?.target;
    const value = target?.type === "checkbox" ? target.checked : target?.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const resetForm = () => {
    setForm(EMPTY_SUPPLIER);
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
        credit_limit: form.credit_limit === "" ? null : Number(form.credit_limit),
      };
      if (editingId) {
        await suppliersApi.update(editingId, payload);
        toast.success(t("suppliers.updated"));
      } else {
        await suppliersApi.create(payload);
        toast.success(t("suppliers.created"));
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
      await suppliersApi.remove(id);
      toast.success(t("suppliers.deleted"));
      if (selectedId === id) setSelectedId(null);
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const onSelect = (id) => {
    setSelectedId(id);
    setEditingId(null);
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("suppliers.load_error")} onRetry={() => mutate()} retryLabel={t("common.retry")} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-2xl text-restro-text">{t("suppliers.title")}</h3>
          <p className="text-sm text-gray-500">{t("suppliers.subtitle")}</p>
        </div>
        <input
          type="search"
          className={`${inputClass} md:w-64`}
          placeholder={t("common.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <Card title={editingId ? t("common.edit") : t("suppliers.new_supplier")}>
        <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-3">
          <Field label={t("common.name")}>
            <input className={inputClass} value={form.name} onChange={set("name")} />
          </Field>
          <Field label={t("suppliers.contact_person")}>
            <input className={inputClass} value={form.contact_person} onChange={set("contact_person")} />
          </Field>
          <Field label={t("suppliers.phone")}>
            <input className={inputClass} value={form.phone} onChange={set("phone")} />
          </Field>
          <Field label={t("suppliers.email")}>
            <input className={inputClass} type="email" value={form.email} onChange={set("email")} />
          </Field>
          <Field label={t("suppliers.gstin")}>
            <input className={inputClass} value={form.gstin} onChange={set("gstin")} />
          </Field>
          <Field label={t("suppliers.payment_terms")}>
            <input className={inputClass} value={form.payment_terms} onChange={set("payment_terms")} />
          </Field>
          <Field label={t("suppliers.credit_limit")}>
            <input
              className={inputClass}
              type="number"
              min="0"
              step="0.01"
              value={form.credit_limit}
              onChange={set("credit_limit")}
            />
          </Field>
          <Field label={t("common.address")}>
            <input className={inputClass} value={form.address} onChange={set("address")} />
          </Field>
          <Field label={t("common.notes")}>
            <input className={inputClass} value={form.notes} onChange={set("notes")} />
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
        {suppliers.length === 0 ? (
          <EmptyState label={t("suppliers.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm table-zebra w-full">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("suppliers.contact_person")}</th>
                  <th>{t("suppliers.phone")}</th>
                  <th>{t("suppliers.credit_limit")}</th>
                  <th>{t("suppliers.balance")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((supplier) => (
                  <tr
                    key={supplier.id}
                    className={selectedId === supplier.id ? "bg-restro-card-iconbg/60" : ""}
                  >
                    <td>
                      <button
                        type="button"
                        className="text-left font-medium text-restro-text underline-offset-2 hover:underline"
                        onClick={() => onSelect(supplier.id)}
                      >
                        {supplier.name}
                      </button>
                    </td>
                    <td>{supplier.contact_person || "-"}</td>
                    <td>{supplier.phone || "-"}</td>
                    <td>{supplier.credit_limit_formatted ?? "-"}</td>
                    <td>{supplier.balance_formatted ?? "-"}</td>
                    <td><StatusBadge active={supplier.is_active} /></td>
                    <td className="flex gap-2">
                      <GhostButton
                        type="button"
                        onClick={() => {
                          setEditingId(supplier.id);
                          setForm({
                            name: supplier.name || "",
                            contact_person: supplier.contact_person || "",
                            phone: supplier.phone || "",
                            email: supplier.email || "",
                            address: supplier.address || "",
                            gstin: supplier.gstin || "",
                            payment_terms: supplier.payment_terms || "",
                            credit_limit: supplier.credit_limit ?? "",
                            is_active: Boolean(supplier.is_active),
                            notes: supplier.notes || "",
                          });
                        }}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <DangerButton type="button" onClick={() => onDelete(supplier.id)}>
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
          title={selected?.name || t("suppliers.price_list")}
          actions={
            <GhostButton
              type="button"
              onClick={() => {
                setSelectedId(null);
                setEditingId(null);
              }}
            >
              {t("common.close")}
            </GhostButton>
          }
        >
          {selectedLoading ? (
            <LoadingState label={t("common.loading")} />
          ) : selectedError ? (
            <ErrorState
              label={t("common.error_loading")}
              onRetry={() => mutateSelected()}
              retryLabel={t("common.retry")}
            />
          ) : (selected?.items || []).length === 0 ? (
            <EmptyState label={t("suppliers.empty")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>{t("common.name")}</th>
                    <th>{t("suppliers.unit_price")}</th>
                    <th>{t("suppliers.pack_size")}</th>
                    <th>{t("suppliers.lead_time")}</th>
                    <th>{t("suppliers.preferred")}</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.item_title}</td>
                      <td>{item.unit_price_formatted}</td>
                      <td>{item.pack_size ? `${item.pack_size} ${item.pack_unit || ""}` : "-"}</td>
                      <td>{item.lead_time_days ?? "-"}</td>
                      <td>{item.is_preferred ? t("common.yes") : t("common.no")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      {selectedId ? (
        <Card title={t("suppliers.performance")}>
          {performanceLoading ? (
            <LoadingState label={t("common.loading")} />
          ) : performanceError ? (
            <ErrorState label={t("common.error_loading")} retryLabel={t("common.retry")} />
          ) : !performance ? (
            <EmptyState label={t("suppliers.empty")} />
          ) : (
            <>
              <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-4">
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.average_delivery_days")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {performance.average_delivery_days}
                  </p>
                </div>
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.on_time_rate")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {performance.on_time_rate}%
                  </p>
                </div>
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.total_orders")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {performance.delivered_orders}
                  </p>
                </div>
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.total_spend")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {Number(performance.total_spend || 0).toFixed(2)}
                  </p>
                </div>
              </div>

              {(performance.price_variance || []).length ? (
                <div className="overflow-x-auto">
                  <table className="table table-sm w-full">
                    <thead>
                      <tr>
                        <th>{t("purchase_orders.item")}</th>
                        <th>{t("suppliers.unit_price")}</th>
                        <th>{t("suppliers.last_price")}</th>
                        <th>{t("suppliers.price_variance")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {performance.price_variance.map((row) => (
                        <tr key={row.inventory_item_id}>
                          <td>{row.item_title}</td>
                          <td>{row.current_price}</td>
                          <td>{row.last_price ?? "-"}</td>
                          <td
                            className={
                              row.direction === "up"
                                ? "text-red-500"
                                : row.direction === "down"
                                  ? "text-green-600"
                                  : ""
                            }
                          >
                            {row.variance} (
                            {row.direction === "up"
                              ? t("suppliers.variance_up")
                              : row.direction === "down"
                                ? t("suppliers.variance_down")
                                : t("suppliers.variance_flat")}
                            )
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          )}
        </Card>
      ) : null}

      {selectedId ? (
        <Card
          title={t("suppliers.balance_reconciliation")}
          actions={
            <GhostButton
              type="button"
              onClick={async () => {
                try {
                  await suppliersApi.reconcile(selectedId);
                  toast.success(t("common.success"));
                  mutateBalance();
                } catch (err) {
                  toast.error(errorMessage(err, t("common.error")));
                }
              }}
            >
              {t("suppliers.reconcile")}
            </GhostButton>
          }
        >
          {balanceLoading ? (
            <LoadingState label={t("common.loading")} />
          ) : balanceError ? (
            <ErrorState label={t("common.error_loading")} retryLabel={t("common.retry")} />
          ) : !balance ? (
            <EmptyState label={t("suppliers.empty")} />
          ) : (
            <>
              <div className="mb-4 grid grid-cols-1 gap-4 md:grid-cols-4">
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.recorded_balance")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {Number(balance.recorded_balance || 0).toFixed(2)}
                  </p>
                </div>
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.computed_balance")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {Number(balance.computed_balance || 0).toFixed(2)}
                  </p>
                </div>
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.difference")}
                  </p>
                  <p
                    className={`mt-1 text-xl font-semibold ${
                      balance.in_sync ? "text-green-600" : "text-red-600"
                    }`}
                  >
                    {Number(balance.difference || 0).toFixed(2)}
                  </p>
                </div>
                <div className="rounded-2xl border border-restro-border-green p-4">
                  <p className="text-xs uppercase tracking-wide text-gray-500">
                    {t("suppliers.outstanding")}
                  </p>
                  <p className="mt-1 text-xl font-semibold text-restro-text">
                    {Number(balance.outstanding_total || 0).toFixed(2)}
                  </p>
                </div>
              </div>

              {(balance.invoices || []).length ? (
                <div className="overflow-x-auto">
                  <table className="table table-sm w-full">
                    <thead>
                      <tr>
                        <th>{t("goods_receipt.invoice_number")}</th>
                        <th>{t("common.date")}</th>
                        <th>{t("purchase_orders.total_amount")}</th>
                        <th>{t("suppliers.paid")}</th>
                        <th>{t("common.status")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {balance.invoices.map((invoice) => (
                        <tr key={invoice.id}>
                          <td>{invoice.invoice_number || `#${invoice.id}`}</td>
                          <td>
                            {invoice.invoice_date ? String(invoice.invoice_date).slice(0, 10) : "-"}
                          </td>
                          <td>{Number(invoice.total_amount || 0).toFixed(2)}</td>
                          <td>{Number(invoice.amount_paid || 0).toFixed(2)}</td>
                          <td>{invoice.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          )}
        </Card>
      ) : null}
    </Page>
  );
}
