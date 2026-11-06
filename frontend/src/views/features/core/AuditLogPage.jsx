import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import { IconHistory, IconRefresh, IconSearch } from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useCoreTranslation } from "../../../i18n/features/core";
import { useAuditFilters, useAuditLogs } from "./api";

const EMPTY_FILTERS = {
  action: "",
  entity: "",
  username: "",
  from: "",
  to: "",
  search: "",
};

export default function AuditLogPage() {
  const { t } = useCoreTranslation();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const perPage = 25;

  const { actions, entities, usernames } = useAuditFilters();
  const { data: rows, pagination, error, isLoading, mutate } = useAuditLogs({
    ...applied,
    page,
    perPage,
  });

  const totalPages = pagination?.totalPages || 1;
  const total = pagination?.total || 0;

  const setField = (key) => (event) => {
    const { value } = event.target;
    setFilters((previous) => ({ ...previous, [key]: value }));
  };

  const handleApply = (event) => {
    if (event) event.preventDefault();
    setPage(1);
    setApplied({ ...filters });
  };

  const handleReset = () => {
    setFilters(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  };

  const rowsView = useMemo(() => rows || [], [rows]);

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("core.audit.title")}</h3>
          <p className="text-sm text-restro-gray mt-1">{t("core.audit.subtitle")}</p>
        </div>
        <button
          onClick={() => mutate()}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
        >
          <IconRefresh stroke={iconStroke} /> {t("core.common.reset")}
        </button>
      </div>

      <form
        onSubmit={handleApply}
        className="mt-6 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label className="mb-1 block text-gray-500 text-sm" htmlFor="audit-action">
            {t("core.audit.action")}
          </label>
          <select
            id="audit-action"
            className="select select-bordered select-sm w-full bg-transparent"
            value={filters.action}
            onChange={setField("action")}
          >
            <option value="">{t("core.common.all")}</option>
            {actions.map((entry) => (
              <option key={entry.action} value={entry.action}>
                {entry.action}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-gray-500 text-sm" htmlFor="audit-entity">
            {t("core.audit.entity")}
          </label>
          <select
            id="audit-entity"
            className="select select-bordered select-sm w-full bg-transparent"
            value={filters.entity}
            onChange={setField("entity")}
          >
            <option value="">{t("core.common.all")}</option>
            {entities.map((entry) => (
              <option key={entry.entity} value={entry.entity}>
                {entry.entity}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-gray-500 text-sm" htmlFor="audit-username">
            {t("core.audit.username")}
          </label>
          <select
            id="audit-username"
            className="select select-bordered select-sm w-full bg-transparent"
            value={filters.username}
            onChange={setField("username")}
          >
            <option value="">{t("core.common.all")}</option>
            {usernames.map((username) => (
              <option key={username} value={username}>
                {username}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-gray-500 text-sm" htmlFor="audit-from">
            {t("core.audit.from")}
          </label>
          <input
            id="audit-from"
            type="date"
            className="input input-bordered input-sm w-full bg-transparent"
            value={filters.from}
            onChange={setField("from")}
          />
        </div>

        <div>
          <label className="mb-1 block text-gray-500 text-sm" htmlFor="audit-to">
            {t("core.audit.to")}
          </label>
          <input
            id="audit-to"
            type="date"
            className="input input-bordered input-sm w-full bg-transparent"
            value={filters.to}
            onChange={setField("to")}
          />
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            placeholder={t("core.audit.search")}
            className="input input-bordered input-sm w-full bg-transparent"
            value={filters.search}
            onChange={setField("search")}
          />
          <button
            type="submit"
            className="btn btn-sm text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
          >
            <IconSearch size={16} stroke={iconStroke} />
          </button>
        </div>
      </form>

      <div className="mt-4 flex items-center justify-between">
        <p className="text-xs text-restro-gray">{t("core.audit.results", { count: total })}</p>
        <button
          type="button"
          onClick={handleReset}
          className="text-xs text-restro-text underline underline-offset-2"
        >
          {t("core.common.reset")}
        </button>
      </div>

      {isLoading ? (
        <div className="mt-8 flex items-center justify-center gap-3 text-restro-text">
          <span className="loading loading-spinner loading-md" />
          <span>{t("core.common.loading")}</span>
        </div>
      ) : error ? (
        <div className="mt-8 rounded-2xl border border-restro-border-green p-8 text-center">
          <p className="text-restro-text">{t("core.audit.error")}</p>
          <button
            onClick={() => mutate()}
            className="mt-4 text-sm rounded-lg border px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            {t("core.common.reset")}
          </button>
        </div>
      ) : !rowsView.length ? (
        <div className="mt-8 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
          <IconHistory size={42} stroke={iconStroke} className="mx-auto text-restro-gray" />
          <p className="mt-4 text-restro-text">{t("core.audit.empty")}</p>
        </div>
      ) : (
        <>
          <div className="mt-4 overflow-x-auto w-full">
            <table className="table table-sm table-zebra border w-full border-restro-border-green">
              <thead>
                <tr>
                  <th>{t("core.audit.date")}</th>
                  <th>{t("core.audit.username")}</th>
                  <th>{t("core.audit.action")}</th>
                  <th>{t("core.audit.entity")}</th>
                  <th>{t("core.audit.entityId")}</th>
                  <th>{t("core.audit.summary")}</th>
                  <th>{t("core.audit.ip")}</th>
                </tr>
              </thead>
              <tbody>
                {rowsView.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap">{row.created_at}</td>
                    <td>{row.username || "—"}</td>
                    <td>
                      <span className="badge badge-sm badge-outline">{row.action}</span>
                    </td>
                    <td>{row.entity}</td>
                    <td>{row.entity_id || "—"}</td>
                    <td className="max-w-md truncate">{row.summary || "—"}</td>
                    <td>{row.ip_address || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="text-sm rounded-lg border px-3 py-1.5 text-restro-text bg-restro-gray border-restro-border-green disabled:opacity-40 hover:bg-restro-button-hover"
            >
              {t("core.common.previous")}
            </button>
            <span className="text-xs text-restro-gray">
              {t("core.common.page")} {page} {t("core.common.of")} {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              className="text-sm rounded-lg border px-3 py-1.5 text-restro-text bg-restro-gray border-restro-border-green disabled:opacity-40 hover:bg-restro-button-hover"
            >
              {t("core.common.next")}
            </button>
          </div>
        </>
      )}
    </Page>
  );
}
