import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { toast } from "react-hot-toast";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import { fetcher, formatMinor, errorMessage } from "./api";
import ApiClient from "../../../helpers/ApiClient";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  PrimaryButton,
  inputClass,
} from "./ui";

const GRID_FIELDS = ["file_size", "uploaded_at", "changed_at"];

/**
 * Staff contracts (4.19): contracts, immutable version history, signed
 * documents and the print view.
 */
export default function ContractsPage() {
  const { t } = useTranslation("workforce");

  const [employeeId, setEmployeeId] = useState("");
  const [kind, setKind] = useState("employment");
  const [paymentStructure, setPaymentStructure] = useState("");
  const [salary, setSalary] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyUpload, setBusyUpload] = useState(false);

  const [selected, setSelected] = useState(null);

  const { data, error, isLoading, mutate } = useSWR(`/contracts`, fetcher);
  const { data: detail, mutate: mutateDetail } = useSWR(
    selected ? `/contracts/${selected}` : null,
    fetcher
  );

  const rows = Array.isArray(data?.data) ? data.data : [];
  const detailData = detail?.data || null;

  const create = async () => {
    setBusy(true);
    try {
      await ApiClient.post("/contracts", {
        employee_id: Number(employeeId),
        kind,
        payment_structure: paymentStructure || null,
        salary: Number(salary || 0),
        start_date: startDate || null,
        end_date: endDate || null,
      });
      toast.success(t("contracts.created"));
      setEmployeeId("");
      setSalary("");
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const changeField = async (patch) => {
    try {
      const { data: result } = await ApiClient.put(`/contracts/${selected}`, patch);
      toast.success(t("contracts.changed", { version: result?.data?.version || "" }));
      mutateDetail();
      mutate();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const activate = async (contract) => {
    await changeField({ status: contract.status === "active" ? "expired" : "active" });
  };

  const uploadDocument = async (event) => {
    const file = event.target.files?.[0];
    if (!file || !selected) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("File too large (max 10 MB)");
      return;
    }
    setBusyUpload(true);
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await ApiClient.post(`/contracts/${selected}/documents`, {
        file_name: file.name,
        mime_type: file.type || "application/pdf",
        file_data: base64,
      });
      toast.success(t("contracts.uploaded"));
      mutateDetail();
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusyUpload(false);
      event.target.value = "";
    }
  };

  if (isLoading) return <Page><LoadingState label={t("common.loading")} /></Page>;
  if (error) {
    return (
      <Page>
        <ErrorState label={t("contracts.load_error")} onRetry={() => mutate()} />
      </Page>
    );
  }

  return (
    <Page>
      <div className="mb-6">
        <h3 className="text-2xl text-restro-text">{t("contracts.title")}</h3>
        <p className="text-sm text-gray-500">{t("contracts.subtitle")}</p>
      </div>

      <Card title={t("common.add")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("contracts.employee_id")}>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            />
          </Field>
          <Field label={t("contracts.kind")}>
            <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="employment">{t("contracts.kind_employment")}</option>
              <option value="nda">{t("contracts.kind_nda")}</option>
              <option value="consultancy">{t("contracts.kind_consultancy")}</option>
              <option value="other">{t("contracts.kind_other")}</option>
            </select>
          </Field>
          <Field label={t("contracts.payment_structure")}>
            <input className={inputClass} value={paymentStructure} onChange={(e) => setPaymentStructure(e.target.value)} />
          </Field>
          <Field label={t("contracts.salary")}>
            <input
              type="number"
              min="0"
              step="0.01"
              className={inputClass}
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
            />
          </Field>
          <Field label={t("contracts.start_date")}>
            <input type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label={t("contracts.end_date")}>
            <input type="date" className={inputClass} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
          <PrimaryButton type="button" disabled={busy || !employeeId} onClick={create}>
            {t("common.create")}
          </PrimaryButton>
        </div>
      </Card>

      <Card>
        {rows.length === 0 ? (
          <EmptyState label={t("contracts.empty")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>{t("contracts.employee_id")}</th>
                  <th>{t("common.name")}</th>
                  <th>{t("contracts.kind")}</th>
                  <th>{t("contracts.salary")}</th>
                  <th>{t("contracts.version")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((contract) => (
                  <tr key={contract.id}>
                    <td>{contract.employee_id}</td>
                    <td>{contract.employee_name}</td>
                    <td>{contract.kind}</td>
                    <td>{formatMinor(Math.round(Number(contract.salary || 0) * 100))}</td>
                    <td>v{contract.current_version}</td>
                    <td>
                      <span className="badge badge-sm badge-ghost">{contract.status}</span>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-2">
                        <GhostButton type="button" onClick={() => setSelected(contract.id)}>
                          {t("common.edit")}
                        </GhostButton>
                        <a
                          href={`/api/v1/contracts/${contract.id}/print?raw=1`}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-xl border border-restro-border-green bg-restro-card-bg px-2 py-1 text-xs text-restro-text hover:bg-restro-button-hover"
                        >
                          {t("contracts.print_new_tab")}
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected && detailData ? (
        <>
          <Card title={`${t("contracts.version")} v${detailData.current_version} — ${detailData.employee_name}`}>
            <div className="mb-4 flex flex-wrap gap-2">
              <GhostButton type="button" onClick={() => activate(detailData)}>
                {detailData.status === "active" ? t("common.edit") : t("common.apply")}
              </GhostButton>
              <label className="rounded-xl border border-restro-border-green bg-restro-card-bg px-3 py-2 text-sm text-restro-text hover:bg-restro-button-hover cursor-pointer">
                {busyUpload ? t("common.loading") : t("contracts.upload")}
                <input type="file" accept="application/pdf" hidden onChange={uploadDocument} disabled={busyUpload} />
              </label>
            </div>

            <h4 className="text-sm text-gray-500">{t("contracts.versions")}</h4>
            {(detailData.versions || []).length === 0 ? (
              <p className="text-sm text-gray-500">{t("contracts.versions_empty")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table table-sm w-full">
                  <thead>
                    <tr>
                      <th>{t("contracts.version")}</th>
                      <th>{t("common.status")}</th>
                      <th>{t("contracts.salary")}</th>
                      <th>{t("common.date")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(detailData.versions || []).map((version) => {
                      void GRID_FIELDS;
                      const snapshot = version.snapshot ? JSON.parse(version.snapshot) : null;
                      return (
                        <tr key={version.id}>
                          <td>v{version.version}</td>
                          <td>{snapshot?.status || "-"}</td>
                          <td>{snapshot != null ? Number(snapshot.salary || 0).toFixed(2) : "-"}</td>
                          <td>{String(version.created_at || "").slice(0, 19).replace("T", " ")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <h4 className="mt-4 text-sm text-gray-500">{t("contracts.documents")}</h4>
            {(detailData.documents || []).length === 0 ? (
              <p className="text-sm text-gray-500">{t("contracts.documents_empty")}</p>
            ) : (
              <ul className="mt-2">
                {(detailData.documents || []).map((document) => (
                  <li key={document.id} className="flex items-center gap-2 text-sm">
                    <a
                      href={`/api/v1/contracts/${selected}/documents/${document.id}/download`}
                      className="link link-hover text-restro-text"
                    >
                      {document.file_name}
                    </a>
                    <span className="text-gray-500">({Math.ceil(Number(document.file_size || 0) / 1024)} KB)</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      ) : null}
    </Page>
  );
}
