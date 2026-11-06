import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconCheck, IconRefresh, IconUpload } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import {
  importStatement,
  reconcileTransaction,
  unreconcileTransaction,
  useBankAccounts,
  useBankTransactions,
  useReconciliationSuggestions,
} from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge, formatMoney } from "./ui";

export default function BankReconciliationPage() {
  const { t } = useAccountingTranslation();
  const { data: accounts } = useBankAccounts();
  const [bankAccountId, setBankAccountId] = useState("");
  const { data: transactions, error, isLoading, mutate } = useBankTransactions(bankAccountId);
  const { data: suggestions } = useReconciliationSuggestions(bankAccountId);
  const [csv, setCsv] = useState("");

  const handleImport = async (event) => {
    event.preventDefault();
    try {
      await importStatement(bankAccountId, { csv });
      toast.success(t("accounting.bank.imported"));
      setCsv("");
      await mutate();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  const handleReconcile = async (transactionId, paymentEntryId) => {
    try {
      await reconcileTransaction(transactionId, { payment_entry_id: paymentEntryId });
      toast.success(t("accounting.bank.reconciled"));
      await mutate();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  const handleUnreconcile = async (transactionId) => {
    try {
      await unreconcileTransaction(transactionId);
      await mutate();
    } catch (requestError) {
      toast.error(requestError?.response?.data?.message || t("accounting.common.error"));
    }
  };

  if (isLoading) return <LoadingState label={t("accounting.common.loading")} />;
  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("accounting.common.error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <PageHeader
        title={t("accounting.bank.title")}
        subtitle={t("accounting.bank.subtitle")}
        actions={
          <>
            <select
              className="select select-bordered select-sm"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
            >
              <option value="">{t("accounting.common.all")}</option>
              {(accounts || []).map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => mutate()}
              className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
            >
              <IconRefresh size={16} stroke={iconStroke} /> {t("accounting.common.refresh")}
            </button>
          </>
        }
      />

      {bankAccountId && (
        <Card className="mt-6" title={t("accounting.bank.import")}>
          <form onSubmit={handleImport}>
            <Field label={t("accounting.bank.pasteCsv")}>
              <textarea
                className="textarea textarea-bordered w-full"
                rows={4}
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
                placeholder="Date,Description,Reference,Amount"
              />
            </Field>
            <button
              type="submit"
              className="mt-3 flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
            >
              <IconUpload size={16} stroke={iconStroke} /> {t("accounting.bank.import")}
            </button>
          </form>
        </Card>
      )}

      <Card className="mt-6" title={t("accounting.bank.transactions")}>
        <SimpleTable
          emptyMessage={t("accounting.bank.empty")}
          columns={[
            { key: "transaction_date", label: t("accounting.common.date") },
            { key: "description", label: t("accounting.common.description") },
            { key: "reference", label: t("accounting.payments.reference") },
            { key: "amount", label: t("accounting.common.amount"), render: (row) => formatMoney(row.amount) },
            { key: "status", label: t("accounting.common.status"), render: (row) => <StatusBadge value={row.status} /> },
            {
              key: "actions",
              label: t("accounting.common.actions"),
              render: (row) =>
                row.status === "reconciled" ? (
                  <button
                    type="button"
                    onClick={() => handleUnreconcile(row.id)}
                    className="rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                  >
                    {t("accounting.bank.unreconcile")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const suggestion = (suggestions || []).find((item) => item.transaction_id === row.id);
                      handleReconcile(row.id, suggestion?.candidate_id);
                    }}
                    className="flex items-center gap-1 rounded-md border border-restro-border-green px-2 py-1 text-xs text-restro-text"
                  >
                    <IconCheck size={12} stroke={iconStroke} /> {t("accounting.bank.reconcile")}
                  </button>
                ),
            },
          ]}
          rows={transactions}
        />
      </Card>

      <Card className="mt-6" title={t("accounting.bank.suggestions")}>
        <SimpleTable
          emptyMessage={t("accounting.bank.empty")}
          columns={[
            { key: "transaction_id", label: "#" },
            { key: "candidate_id", label: t("accounting.payments.entryNo") },
            { key: "score", label: t("accounting.bank.suggestions"), type: "number" },
          ]}
          rows={suggestions}
        />
      </Card>
    </Page>
  );
}
