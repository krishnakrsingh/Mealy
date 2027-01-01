import React, { useState } from "react";
import SectionTabs from "../../../components/ui/SectionTabs";
import { HUB_TABS } from "../../../config/hubTabs";
import Page from "../../../components/Page";
import toast from "react-hot-toast";
import { IconCheck, IconLoader2, IconRefresh, IconRobot, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { useAiTranslation } from "../../../i18n/features/ai";
import {
  approveAiProposal,
  errorMessage,
  rejectAiProposal,
  useAiProposals,
} from "./api";
import { Card, EmptyState, ErrorState, LoadingState, SimpleTable, StatusBadge } from "./ui";

export default function AiProposalsPage() {
  const { t } = useAiTranslation();
  const [status, setStatus] = useState("");
  const [busyId, setBusyId] = useState(null);
  const { proposals, error, isLoading, mutate } = useAiProposals({ status });

  const handleApprove = async (proposal) => {
    setBusyId(proposal.id);
    try {
      await approveAiProposal(proposal.id);
      toast.success(t("ai.proposals.approved"));
      await mutate();
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (proposal) => {
    setBusyId(proposal.id);
    try {
      await rejectAiProposal(proposal.id);
      toast.success(t("ai.proposals.rejected"));
      await mutate();
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Page className="px-8 py-6">
      <SectionTabs tabs={HUB_TABS.ai} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-mealy-text">{t("ai.proposals.title")}</h3>
          <p className="mt-1 text-sm text-mealy-gray">{t("ai.proposals.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="select select-bordered select-sm bg-transparent"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("ai.common.all")}</option>
            <option value="pending">{t("ai.proposals.pending")}</option>
            <option value="applied">{t("ai.proposals.applied")}</option>
            <option value="rejected">{t("ai.proposals.rejectedStatus")}</option>
            <option value="failed">{t("ai.proposals.failed")}</option>
          </select>
          <button
            type="button"
            onClick={() => mutate()}
            className="flex items-center gap-2 rounded-lg border border-mealy-border-green bg-mealy-bg-gray px-3 py-2 text-sm font-semibold text-mealy-text"
          >
            <IconRefresh size={16} stroke={iconStroke} />
            {t("ai.common.refresh")}
          </button>
        </div>
      </div>

      {isLoading ? (
        <LoadingState label={t("ai.common.loading")} />
      ) : error ? (
        <ErrorState message={t("ai.proposals.error")} onRetry={mutate} />
      ) : !proposals.length ? (
        <EmptyState message={t("ai.proposals.empty")} />
      ) : (
        <Card className="mt-6" title={t("ai.proposals.title")}>
          <SimpleTable
            columns={[
              { key: "operation", label: t("ai.proposals.operation") },
              { key: "summary", label: t("ai.proposals.summary") },
              {
                key: "status",
                label: t("ai.proposals.status"),
                render: (row) => <StatusBadge value={row.status} />,
              },
              { key: "created_by", label: t("ai.proposals.createdBy") },
              { key: "created_at", label: t("ai.proposals.createdAt") },
              {
                key: "actions",
                label: t("ai.common.actions"),
                render: (row) =>
                  row.status === "pending" ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleApprove(row)}
                        title={t("ai.proposals.approve")}
                        className="rounded-md border border-mealy-border-green p-1 text-mealy-green disabled:opacity-40"
                      >
                        {busyId === row.id ? (
                          <IconLoader2 className="animate-spin" size={14} stroke={iconStroke} />
                        ) : (
                          <IconCheck size={14} stroke={iconStroke} />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleReject(row)}
                        title={t("ai.proposals.reject")}
                        className="rounded-md border border-red-200 p-1 text-red-600 disabled:opacity-40"
                      >
                        <IconX size={14} stroke={iconStroke} />
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-mealy-gray">—</span>
                  ),
              },
            ]}
            rows={proposals}
            emptyMessage={t("ai.proposals.empty")}
          />
        </Card>
      )}

      <p className="mt-6 flex items-center gap-2 text-xs text-mealy-gray">
        <IconRobot size={14} stroke={iconStroke} />
        {t("ai.proposals.subtitle")}
      </p>
    </Page>
  );
}
