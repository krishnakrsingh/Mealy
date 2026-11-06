import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import Page from "../../../components/Page";
import "../../../i18n/features/workforce";
import {
  departmentsApi,
  errorMessage,
  useCostCenters,
  useDepartments,
  usePositions,
} from "./api";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  GhostButton,
  LoadingState,
  Modal,
  PrimaryButton,
  Table,
  inputClass,
} from "./ui";

const EMPTY_DEPARTMENT = { name: "", description: "", cost_center: "", is_active: true };
const EMPTY_POSITION = {
  name: "",
  department_id: "",
  default_hourly_rate: 0,
  is_active: true,
};
const EMPTY_COST_CENTER = { name: "", code: "", is_active: true };

export default function DepartmentsPage() {
  const { t } = useTranslation("workforce");

  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_DEPARTMENT);
  const [busy, setBusy] = useState(false);

  const {
    data: departments,
    error: departmentsError,
    isLoading: departmentsLoading,
    mutate: mutateDepartments,
  } = useDepartments(true);
  const {
    data: positions,
    error: positionsError,
    isLoading: positionsLoading,
    mutate: mutatePositions,
  } = usePositions(true);
  const {
    data: costCenters,
    error: costCentersError,
    isLoading: costCentersLoading,
    mutate: mutateCostCenters,
  } = useCostCenters(true);

  const setField = (key) => (event) => {
    const { value, checked, type } = event.target;
    setForm((previous) => ({ ...previous, [key]: type === "checkbox" ? checked : value }));
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error(t("common.required"));
      return;
    }
    setBusy(true);
    try {
      toast.loading(t("common.loading"));
      if (modal.type === "department") {
        const payload = { ...form, cost_center: form.cost_center || null };
        if (modal.mode === "create") {
          await departmentsApi.create(payload);
          toast.success(t("departments.created"));
        } else {
          await departmentsApi.update(modal.row.id, payload);
          toast.success(t("departments.updated"));
        }
        await mutateDepartments();
      } else if (modal.type === "position") {
        const payload = {
          ...form,
          department_id: form.department_id ? Number(form.department_id) : null,
          default_hourly_rate: Number(form.default_hourly_rate || 0),
        };
        if (modal.mode === "create") {
          await departmentsApi.createPosition(payload);
          toast.success(t("departments.position_created"));
        } else {
          await departmentsApi.updatePosition(modal.row.id, payload);
          toast.success(t("departments.position_updated"));
        }
        await mutatePositions();
      } else {
        const payload = { ...form, code: form.code || null };
        if (modal.mode === "create") {
          await departmentsApi.createCostCenter(payload);
          toast.success(t("departments.cost_center_created"));
        } else {
          await departmentsApi.updateCostCenter(modal.row.id, payload);
          toast.success(t("departments.cost_center_updated"));
        }
        await mutateCostCenters();
      }
      toast.dismiss();
      setModal(null);
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (type, row) => {
    if (!window.confirm(t("common.confirm"))) return;
    try {
      toast.loading(t("common.loading"));
      if (type === "department") {
        await departmentsApi.remove(row.id);
        toast.dismiss();
        toast.success(t("departments.deleted"));
        await mutateDepartments();
      } else if (type === "position") {
        await departmentsApi.removePosition(row.id);
        toast.dismiss();
        toast.success(t("departments.position_deleted"));
        await mutatePositions();
      } else {
        await departmentsApi.removeCostCenter(row.id);
        toast.dismiss();
        toast.success(t("departments.cost_center_deleted"));
        await mutateCostCenters();
      }
    } catch (err) {
      toast.dismiss();
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  const openModal = (type, mode, row = null) => {
    if (type === "department") {
      setForm(
        row
          ? {
              name: row.name,
              description: row.description || "",
              cost_center: row.cost_center || "",
              is_active: !!row.is_active,
            }
          : EMPTY_DEPARTMENT
      );
    } else if (type === "position") {
      setForm(
        row
          ? {
              name: row.name,
              department_id: row.department_id || "",
              default_hourly_rate: row.default_hourly_rate || 0,
              is_active: !!row.is_active,
            }
          : EMPTY_POSITION
      );
    } else {
      setForm(
        row
          ? { name: row.name, code: row.code || "", is_active: !!row.is_active }
          : EMPTY_COST_CENTER
      );
    }
    setModal({ type, mode, row });
  };

  const isLoading = departmentsLoading || positionsLoading || costCentersLoading;
  const loadError = departmentsError || positionsError || costCentersError;

  return (
    <Page className="px-8 py-6">
      <div>
        <h3 className="text-3xl font-light text-restro-text">{t("departments.title")}</h3>
        <p className="mt-1 text-sm text-restro-gray">{t("departments.subtitle")}</p>
      </div>

      {isLoading ? (
        <LoadingState label={t("common.loading")} />
      ) : loadError ? (
        <ErrorState
          label={t("departments.load_error")}
          onRetry={() => {
            mutateDepartments();
            mutatePositions();
            mutateCostCenters();
          }}
        />
      ) : (
        <>
          <Card
            title={t("departments.title")}
            actions={
              <PrimaryButton onClick={() => openModal("department", "create")}>
                <IconPlus size={16} /> {t("common.add")}
              </PrimaryButton>
            }
          >
            <Table
              headers={[
                t("common.name"),
                t("common.description"),
                t("departments.cost_center"),
                t("departments.employees_count"),
                t("common.status"),
                t("common.actions"),
              ]}
              empty={
                departments.length ? null : <EmptyState label={t("departments.empty")} />
              }
            >
              {departments.map((department) => (
                <tr key={department.id}>
                  <td>{department.name}</td>
                  <td>{department.description || t("common.none")}</td>
                  <td>{department.cost_center || t("common.none")}</td>
                  <td>{department.employee_count ?? 0}</td>
                  <td>{department.is_active ? t("common.active") : t("common.inactive")}</td>
                  <td>
                    <div className="flex gap-1">
                      <GhostButton onClick={() => openModal("department", "edit", department)}>
                        {t("common.edit")}
                      </GhostButton>
                      <GhostButton
                        onClick={() => handleDelete("department", department)}
                      >
                        <IconTrash size={16} />
                      </GhostButton>
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card
            title={t("departments.positions_title")}
            actions={
              <PrimaryButton onClick={() => openModal("position", "create")}>
                <IconPlus size={16} /> {t("common.add")}
              </PrimaryButton>
            }
          >
            <Table
              headers={[
                t("common.name"),
                t("common.department"),
                t("departments.default_hourly_rate"),
                t("common.status"),
                t("common.actions"),
              ]}
              empty={
                positions.length ? null : <EmptyState label={t("departments.positions_empty")} />
              }
            >
              {positions.map((position) => (
                <tr key={position.id}>
                  <td>{position.name}</td>
                  <td>{position.department_name || t("common.none")}</td>
                  <td className="font-mono">{position.default_hourly_rate_formatted}</td>
                  <td>{position.is_active ? t("common.active") : t("common.inactive")}</td>
                  <td>
                    <div className="flex gap-1">
                      <GhostButton onClick={() => openModal("position", "edit", position)}>
                        {t("common.edit")}
                      </GhostButton>
                      <GhostButton onClick={() => handleDelete("position", position)}>
                        <IconTrash size={16} />
                      </GhostButton>
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card
            title={t("departments.cost_centers_title")}
            actions={
              <PrimaryButton onClick={() => openModal("cost_center", "create")}>
                <IconPlus size={16} /> {t("common.add")}
              </PrimaryButton>
            }
          >
            <Table
              headers={[t("common.name"), t("common.code"), t("common.status"), t("common.actions")]}
              empty={
                costCenters.length ? null : (
                  <EmptyState label={t("departments.cost_centers_empty")} />
                )
              }
            >
              {costCenters.map((costCenter) => (
                <tr key={costCenter.id}>
                  <td>{costCenter.name}</td>
                  <td>{costCenter.code || t("common.none")}</td>
                  <td>{costCenter.is_active ? t("common.active") : t("common.inactive")}</td>
                  <td>
                    <div className="flex gap-1">
                      <GhostButton
                        onClick={() => openModal("cost_center", "edit", costCenter)}
                      >
                        {t("common.edit")}
                      </GhostButton>
                      <GhostButton onClick={() => handleDelete("cost_center", costCenter)}>
                        <IconTrash size={16} />
                      </GhostButton>
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </>
      )}

      {modal ? (
        <Modal
          title={t("departments.title")}
          onClose={() => setModal(null)}
          footer={
            <>
              <GhostButton onClick={() => setModal(null)}>{t("common.cancel")}</GhostButton>
              <PrimaryButton disabled={busy} onClick={handleSave}>
                {t("common.save")}
              </PrimaryButton>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={t("common.name")}>
                <input className={inputClass} value={form.name} onChange={setField("name")} />
              </Field>
            </div>
            {modal.type === "department" ? (
              <>
                <Field label={t("common.description")}>
                  <input
                    className={inputClass}
                    value={form.description}
                    onChange={setField("description")}
                  />
                </Field>
                <Field label={t("departments.cost_center")}>
                  <input
                    className={inputClass}
                    value={form.cost_center}
                    onChange={setField("cost_center")}
                  />
                </Field>
              </>
            ) : null}
            {modal.type === "position" ? (
              <>
                <Field label={t("common.department")}>
                  <select
                    className={inputClass}
                    value={form.department_id}
                    onChange={setField("department_id")}
                  >
                    <option value="">{t("common.none")}</option>
                    {departments.map((department) => (
                      <option key={department.id} value={department.id}>
                        {department.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("departments.default_hourly_rate")}>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className={inputClass}
                    value={form.default_hourly_rate}
                    onChange={setField("default_hourly_rate")}
                  />
                </Field>
              </>
            ) : null}
            {modal.type === "cost_center" ? (
              <Field label={t("common.code")}>
                <input className={inputClass} value={form.code} onChange={setField("code")} />
              </Field>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </Page>
  );
}
