import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconBriefcase } from "@tabler/icons-react";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { createAgent, useAgentDashboard, useAgents, usePlatformRevenue } from "./api";
import { EmptyState, ErrorState, LoadingState, StatCard, formatBytes } from "./StateBlocks";

/**
 * The agency / sales-agent console.
 *
 * The super-admin sees the agents, their restaurants and the real revenue of
 * the platform.
 */
export default function AgencyPage() {
  const { t } = usePlatformTranslation();
  const { data: agents, error, isLoading, mutate } = useAgents();
  const { data: revenue } = usePlatformRevenue();
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({ name: "", email: "", commissionPercent: 0 });
  const [busy, setBusy] = useState(false);

  const { data: dashboard } = useAgentDashboard(selected);

  const submit = async () => {
    if (!form.name.trim() || !form.email.trim()) {
      toast.error(t("agency.name"));
      return;
    }
    setBusy(true);
    try {
      await createAgent({
        name: form.name.trim(),
        email: form.email.trim(),
        commissionPercent: Number(form.commissionPercent) || 0,
      });
      toast.success(t("common.save"));
      setForm({ name: "", email: "", commissionPercent: 0 });
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("common.error")} onRetry={mutate} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light text-restro-text">{t("agency.title")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("agency.subtitle")}</p>

      {revenue ? (
        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <StatCard label={t("agency.mrr")} value={revenue.mrr} />
          <StatCard label={t("agency.arr")} value={revenue.arr} />
          <StatCard label={t("agency.activeTenants")} value={revenue.activeSubscriptions} />
          <StatCard label={t("agency.churn")} value={`${revenue.churnRate}%`} />
        </div>
      ) : null}

      <div className="mt-8 rounded-2xl border border-restro-border-green p-6">
        <h4 className="text-lg font-medium text-restro-text">{t("agency.create")}</h4>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <input
            type="text"
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            placeholder={t("agency.name")}
            className="rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />
          <input
            type="email"
            value={form.email}
            onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
            placeholder={t("agency.email")}
            className="rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />
          <input
            type="number"
            min={0}
            max={100}
            value={form.commissionPercent}
            onChange={(event) =>
              setForm((current) => ({ ...current, commissionPercent: event.target.value }))
            }
            placeholder={t("agency.commission")}
            className="rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
          />
        </div>
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="mt-4 rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
        >
          {t("agency.create")}
        </button>
      </div>

      <h4 className="mt-8 text-lg font-medium text-restro-text">{t("agency.tenants")}</h4>

      {!agents.length ? (
        <EmptyState message={t("agency.empty")} icon={IconBriefcase} />
      ) : (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-restro-border-green">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-restro-border-green text-restro-gray">
              <tr>
                <th className="px-4 py-3 font-medium">{t("agency.name")}</th>
                <th className="px-4 py-3 font-medium">{t("agency.email")}</th>
                <th className="px-4 py-3 font-medium">{t("agency.tenants")}</th>
                <th className="px-4 py-3 font-medium">{t("agency.commission")}</th>
                <th className="px-4 py-3 font-medium">{t("agency.status")}</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => (
                <tr
                  key={agent.id}
                  onClick={() => setSelected(agent.id)}
                  className={`cursor-pointer border-b border-restro-border-green/40 ${
                    selected === agent.id ? "bg-restro-button-hover" : ""
                  }`}
                >
                  <td className="px-4 py-2 text-restro-text">{agent.name}</td>
                  <td className="px-4 py-2 text-restro-gray">{agent.email}</td>
                  <td className="px-4 py-2 text-restro-gray">{agent.tenant_count}</td>
                  <td className="px-4 py-2 text-restro-gray">{agent.commission_percent}%</td>
                  <td className="px-4 py-2 text-restro-gray">
                    {agent.status === "active" ? t("agency.active") : t("agency.inactive")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dashboard ? (
        <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <StatCard label={t("agency.tenants")} value={dashboard.tenantCount} />
          <StatCard label={t("agency.activeTenants")} value={dashboard.activeTenants} />
          <StatCard label={t("agency.churnedTenants")} value={dashboard.churnedTenants} />
          <StatCard label={t("agency.activation")} value={`${dashboard.activationRate}%`} />
          <StatCard label={t("agency.mrr")} value={dashboard.mrr} />
          <StatCard label={t("agency.arr")} value={dashboard.arr} />
          <StatCard label={t("agency.commissionEarned")} value={dashboard.commissionEarned} />
          <StatCard
            label={t("agency.mrr")}
            value={Object.entries(dashboard.mrrByCurrency || {})
              .map(([currency, amount]) => `${currency} ${formatBytes(amount)}`)
              .join(", ") || "0"}
          />
        </div>
      ) : null}
    </Page>
  );
}
