import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import Page from "../../../components/Page";
import { IconRefresh, IconTrash, IconPrinter, IconRotateClockwise, IconPlus } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import { getUserDetailsInLocalStorage } from "../../../helpers/UserDetails";
import { hasPermission } from "../../../helpers/permissionHelper";
import { PERMISSIONS } from "../../../config/permissions";
import toast from "react-hot-toast";
import {
  cancelPrintJob,
  completeBrowserPrintJob,
  createPrintAgent,
  disablePrintAgent,
  pickBrowserPrintJobs,
  printJob,
  retryPrintJob,
  usePrintAgents,
  usePrintJobs,
} from "./kitchenApi";

const STATUS_FILTERS = ["", "queued", "printing", "failed", "completed"];

export default function PrintJobsPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState("");
  const { data: jobs, error, isLoading, mutate } = usePrintJobs({ status });
  const { data: agents, mutate: mutateAgents } = usePrintAgents();
  const [agentName, setAgentName] = useState("");
  const [issuedToken, setIssuedToken] = useState("");

  const user = getUserDetailsInLocalStorage();
  // Mirrors the backend `manageAuth` gate on the print-job/agent endpoints:
  // a read-only KITCHEN_VIEW / ORDERS_VIEW scope must not see the actions
  // that would return 403. The page itself stays visible for everyone who
  // can view the queue.
  const canManagePrint = hasPermission(user, [
    PERMISSIONS.KITCHEN_PRINT_MANAGE,
    PERMISSIONS.SETTINGS_PRINTING,
  ]);
  // Retry re-queues physical output and is separately gated server-side by
  // `orders.reprint` OR `kitchen.print.manage`.
  const canRetryPrint = hasPermission(user, [
    PERMISSIONS.ORDERS_REPRINT,
    PERMISSIONS.KITCHEN_PRINT_MANAGE,
  ]);

  if (isLoading) {
    return <Page className="px-8 py-6">{t("kitchen.loading_message")}</Page>;
  }

  if (error) {
    console.error(error);
    return <Page className="px-8 py-6">{t("kitchen.error_loading_orders")}</Page>;
  }

  const list = Array.isArray(jobs) ? jobs : [];

  const onPrint = async (jobId) => {
    try {
      const res = await printJob(jobId);
      toast.success(res?.data?.message || t("kitchen.print_jobs_page.print_now"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onRetry = async (jobId) => {
    try {
      await retryPrintJob(jobId);
      toast.success(t("kitchen.print_jobs_page.retry"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onCancel = async (jobId) => {
    try {
      await cancelPrintJob(jobId);
      toast.success(t("kitchen.print_jobs_page.cancel"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onCreateAgent = async () => {
    if (!agentName) {
      toast.error(t("kitchen.error_processing_request"));
      return;
    }
    try {
      const res = await createPrintAgent(agentName);
      setIssuedToken(res?.data?.data?.token || "");
      setAgentName("");
      toast.success(t("kitchen.print_jobs_page.agent_created"));
      await mutateAgents();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  const onDisableAgent = async (agentId) => {
    try {
      await disablePrintAgent(agentId);
      toast.success(t("kitchen.print_jobs_page.agent_disabled"));
      await mutateAgents();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  /**
   * Browser print fallback: pick the queued jobs, render them in a print
   * window and report the outcome back to the queue.
   */
  const onPrintBrowserQueue = async () => {
    try {
      const queued = await pickBrowserPrintJobs();
      if (!queued.length) {
        toast.success(t("kitchen.print_jobs_page.browser_queue_empty"));
        return;
      }
      for (const job of queued) {
        const lines = job.document?.lines || [];
        const win = window.open("", "_blank", "width=420,height=640");
        if (win) {
          // Sever the opener link so this privileged POS window cannot be
          // reached from the print window. Render the lines as a text node,
          // never as interpolated HTML, so server-controlled content can
          // never be interpreted as markup — removing the injection sink.
          win.opener = null;
          const doc = win.document;
          const pre = doc.createElement("pre");
          pre.style.fontFamily = "monospace";
          pre.style.fontSize = "12px";
          pre.style.padding = "8px";
          pre.appendChild(doc.createTextNode(lines.join("\n")));
          (doc.body || doc.documentElement).appendChild(pre);
          doc.close();
          win.focus();
          win.print();
        }
        await completeBrowserPrintJob(job.id, true, null);
      }
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("kitchen.error_processing_request"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-3xl font-light">{t("kitchen.print_jobs_page.title")}</h3>
          <p className="text-sm text-gray-500 mt-1">{t("kitchen.print_jobs_page.subtitle")}</p>
        </div>
        <button
          onClick={() => mutate()}
          className="btn btn-sm border border-restro-border-green bg-transparent"
        >
          <IconRefresh size={16} stroke={iconStroke} />
        </button>
      </div>

      {canManagePrint && (
        <div className="mt-4">
          <button
            onClick={onPrintBrowserQueue}
            className="btn btn-sm border border-restro-border-green bg-transparent"
          >
            <IconPrinter size={16} stroke={iconStroke} /> {t("kitchen.print_jobs_page.print_browser_queue")}
          </button>
          <p className="text-xs text-gray-500 mt-1">{t("kitchen.print_jobs_page.browser_hint")}</p>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {STATUS_FILTERS.map((value) => (
          <button
            key={value || "all"}
            onClick={() => setStatus(value)}
            className={`btn btn-xs ${
              status === value ? "btn-primary" : "border border-restro-border-green bg-transparent"
            }`}
          >
            {value ? t(`kitchen.print_jobs_page.${value}`) : t("kitchen.print_jobs_page.queued")}
          </button>
        ))}
      </div>

      {list.length === 0 && (
        <div className="mt-6 text-sm text-gray-500">{t("kitchen.print_jobs_page.no_jobs")}</div>
      )}

      <div className="mt-4 flex flex-col gap-3">
        {list.map((job) => (
          <div
            key={job.id}
            className="border border-restro-border-green rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <p className="font-bold flex items-center gap-2">
                #{job.id} · {job.job_type}
                <span
                  className={`badge badge-sm ${
                    job.status === "completed"
                      ? "badge-success"
                      : job.status === "failed"
                        ? "badge-error"
                        : job.status === "printing"
                          ? "badge-info"
                          : "badge-ghost"
                  }`}
                >
                  {t(`kitchen.print_jobs_page.${job.status}`)}
                </span>
              </p>
              <p className="text-xs text-gray-500">
                {t("kitchen.print_jobs_page.attempts")}: {job.attempts} · {job.paper_size}mm ·{" "}
                {job.copies} {t("kitchen.templates_page.copies")}
              </p>
              {job.last_error && (
                <p className="text-xs text-red-500">
                  {t("kitchen.print_jobs_page.last_error")}: {job.last_error}
                </p>
              )}
            </div>
            {(canManagePrint || canRetryPrint) && (
              <div className="flex items-center gap-2">
                {canManagePrint && (
                  <button
                    onClick={() => onPrint(job.id)}
                    className="btn btn-sm border border-restro-border-green bg-transparent"
                  >
                    <IconPrinter size={16} stroke={iconStroke} />
                  </button>
                )}
                {canRetryPrint && (
                  <button
                    onClick={() => onRetry(job.id)}
                    className="btn btn-sm border border-restro-border-green bg-transparent"
                  >
                    <IconRotateClockwise size={16} stroke={iconStroke} />
                  </button>
                )}
                {canManagePrint && (
                  <button
                    onClick={() => onCancel(job.id)}
                    className="btn btn-sm border border-red-400 text-red-500 bg-transparent"
                  >
                    <IconTrash size={16} stroke={iconStroke} />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* print agents */}
      <div className="mt-10">
        <h4 className="text-xl font-light">{t("kitchen.print_jobs_page.agents_title")}</h4>
        <p className="text-sm text-gray-500 mt-1">{t("kitchen.print_jobs_page.agents_subtitle")}</p>

        {canManagePrint && (
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="agentName" className="block mb-1 text-sm">
                {t("kitchen.print_jobs_page.agent_name")}
              </label>
              <input
                id="agentName"
                className="rounded-lg px-4 py-2 text-restro-text bg-restro-gray border border-restro-border-green"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
              />
            </div>
            <button
              onClick={onCreateAgent}
              className="text-white transition active:scale-95 rounded-xl px-4 py-2 bg-restro-green hover:bg-restro-green-button-hover"
            >
              <IconPlus size={18} stroke={iconStroke} /> {t("kitchen.print_jobs_page.create_agent")}
            </button>
          </div>
        )}

        {issuedToken && (
          <div className="mt-4 p-3 rounded-xl border border-amber-400 text-sm">
            <p className="font-bold">{t("kitchen.print_jobs_page.agent_token")}</p>
            <p className="text-xs text-gray-500">{t("kitchen.print_jobs_page.agent_token_hint")}</p>
            <code className="block mt-2 break-all">{issuedToken}</code>
          </div>
        )}

        <div className="mt-4 flex flex-col gap-2">
          {(agents || []).map((agent) => (
            <div
              key={agent.id}
              className="border border-restro-border-green rounded-xl px-4 py-2 flex items-center justify-between text-sm"
            >
              <div>
                <p className="font-bold">{agent.name}</p>
                <p className="text-xs text-gray-500">
                  {agent.token_prefix}… · {t("kitchen.print_jobs_page.last_heartbeat")}:{" "}
                  {agent.last_heartbeat_at || "-"} · {agent.status}
                </p>
              </div>
              {agent.status === "active" && canManagePrint && (
                <button
                  onClick={() => onDisableAgent(agent.id)}
                  className="btn btn-xs border border-red-400 text-red-500 bg-transparent"
                >
                  {t("kitchen.print_jobs_page.cancel")}
                </button>
              )}
            </div>
          ))}
          {(!agents || agents.length === 0) && (
            <div className="text-sm text-gray-500">{t("kitchen.print_jobs_page.no_agents")}</div>
          )}
        </div>
      </div>
    </Page>
  );
}
