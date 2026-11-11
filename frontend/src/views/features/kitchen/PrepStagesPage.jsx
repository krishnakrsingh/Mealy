/**
 * Prep stages — reusable stage templates, their ordered stages and the stage
 * routes of dishes, plus the stage board of an active KOT ticket.
 */

import React, { useMemo, useState } from "react";
import {
  IconArrowDown,
  IconArrowUp,
  IconDeviceFloppy,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconStack2,
  IconTicket,
  IconTrash,
} from "@tabler/icons-react";
import Page from "../../../components/Page";
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  StatusBadge,
} from "../../../components/ui";
import { iconStroke } from "../../../config/config";
import { getUserDetailsInLocalStorage } from "../../../helpers/UserDetails";
import { hasPermission } from "../../../helpers/permissionHelper";
import { PERMISSIONS } from "../../../config/permissions";
import toast from "react-hot-toast";
import {
  advancePrepStageItem,
  createPrepStage,
  createPrepStageTemplate,
  deletePrepStage,
  setPrepStageRoute,
  skipPrepStageItem,
  updatePrepStage,
  updatePrepStageTemplate,
  useBatchPrepStages,
  useDishCatalogue,
  usePrepStageRoutes,
  usePrepStageTemplates,
  usePrepStages,
  useStations,
} from "./api";

const EMPTY_TEMPLATE = {
  name: "",
  code: "",
  description: "",
  is_active: true,
};

const EMPTY_STAGE = {
  id: null,
  name: "",
  code: "",
  warn_minutes: 0,
  color: "",
  sort_order: 0,
};

const stageError = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

export default function PrepStagesPage({ embedded = false }) {
  const {
    data: templates,
    error: templatesError,
    isLoading: templatesLoading,
    mutate: mutateTemplates,
  } = usePrepStageTemplates();
  const {
    data: stages,
    error: stagesError,
    isLoading: stagesLoading,
    mutate: mutateStages,
  } = usePrepStages();
  const {
    data: routes,
    error: routesError,
    isLoading: routesLoading,
    mutate: mutateRoutes,
  } = usePrepStageRoutes();
  const { data: dishCatalogue, isLoading: dishesLoading } = useDishCatalogue();
  const { data: stations } = useStations();

  const user = getUserDetailsInLocalStorage();
  const canSkipStage = hasPermission(user, [
    PERMISSIONS.KITCHEN_KOT_UPDATE,
    PERMISSIONS.KITCHEN_STATIONS_MANAGE,
  ]);

  const [templateModal, setTemplateModal] = useState(null);
  const [templateForm, setTemplateForm] = useState(EMPTY_TEMPLATE);
  const [templateBusy, setTemplateBusy] = useState(false);

  const [stageTemplate, setStageTemplate] = useState(null);
  const [stageForm, setStageForm] = useState(EMPTY_STAGE);
  const [stageBusy, setStageBusy] = useState(false);

  const [routeForm, setRouteForm] = useState({
    station_id: "",
    menu_item_id: "",
    template_id: "",
  });
  const [routeBusy, setRouteBusy] = useState(false);

  const [batchInput, setBatchInput] = useState("");
  const [batchId, setBatchId] = useState(null);
  const {
    data: batchStages,
    error: batchError,
    isLoading: batchLoading,
    mutate: mutateBatch,
  } = useBatchPrepStages(batchId);
  const [ticketBusy, setTicketBusy] = useState(null);

  const stagesByTemplate = useMemo(() => {
    const map = new Map();
    for (const stage of stages) {
      if (Number(stage.is_active) === 0) continue;
      const key = Number(stage.template_id);
      if (!Number.isFinite(key)) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(stage);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
    }
    return map;
  }, [stages]);

  const stageList = stageTemplate
    ? stagesByTemplate.get(Number(stageTemplate.id)) || []
    : [];

  const routeGroups = useMemo(() => {
    const map = new Map();
    for (const row of routes) {
      const key = `${row.station_id ?? "all"}:${row.menu_item_id ?? "all"}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          station_id: row.station_id,
          menu_item_id: row.menu_item_id,
          station_name: row.station_name,
          dish: row.menu_item_title,
          stages: [],
        });
      }
      map.get(key).stages.push(row);
    }
    return [...map.values()].map((group) => ({
      ...group,
      stages: [...group.stages].sort(
        (a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)
      ),
    }));
  }, [routes]);

  const templateForStages = (group) => {
    const ids = group.stages.map((row) => Number(row.prep_stage_id));
    const match = templates.find((template) => {
      const list = (stagesByTemplate.get(Number(template.id)) || []).map((stage) =>
        Number(stage.id)
      );
      return (
        list.length === ids.length && list.every((id, index) => id === ids[index])
      );
    });
    return match?.name || null;
  };

  const ticketItems = useMemo(() => {
    const map = new Map();
    for (const row of batchStages) {
      const key = Number(row.batch_item_id);
      if (!map.has(key)) {
        map.set(key, {
          batch_item_id: row.batch_item_id,
          batch_id: row.batch_id,
          order_item_id: row.order_item_id,
          stages: [],
        });
      }
      map.get(key).stages.push(row);
    }
    return [...map.values()].map((item) => {
      const sorted = [...item.stages].sort(
        (a, b) =>
          (Number(a.stage_sort_order) || 0) - (Number(b.stage_sort_order) || 0)
      );
      return {
        ...item,
        stages: sorted,
        active: sorted.find((stage) => stage.status === "active") || null,
      };
    });
  }, [batchStages]);

  const openCreateTemplate = () => {
    setTemplateForm(EMPTY_TEMPLATE);
    setTemplateModal({ mode: "create" });
  };

  const openEditTemplate = (template) => {
    setTemplateForm({
      name: template.name || "",
      code: template.code || "",
      description: template.description || "",
      is_active: Number(template.is_active) !== 0,
    });
    setTemplateModal({ mode: "edit", template });
  };

  const saveTemplate = async () => {
    if (!templateForm.name.trim() || !templateForm.code.trim()) {
      toast.error("Template name and code are required");
      return;
    }
    const payload = {
      name: templateForm.name.trim(),
      description: templateForm.description.trim() || null,
      is_active: Boolean(templateForm.is_active),
    };
    if (templateModal?.mode === "create") {
      payload.code = templateForm.code.trim().toUpperCase();
    }
    setTemplateBusy(true);
    try {
      if (templateModal?.mode === "edit") {
        await updatePrepStageTemplate(templateModal.template.id, payload);
      } else {
        await createPrepStageTemplate(payload);
      }
      toast.success("Stage template saved");
      setTemplateModal(null);
      await Promise.all([mutateTemplates(), mutateStages()]);
    } catch (error) {
      toast.error(stageError(error, "Could not save the stage template"));
    } finally {
      setTemplateBusy(false);
    }
  };

  const openStageEditor = (template) => {
    setStageTemplate(template);
    setStageForm(EMPTY_STAGE);
  };

  const saveStage = async () => {
    if (!stageTemplate) return;
    if (!stageForm.name.trim() || !stageForm.code.trim()) {
      toast.error("Stage name and code are required");
      return;
    }
    setStageBusy(true);
    try {
      if (stageForm.id) {
        await updatePrepStage(stageForm.id, {
          name: stageForm.name.trim(),
          code: stageForm.code.trim().toUpperCase(),
          warn_minutes: Number(stageForm.warn_minutes) || 0,
          color: stageForm.color.trim() || null,
          sort_order: Number(stageForm.sort_order) || 0,
        });
      } else {
        await createPrepStage({
          template_id: Number(stageTemplate.id),
          name: stageForm.name.trim(),
          code: stageForm.code.trim().toUpperCase(),
          warn_minutes: Number(stageForm.warn_minutes) || 0,
          color: stageForm.color.trim() || null,
          sort_order: (stageList.length + 1) * 10,
          is_active: true,
        });
      }
      toast.success("Stage saved");
      setStageForm(EMPTY_STAGE);
      await mutateStages();
    } catch (error) {
      toast.error(stageError(error, "Could not save the stage"));
    } finally {
      setStageBusy(false);
    }
  };

  const moveStage = async (stage, direction) => {
    const ordered = [...stageList];
    const index = ordered.findIndex((entry) => Number(entry.id) === Number(stage.id));
    const target = index + direction;
    if (index === -1 || target < 0 || target >= ordered.length) return;
    const [moved] = ordered.splice(index, 1);
    ordered.splice(target, 0, moved);
    setStageBusy(true);
    try {
      await Promise.all(
        ordered.map((entry, position) =>
          updatePrepStage(entry.id, { sort_order: (position + 1) * 10 })
        )
      );
      await mutateStages();
    } catch (error) {
      toast.error(stageError(error, "Could not reorder the stages"));
    } finally {
      setStageBusy(false);
    }
  };

  const removeStage = async (stage) => {
    if (!window.confirm(`Remove the stage "${stage.name}" from this template?`)) return;
    setStageBusy(true);
    try {
      await deletePrepStage(stage.id);
      toast.success("Stage removed");
      if (Number(stageForm.id) === Number(stage.id)) setStageForm(EMPTY_STAGE);
      await mutateStages();
    } catch (error) {
      toast.error(stageError(error, "Could not remove the stage"));
    } finally {
      setStageBusy(false);
    }
  };

  const assignRoute = async () => {
    if (!routeForm.station_id) {
      toast.error("Pick a station first");
      return;
    }
    if (!routeForm.menu_item_id) {
      toast.error("Pick a dish first");
      return;
    }
    if (!routeForm.template_id) {
      toast.error("Pick a stage template first");
      return;
    }
    const templateStages = (
      stagesByTemplate.get(Number(routeForm.template_id)) || []
    ).map((stage) => Number(stage.id));
    if (!templateStages.length) {
      toast.error("This template has no active stages yet");
      return;
    }
    setRouteBusy(true);
    try {
      await setPrepStageRoute({
        station_id: Number(routeForm.station_id),
        menu_item_id: Number(routeForm.menu_item_id),
        stage_ids: templateStages,
      });
      toast.success("Dish stage route saved");
      setRouteForm({ station_id: "", menu_item_id: "", template_id: "" });
      await mutateRoutes();
    } catch (error) {
      toast.error(stageError(error, "Could not save the dish route"));
    } finally {
      setRouteBusy(false);
    }
  };

  const clearRoute = async (group) => {
    if (!window.confirm("Remove this stage route?")) return;
    try {
      await setPrepStageRoute({
        station_id: group.station_id ?? undefined,
        menu_item_id: group.menu_item_id ?? undefined,
        stage_ids: [],
      });
      toast.success("Stage route removed");
      await mutateRoutes();
    } catch (error) {
      toast.error(stageError(error, "Could not remove the stage route"));
    }
  };

  const loadTicket = () => {
    const id = Number(batchInput);
    if (!Number.isInteger(id) || id < 1) {
      toast.error("Enter a valid KOT batch number");
      return;
    }
    setBatchId(id);
  };

  const runTicketAction = async (item, skip) => {
    const id = item.batch_id ?? batchId;
    setTicketBusy(item.batch_item_id);
    try {
      if (skip) {
        await skipPrepStageItem(id, item.batch_item_id);
      } else {
        await advancePrepStageItem(id, item.batch_item_id);
      }
      toast.success(skip ? "Stage skipped" : "Stage advanced");
      await mutateBatch();
    } catch (error) {
      toast.error(stageError(error, "Could not update the ticket stage"));
    } finally {
      setTicketBusy(null);
    }
  };

  const templateColumns = [
    {
      key: "name",
      header: "Template",
      sortable: true,
      render: (template) => (
        <div className="flex items-center gap-2">
          <IconStack2 size={16} stroke={iconStroke} aria-hidden="true" />
          <div>
            <p className="font-semibold text-foreground">{template.name}</p>
            <p className="text-xs text-restro-text">{template.code}</p>
          </div>
        </div>
      ),
    },
    {
      key: "description",
      header: "Description",
      sortable: false,
      render: (template) => (
        <span className="text-sm text-restro-text">{template.description || "—"}</span>
      ),
    },
    {
      key: "stages",
      header: "Stages",
      sortable: false,
      render: (template) => (
        <span className="tabular-nums text-sm">
          {(stagesByTemplate.get(Number(template.id)) || []).length}
        </span>
      ),
    },
    {
      key: "is_active",
      header: "Status",
      sortable: false,
      render: (template) => (
        <StatusBadge
          domain="generic"
          status={Number(template.is_active) === 0 ? "inactive" : "active"}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (template) => (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openStageEditor(template)}
            className="rounded-lg border border-restro-border-green px-2 py-1 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            Edit stages
          </button>
          <button
            type="button"
            onClick={() => openEditTemplate(template)}
            aria-label={`Edit ${template.name}`}
            className="rounded-lg p-1.5 text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
          >
            <IconPencil size={16} stroke={iconStroke} aria-hidden="true" />
          </button>
        </div>
      ),
    },
  ];

  const routeColumns = [
    {
      key: "dish",
      header: "Dish",
      sortable: true,
      render: (group) => (
        <div>
          <p className="font-semibold text-foreground">
            {group.dish || "Every dish (tenant route)"}
          </p>
          <p className="text-xs text-restro-text">
            {group.station_name || "Any station"}
          </p>
        </div>
      ),
    },
    {
      key: "template",
      header: "Template",
      sortable: false,
      render: (group) => (
        <span className="text-sm text-restro-text">
          {templateForStages(group) || "Custom stage sequence"}
        </span>
      ),
    },
    {
      key: "stages",
      header: "Stage order",
      sortable: false,
      render: (group) => (
        <div className="flex flex-wrap items-center gap-1">
          {group.stages.map((stage, index) => (
            <React.Fragment key={stage.id}>
              {index > 0 ? <span className="text-restro-text">→</span> : null}
              <span className="rounded-md bg-restro-gray px-1.5 py-0.5 text-xs text-restro-text">
                {stage.stage_name}
              </span>
            </React.Fragment>
          ))}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      sortable: false,
      render: (group) => (
        <button
          type="button"
          onClick={() => clearRoute(group)}
          aria-label="Remove stage route"
          className="rounded-lg p-1.5 text-restro-red transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
        >
          <IconTrash size={16} stroke={iconStroke} aria-hidden="true" />
        </button>
      ),
    },
  ];

  const body = (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            Prep stages
          </h1>
          <p className="mt-1 text-sm text-restro-text">
            Build stage templates and route each dish through the right preparation order.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateTemplate}
          className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
        >
          <IconPlus size={18} stroke={iconStroke} aria-hidden="true" />
          New template
        </button>
      </div>

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-bold text-foreground">Stage templates</h2>
        {templatesLoading ? (
          <LoadingState label="Loading stage templates…" />
        ) : templatesError ? (
          <ErrorState
            title="Could not load stage templates"
            description={templatesError?.response?.data?.message || null}
            onRetry={mutateTemplates}
          />
        ) : (
          <DataTable
            columns={templateColumns}
            rows={templates}
            rowKey="id"
            searchable={false}
            pageSize={10}
            emptyTitle="No stage templates yet"
            emptyDescription="Create a template such as “Bar: pour → garnish → serve”."
            emptyAction={
              <button
                type="button"
                onClick={openCreateTemplate}
                className="rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white"
              >
                New template
              </button>
            }
          />
        )}
      </section>

      <section className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-restro-border-green p-4">
          <h2 className="text-lg font-bold text-foreground">Dish stage routes</h2>
          <p className="mt-1 text-sm text-restro-text">
            Apply a template to a dish at a station. The stages are copied into the
            route in their template order.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground sm:col-span-2">
              Station
              <select
                value={routeForm.station_id}
                onChange={(event) =>
                  setRouteForm({ ...routeForm, station_id: event.target.value })
                }
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <option value="">Pick a station</option>
                {(Array.isArray(stations) ? stations : []).map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Dish
              <select
                value={routeForm.menu_item_id}
                onChange={(event) =>
                  setRouteForm({ ...routeForm, menu_item_id: event.target.value })
                }
                disabled={dishesLoading}
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <option value="">{dishesLoading ? "Loading dishes…" : "Pick a dish"}</option>
                {dishCatalogue.map((dish) => (
                  <option key={dish.id} value={dish.id}>
                    {dish.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Stage template
              <select
                value={routeForm.template_id}
                onChange={(event) =>
                  setRouteForm({ ...routeForm, template_id: event.target.value })
                }
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <option value="">Pick a template</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name} · {(stagesByTemplate.get(Number(template.id)) || []).length}{" "}
                    stages
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={assignRoute}
            disabled={routeBusy}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover disabled:opacity-50"
          >
            <IconDeviceFloppy size={16} stroke={iconStroke} aria-hidden="true" />
            Save route
          </button>
        </div>

        <div className="rounded-2xl border border-restro-border-green p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-foreground">Active KOT item stages</h2>
              <p className="mt-1 text-sm text-restro-text">
                Load a batch to advance or skip the stage of each ticket item.
              </p>
            </div>
            <IconTicket size={20} stroke={iconStroke} className="text-restro-text" aria-hidden="true" />
          </div>
          <div className="mt-3 flex items-center gap-2">
            <input
              type="number"
              min="1"
              value={batchInput}
              onChange={(event) => setBatchInput(event.target.value)}
              placeholder="KOT batch number"
              className="w-full rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
            <button
              type="button"
              onClick={loadTicket}
              className="inline-flex items-center gap-2 rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
            >
              <IconRefresh size={16} stroke={iconStroke} aria-hidden="true" />
              Load
            </button>
          </div>

          <div className="mt-4">
            {!batchId ? (
              <EmptyState
                title="No ticket loaded"
                description="Enter a KOT batch number to see its stage progress."
              />
            ) : batchLoading ? (
              <LoadingState label="Loading ticket stages…" compact />
            ) : batchError ? (
              <ErrorState
                title="Could not load the ticket"
                description={batchError?.response?.data?.message || null}
                onRetry={mutateBatch}
              />
            ) : ticketItems.length === 0 ? (
              <EmptyState
                title="No stages on this ticket"
                description="The station of this ticket may not have a stage route."
              />
            ) : (
              <div className="flex flex-col gap-3">
                {ticketItems.map((item) => (
                  <div
                    key={item.batch_item_id}
                    className="rounded-xl border border-restro-border-green px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-foreground">
                        Item #{item.batch_item_id}
                        {item.order_item_id ? ` · order item ${item.order_item_id}` : ""}
                      </p>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => runTicketAction(item, false)}
                          disabled={!item.active || ticketBusy === item.batch_item_id}
                          className="rounded-lg border border-restro-border-green px-2 py-1 text-xs font-semibold text-restro-text transition hover:bg-restro-button-hover disabled:opacity-40"
                        >
                          Advance
                        </button>
                        {canSkipStage ? (
                          <button
                            type="button"
                            onClick={() => runTicketAction(item, true)}
                            disabled={!item.active || ticketBusy === item.batch_item_id}
                            className="rounded-lg border border-amber-300 px-2 py-1 text-xs font-semibold text-amber-700 transition hover:bg-amber-50 disabled:opacity-40 dark:text-amber-400"
                          >
                            Skip stage
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {item.stages.map((stage) => (
                        <StatusBadge
                          key={stage.id}
                          domain="generic"
                          status={
                            stage.status === "active"
                              ? "open"
                              : stage.status === "done"
                                ? "success"
                                : stage.status === "skipped"
                                  ? "warning"
                                  : "pending"
                          }
                          label={stage.stage_name}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-foreground">Saved stage routes</h2>
        <DataTable
          columns={routeColumns}
          rows={routeGroups}
          rowKey="key"
          loading={routesLoading}
          error={routesError}
          onRetry={mutateRoutes}
          searchable={false}
          pageSize={10}
          emptyTitle="No stage routes yet"
          emptyDescription="Pick a dish and a template above to create the first route."
        />
      </section>

      <Modal
        open={Boolean(templateModal)}
        onClose={() => setTemplateModal(null)}
        title={templateModal?.mode === "edit" ? "Edit stage template" : "New stage template"}
      >
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            Name
            <input
              type="text"
              value={templateForm.name}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, name: event.target.value })
              }
              placeholder="Bar service"
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            Code
            <input
              type="text"
              value={templateForm.code}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, code: event.target.value })
              }
              disabled={templateModal?.mode === "edit"}
              placeholder="BAR_SERVICE"
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green disabled:opacity-60"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
            Description
            <input
              type="text"
              value={templateForm.description}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, description: event.target.value })
              }
              placeholder="Pour, garnish, serve"
              className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={templateForm.is_active}
              onChange={(event) =>
                setTemplateForm({ ...templateForm, is_active: event.target.checked })
              }
              className="checkbox checkbox-sm"
            />
            Active
          </label>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setTemplateModal(null)}
            className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={saveTemplate}
            disabled={templateBusy}
            className="rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover disabled:opacity-50"
          >
            Save template
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(stageTemplate)}
        onClose={() => setStageTemplate(null)}
        title={stageTemplate ? `Stages — ${stageTemplate.name}` : "Stages"}
        size="lg"
      >
        {stagesLoading ? (
          <LoadingState label="Loading stages…" compact />
        ) : stagesError ? (
          <ErrorState
            title="Could not load stages"
            description={stagesError?.response?.data?.message || null}
            onRetry={mutateStages}
          />
        ) : stageList.length === 0 ? (
          <EmptyState
            title="No stages in this template"
            description="Add the first stage below."
          />
        ) : (
          <div className="flex flex-col gap-2">
            {stageList.map((stage, index) => (
              <div
                key={stage.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-restro-border-green px-3 py-2"
              >
                <div>
                  <p className="font-semibold text-foreground">{stage.name}</p>
                  <p className="text-xs text-restro-text">
                    {stage.code}
                    {stage.warn_minutes ? ` · ${stage.warn_minutes} min` : ""}
                    {stage.color ? ` · ${stage.color}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveStage(stage, -1)}
                    disabled={index === 0 || stageBusy}
                    aria-label={`Move ${stage.name} up`}
                    className="rounded-lg p-1.5 text-restro-text transition hover:bg-restro-button-hover disabled:opacity-30"
                  >
                    <IconArrowUp size={16} stroke={iconStroke} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveStage(stage, 1)}
                    disabled={index === stageList.length - 1 || stageBusy}
                    aria-label={`Move ${stage.name} down`}
                    className="rounded-lg p-1.5 text-restro-text transition hover:bg-restro-button-hover disabled:opacity-30"
                  >
                    <IconArrowDown size={16} stroke={iconStroke} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStageForm({
                        id: stage.id,
                        name: stage.name || "",
                        code: stage.code || "",
                        warn_minutes: stage.warn_minutes || 0,
                        color: stage.color || "",
                        sort_order: stage.sort_order || 0,
                      })
                    }
                    aria-label={`Edit ${stage.name}`}
                    className="rounded-lg p-1.5 text-restro-text transition hover:bg-restro-button-hover"
                  >
                    <IconPencil size={16} stroke={iconStroke} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeStage(stage)}
                    aria-label={`Remove ${stage.name}`}
                    className="rounded-lg p-1.5 text-restro-red transition hover:bg-restro-button-hover"
                  >
                    <IconTrash size={16} stroke={iconStroke} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 rounded-2xl border border-restro-border-green p-3">
          <p className="text-sm font-bold text-foreground">
            {stageForm.id ? "Edit stage" : "Add a stage"}
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Stage name
              <input
                type="text"
                value={stageForm.name}
                onChange={(event) =>
                  setStageForm({ ...stageForm, name: event.target.value })
                }
                placeholder="Grill"
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Code
              <input
                type="text"
                value={stageForm.code}
                onChange={(event) =>
                  setStageForm({ ...stageForm, code: event.target.value })
                }
                placeholder="GRILL"
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Duration (minutes)
              <input
                type="number"
                min="0"
                max="1440"
                value={stageForm.warn_minutes}
                onChange={(event) =>
                  setStageForm({ ...stageForm, warn_minutes: event.target.value })
                }
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold text-foreground">
              Colour (optional)
              <input
                type="text"
                value={stageForm.color}
                onChange={(event) =>
                  setStageForm({ ...stageForm, color: event.target.value })
                }
                placeholder="#F59E0B"
                className="rounded-xl border border-restro-border-green bg-background px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={saveStage}
              disabled={stageBusy}
              className="inline-flex items-center gap-2 rounded-xl bg-restro-green px-4 py-2 text-sm font-bold text-white transition hover:bg-restro-green-button-hover disabled:opacity-50"
            >
              <IconDeviceFloppy size={16} stroke={iconStroke} aria-hidden="true" />
              {stageForm.id ? "Save stage" : "Add stage"}
            </button>
            {stageForm.id ? (
              <button
                type="button"
                onClick={() => setStageForm(EMPTY_STAGE)}
                className="rounded-xl border border-restro-border-green px-4 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover"
              >
                Cancel edit
              </button>
            ) : null}
          </div>
        </div>
      </Modal>
    </>
  );

  if (embedded) return body;
  return <Page className="px-4 py-3">{body}</Page>;
}
