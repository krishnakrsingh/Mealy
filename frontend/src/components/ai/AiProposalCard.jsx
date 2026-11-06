import React, { useState } from "react";
import toast from "react-hot-toast";
import { IconCheck, IconLoader2, IconRobot, IconX } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { useAiTranslation } from "../../i18n/features/ai";
import {
  approveAiProposal,
  errorMessage,
  rejectAiProposal,
} from "../../views/features/ai/api";

/**
 * The proposal review card.
 *
 * The assistant may PROPOSE a change. Nothing is applied until a human
 * approves the card — the reject button changes nothing at all.
 */
export default function AiProposalCard({ proposal, onChange }) {
  const { t } = useAiTranslation();
  const [busy, setBusy] = useState(false);

  if (!proposal) return null;

  const approve = async () => {
    setBusy(true);
    try {
      await approveAiProposal(proposal.id);
      toast.success(t("ai.proposals.approved"));
      if (onChange) onChange(proposal, "approved");
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    setBusy(true);
    try {
      await rejectAiProposal(proposal.id);
      toast.success(t("ai.proposals.rejected"));
      if (onChange) onChange(proposal, "rejected");
    } catch (requestError) {
      toast.error(errorMessage(requestError, t("ai.common.error")));
    } finally {
      setBusy(false);
    }
  };

  const payload = proposal.payload || {};

  return (
    <article className="rounded-2xl border border-restro-border-green bg-background p-5 shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <IconRobot size={20} stroke={iconStroke} className="text-restro-green" />
          <div>
            <p className="text-xs uppercase tracking-wider text-restro-text">
              {proposal.operation}
            </p>
            <h3 className="font-bold text-foreground">{proposal.summary}</h3>
          </div>
        </div>
        <span className="rounded-full bg-restro-bg-gray px-2 py-0.5 text-[10px] font-bold uppercase text-restro-text">
          {String(proposal.status || "pending").replace(/_/g, " ")}
        </span>
      </header>

      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {Object.entries(payload).map(([key, value]) => (
          <div
            key={key}
            className="flex items-baseline justify-between gap-3 border-b border-restro-border-green/60 py-1.5"
          >
            <dt className="text-xs font-medium text-restro-text">{key}</dt>
            <dd className="text-sm font-semibold text-foreground">{String(value)}</dd>
          </div>
        ))}
      </dl>

      {proposal.status === "pending" && (
        <footer className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={approve}
            className="inline-flex items-center gap-2 rounded-lg bg-restro-green px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            {busy ? (
              <IconLoader2 className="animate-spin" size={16} stroke={iconStroke} />
            ) : (
              <IconCheck size={16} stroke={iconStroke} />
            )}
            {t("ai.proposals.approve")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={reject}
            className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-background px-3 py-2 text-sm font-semibold text-red-600 disabled:opacity-50"
          >
            <IconX size={16} stroke={iconStroke} />
            {t("ai.proposals.reject")}
          </button>
        </footer>
      )}
    </article>
  );
}
