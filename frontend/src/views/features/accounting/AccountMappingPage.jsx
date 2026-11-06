import React, { useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconPlus, IconRefresh, IconTrash } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import {
  deleteAccountMapping,
  deletePostingRule,
  saveAccountMapping,
  savePostingRule,
  useAccountMapping,
  useAccounts,
  usePostingRules,
} from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge } from "./ui";

const EVENT_NAMES = [
  "order.paid",
  "payment.captured",
  "refund.completed",
  "purchase.receipt.created",
  "inventory.adjusted",
  "payroll.posted",
  "expense.recorded",
];

const AMOUNT_BASES = ["gross", "net", "tax", "tip", "total"];
const TAX_TREATMENTS = ["none", "on_gross", "on_net", "inclusive", "exclusive"];

export default function AccountMappingPage() {
  const { t } = useAccountingTranslation();
  const { data: mappings, error, isLoading, mutate } = useAccountMapping();
  const { data: rules, mutate: mutateRules } = usePostingRules();
  const { data: accounts } = useAccounts({ is_active: 1 });
  const [mappingForm, setMappingForm] = useState({ logical_key: "", account_id: "", description: "" });
  const [ruleForm, setRuleForm] = useState({
    event_name: "order.paid",
    name: "",
    debit_account_key: "",
    credit_account_key: "",
    tax_account_key: "",
    amount_basis: "total",
    tax_treatment: "none",
    tax_percent: 0,
  });

  const postables = (accounts || []).filter((account) => Number(account.is_postable) === 1);

  const run = async (action, successKey) => {
    try {
      await action();
      toast.success(t(successKey));
      await Promise.all([mutate(), mutateRules()]);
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
        title={t("accounting.mapping.title")}
        subtitle={t("accounting.mapping.subtitle")}
        actions={
          <button
            type="button"
            onClick={() => Promise.all([mutate(), mutateRules()])}
            className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
          >
            <IconRefresh size={16} stroke={iconStroke} /> {t("accounting.common.refresh")}
          </button>
        }
      />

      <Card className="mt-6" title={t("accounting.mapping.logicalKey")}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(() => saveAccountMapping(mappingForm), "accounting.mapping.saved");
          }}
          className="grid grid-cols-1 gap-4 md:grid-cols-4"
        >
          <Field label={t("accounting.mapping.logicalKey")}>
            <input
              className="input input-bordered input-sm w-full"
              value={mappingForm.logical_key}
              onChange={(e) => setMappingForm({ ...mappingForm, logical_key: e.target.value })}
              required
            />
          </Field>
          <Field label={t("accounting.mapping.ledgerAccount")}>
            <select
              className="select select-bordered select-sm w-full"
              value={mappingForm.account_id}
              onChange={(e) => setMappingForm({ ...mappingForm, account_id: e.target.value })}
              required
            >
              <option value="">—</option>
              {postables.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.code} — {account.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("accounting.common.description")}>
            <input
              className="input input-bordered input-sm w-full"
              value={mappingForm.description}
              onChange={(e) => setMappingForm({ ...mappingForm, description: e.target.value })}
            />
          </Field>
          <div className="flex items-end">
            <button
              type="submit"
              className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
            >
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.common.save")}
            </button>
          </div>
        </form>

        <SimpleTable
          emptyMessage={t("accounting.mapping.empty")}
          columns={[
            { key: "logical_key", label: t("accounting.mapping.logicalKey") },
            { key: "account_code", label: t("accounting.accounts.code") },
            { key: "account_name", label: t("accounting.common.name") },
            { key: "description", label: t("accounting.common.description") },
            {
              key: "actions",
              label: t("accounting.common.actions"),
              render: (row) => (
                <button
                  type="button"
                  onClick={() => run(() => deleteAccountMapping(row.id), "accounting.mapping.saved")}
                  className="flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-xs text-red-600"
                >
                  <IconTrash size={12} stroke={iconStroke} /> {t("accounting.common.delete")}
                </button>
              ),
            },
          ]}
          rows={mappings}
        />
      </Card>

      <Card className="mt-6" title={t("accounting.mapping.rules")}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            run(() => savePostingRule(ruleForm), "accounting.mapping.saved");
          }}
          className="grid grid-cols-1 gap-4 md:grid-cols-4"
        >
          <Field label={t("accounting.mapping.event")}>
            <select
              className="select select-bordered select-sm w-full"
              value={ruleForm.event_name}
              onChange={(e) => setRuleForm({ ...ruleForm, event_name: e.target.value })}
            >
              {EVENT_NAMES.map((eventName) => (
                <option key={eventName} value={eventName}>
                  {eventName}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("accounting.common.name")}>
            <input
              className="input input-bordered input-sm w-full"
              value={ruleForm.name}
              onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })}
              required
            />
          </Field>
          <Field label={t("accounting.mapping.debitAccount")}>
            <input
              className="input input-bordered input-sm w-full"
              value={ruleForm.debit_account_key}
              onChange={(e) => setRuleForm({ ...ruleForm, debit_account_key: e.target.value })}
            />
          </Field>
          <Field label={t("accounting.mapping.creditAccount")}>
            <input
              className="input input-bordered input-sm w-full"
              value={ruleForm.credit_account_key}
              onChange={(e) => setRuleForm({ ...ruleForm, credit_account_key: e.target.value })}
            />
          </Field>
          <Field label={t("accounting.mapping.taxAccount")}>
            <input
              className="input input-bordered input-sm w-full"
              value={ruleForm.tax_account_key}
              onChange={(e) => setRuleForm({ ...ruleForm, tax_account_key: e.target.value })}
            />
          </Field>
          <Field label={t("accounting.mapping.amountBasis")}>
            <select
              className="select select-bordered select-sm w-full"
              value={ruleForm.amount_basis}
              onChange={(e) => setRuleForm({ ...ruleForm, amount_basis: e.target.value })}
            >
              {AMOUNT_BASES.map((basis) => (
                <option key={basis} value={basis}>
                  {basis}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("accounting.mapping.taxTreatment")}>
            <select
              className="select select-bordered select-sm w-full"
              value={ruleForm.tax_treatment}
              onChange={(e) => setRuleForm({ ...ruleForm, tax_treatment: e.target.value })}
            >
              {TAX_TREATMENTS.map((treatment) => (
                <option key={treatment} value={treatment}>
                  {treatment}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("accounting.mapping.taxTreatment")}>
            <input
              type="number"
              min="0"
              max="100"
              step="0.001"
              className="input input-bordered input-sm w-full"
              value={ruleForm.tax_percent}
              onChange={(e) => setRuleForm({ ...ruleForm, tax_percent: e.target.value })}
            />
          </Field>
          <div className="flex items-end">
            <button
              type="submit"
              className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
            >
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.common.save")}
            </button>
          </div>
        </form>

        <SimpleTable
          emptyMessage={t("accounting.mapping.empty")}
          columns={[
            { key: "event_name", label: t("accounting.mapping.event") },
            { key: "name", label: t("accounting.common.name") },
            { key: "debit_account_key", label: t("accounting.mapping.debitAccount") },
            { key: "credit_account_key", label: t("accounting.mapping.creditAccount") },
            { key: "amount_basis", label: t("accounting.mapping.amountBasis") },
            { key: "tax_treatment", label: t("accounting.mapping.taxTreatment") },
            {
              key: "is_active",
              label: t("accounting.common.status"),
              render: (row) => (
                <StatusBadge
                  value={row.is_active ? t("accounting.common.yes") : t("accounting.common.no")}
                  tone={row.is_active ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
                />
              ),
            },
            {
              key: "actions",
              label: t("accounting.common.actions"),
              render: (row) => (
                <button
                  type="button"
                  onClick={() => run(() => deletePostingRule(row.id), "accounting.mapping.saved")}
                  className="flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-xs text-red-600"
                >
                  <IconTrash size={12} stroke={iconStroke} /> {t("accounting.common.delete")}
                </button>
              ),
            },
          ]}
          rows={rules}
        />
      </Card>
    </Page>
  );
}
