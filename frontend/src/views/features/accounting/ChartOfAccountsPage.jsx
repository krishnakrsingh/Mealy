import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconDeviceFloppy, IconPlus, IconRefresh, IconSitemap } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAccountingTranslation } from "../../../i18n/features/accounting";
import { createAccount, seedAccounts, useAccounts } from "./api";
import { Card, ErrorState, Field, LoadingState, PageHeader, SimpleTable, StatusBadge } from "./ui";

const ACCOUNT_TYPES = [
  "asset",
  "current_asset",
  "fixed_asset",
  "contra_asset",
  "receivable",
  "liability",
  "current_liability",
  "long_term_liability",
  "payable",
  "equity",
  "income",
  "contra_income",
  "other_income",
  "expense",
  "direct_expense",
  "indirect_expense",
  "tax",
];

const ROOT_TYPES = ["Asset", "Liability", "Equity", "Income", "Expense"];

const ROOT_BY_TYPE = {
  asset: "Asset",
  current_asset: "Asset",
  fixed_asset: "Asset",
  contra_asset: "Asset",
  receivable: "Asset",
  liability: "Liability",
  current_liability: "Liability",
  long_term_liability: "Liability",
  payable: "Liability",
  equity: "Equity",
  income: "Income",
  contra_income: "Income",
  other_income: "Income",
  expense: "Expense",
  direct_expense: "Expense",
  indirect_expense: "Expense",
  tax: "Expense",
};

export default function ChartOfAccountsPage() {
  const { t } = useAccountingTranslation();
  const { data: accounts, error, isLoading, mutate } = useAccounts();
  const [form, setForm] = useState({ code: "", name: "", account_type: "current_asset", root_type: "Asset" });
  const [showForm, setShowForm] = useState(false);

  const byParent = useMemo(() => {
    const map = new Map();
    for (const account of accounts) {
      const key = String(account.parent_id ?? "root");
      const bucket = map.get(key) || [];
      bucket.push(account);
      map.set(key, bucket);
    }
    return map;
  }, [accounts]);

  const handleSeed = async () => {
    try {
      await seedAccounts();
      toast.success(t("accounting.accounts.seeded"));
      await mutate();
    } catch (error) {
      toast.error(error?.response?.data?.message || t("accounting.common.error"));
    }
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    try {
      await createAccount(form);
      toast.success(t("accounting.accounts.created"));
      setForm({ code: "", name: "", account_type: "current_asset", root_type: "Asset" });
      setShowForm(false);
      await mutate();
    } catch (error) {
      toast.error(error?.response?.data?.message || t("accounting.common.error"));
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
        title={t("accounting.accounts.title")}
        subtitle={t("accounting.accounts.subtitle")}
        actions={
          <>
            <button
              type="button"
              onClick={handleSeed}
              className="flex items-center gap-2 rounded-lg border border-restro-border-green bg-restro-bg-gray px-3 py-2 text-sm font-semibold text-restro-text"
            >
              <IconSitemap size={16} stroke={iconStroke} /> {t("accounting.accounts.seed")}
            </button>
            <button
              type="button"
              onClick={() => setShowForm((value) => !value)}
              className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
            >
              <IconPlus size={16} stroke={iconStroke} /> {t("accounting.accounts.add")}
            </button>
          </>
        }
      />

      {showForm && (
        <Card className="mt-6" title={t("accounting.accounts.add")}>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <Field label={t("accounting.accounts.code")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.common.name")}>
              <input
                className="input input-bordered input-sm w-full"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </Field>
            <Field label={t("accounting.accounts.accountType")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.account_type}
                onChange={(e) =>
                  setForm({
                    ...form,
                    account_type: e.target.value,
                    root_type: ROOT_BY_TYPE[e.target.value] || form.root_type,
                  })
                }
              >
                {ACCOUNT_TYPES.map((accountType) => (
                  <option key={accountType} value={accountType}>
                    {accountType}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("accounting.accounts.rootType")}>
              <select
                className="select select-bordered select-sm w-full"
                value={form.root_type}
                onChange={(e) => setForm({ ...form, root_type: e.target.value })}
              >
                {ROOT_TYPES.map((rootType) => (
                  <option key={rootType} value={rootType}>
                    {rootType}
                  </option>
                ))}
              </select>
            </Field>
            <div className="md:col-span-4">
              <button
                type="submit"
                className="flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-semibold text-white"
              >
                <IconDeviceFloppy size={16} stroke={iconStroke} /> {t("accounting.common.save")}
              </button>
            </div>
          </form>
        </Card>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={t("accounting.accounts.title")}>
          <SimpleTable
            emptyMessage={t("accounting.accounts.empty")}
            columns={[
              { key: "code", label: t("accounting.accounts.code") },
              { key: "name", label: t("accounting.common.name") },
              { key: "account_type", label: t("accounting.accounts.accountType") },
              { key: "root_type", label: t("accounting.accounts.rootType") },
              {
                key: "is_postable",
                label: t("accounting.accounts.isPostable"),
                render: (row) => (
                  <StatusBadge
                    value={row.is_postable ? t("accounting.common.yes") : t("accounting.common.no")}
                    tone={row.is_postable ? "bg-emerald-50 text-emerald-700" : "bg-restro-bg-gray text-restro-text"}
                  />
                ),
              },
            ]}
            rows={accounts}
          />
        </Card>

        <Card title={t("accounting.accounts.title")}>
          <ul className="space-y-1">
            {(byParent.get("root") || []).map((account) => (
              <li key={account.id}>
                <AccountNode account={account} byParent={byParent} depth={0} />
              </li>
            ))}
            {!accounts.length && (
              <li className="py-8 text-center text-sm text-restro-text">{t("accounting.accounts.empty")}</li>
            )}
          </ul>
        </Card>
      </div>
    </Page>
  );
}

function AccountNode({ account, byParent, depth }) {
  const children = byParent.get(String(account.id)) || [];
  return (
    <div style={{ paddingLeft: depth * 16 }}>
      <div className="flex items-center gap-2 border-b border-restro-border-green/50 py-1.5 text-sm">
        <span className="font-mono text-xs text-restro-text">{account.code}</span>
        <span className="font-semibold text-foreground">{account.name}</span>
        <span className="text-[11px] uppercase text-restro-text">{account.account_type}</span>
        {Number(account.is_group) === 1 && (
          <StatusBadge value="group" tone="bg-sky-50 text-sky-700" />
        )}
      </div>
      {children.map((child) => (
        <AccountNode key={child.id} account={child} byParent={byParent} depth={depth + 1} />
      ))}
    </div>
  );
}
