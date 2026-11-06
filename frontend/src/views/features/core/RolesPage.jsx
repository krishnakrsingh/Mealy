import React, { useMemo, useState } from "react";
import Page from "../../../components/Page";
import {
  IconKey,
  IconPencil,
  IconPlus,
  IconShieldCheck,
  IconTrash,
  IconUserCheck,
} from "@tabler/icons-react";
import { iconStroke } from "../../../config/config";
import toast from "react-hot-toast";
import { useCoreTranslation } from "../../../i18n/features/core";
import {
  assignRole,
  createRole,
  deleteRole,
  removeRole,
  setRolePermissions,
  updateRole,
  usePermissionCatalogue,
  useRoles,
  useTenantUsers,
  useUserRoles,
} from "./api";

const EMPTY_FORM = { name: "", slug: "", description: "", level: 10 };

export default function RolesPage() {
  const { t } = useCoreTranslation();
  const { data: roles, error, isLoading, mutate } = useRoles();
  const { data: permissions, modules } = usePermissionCatalogue();
  const { data: users } = useTenantUsers();

  const [roleModal, setRoleModal] = useState(null); // { mode, role }
  const [form, setForm] = useState(EMPTY_FORM);
  const [permissionModal, setPermissionModal] = useState(null);
  const [selectedPermissions, setSelectedPermissions] = useState([]);
  const [assignment, setAssignment] = useState({ username: "", role_id: "" });
  const [inspect, setInspect] = useState(null);
  const { data: userRoles, isLoading: userRolesLoading, mutate: mutateUserRoles } =
    useUserRoles(inspect);
  const [busy, setBusy] = useState(false);

  const permissionsByModule = useMemo(() => {
    const grouped = {};
    for (const permission of permissions) {
      const key = permission.module || "other";
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(permission);
    }
    return grouped;
  }, [permissions]);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setRoleModal({ mode: "create", role: null });
  };

  const openEdit = (role) => {
    setForm({
      name: role.name || "",
      slug: role.slug || "",
      description: role.description || "",
      level: role.level ?? 10,
    });
    setRoleModal({ mode: "edit", role });
  };

  const openPermissions = (role) => {
    setSelectedPermissions(role.permission_codes || []);
    setPermissionModal(role);
  };

  const setField = (key) => (event) => {
    const { value } = event.target;
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const handleSaveRole = async () => {
    if (!form.name || form.name.trim().length < 2) {
      toast.error(t("core.roles.new"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("core.common.pleaseWait"));
      if (roleModal.mode === "create") {
        await createRole({
          name: form.name,
          slug: form.slug || undefined,
          description: form.description || undefined,
          level: Number(form.level) || 10,
          permissionCodes: [],
        });
        toast.dismiss();
        toast.success(t("core.common.created"));
      } else {
        await updateRole(roleModal.role.id, {
          name: form.name,
          description: form.description,
          level: Number(form.level) || 10,
        });
        toast.dismiss();
        toast.success(t("core.common.updated"));
      }
      await mutate();
      setRoleModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRole = async (role) => {
    if (!window.confirm(t("core.common.confirmDelete"))) return;
    try {
      toast.loading(t("core.common.pleaseWait"));
      await deleteRole(role.id);
      toast.dismiss();
      toast.success(t("core.common.deleted"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  const togglePermission = (code) => {
    setSelectedPermissions((previous) =>
      previous.includes(code)
        ? previous.filter((item) => item !== code)
        : [...previous, code]
    );
  };

  const handleSavePermissions = async () => {
    if (!permissionModal) return;
    setBusy(true);
    try {
      toast.loading(t("core.common.pleaseWait"));
      await setRolePermissions(permissionModal.id, selectedPermissions);
      toast.dismiss();
      toast.success(t("core.roles.permissionsSaved"));
      await mutate();
      setPermissionModal(null);
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const handleAssignRole = async () => {
    if (!assignment.username || !assignment.role_id) {
      toast.error(t("core.roles.selectRole"));
      return;
    }
    try {
      toast.loading(t("core.common.pleaseWait"));
      await assignRole(assignment.username, Number(assignment.role_id));
      toast.dismiss();
      toast.success(t("core.roles.roleAssigned"));
      setAssignment({ username: "", role_id: "" });
      if (inspect) await mutateUserRoles();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  const handleRemoveRole = async (username, roleId) => {
    try {
      toast.loading(t("core.common.pleaseWait"));
      await removeRole(username, roleId);
      toast.dismiss();
      toast.success(t("core.roles.roleRemoved"));
      await mutate();
      if (inspect) await mutateUserRoles();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("core.roles.title")}</h3>
          <p className="text-sm text-restro-gray mt-1">{t("core.roles.subtitle")}</p>
        </div>
        <button
          onClick={openCreate}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
        >
          <IconPlus size={22} stroke={iconStroke} /> {t("core.roles.add")}
        </button>
      </div>

      <div className="mt-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          {isLoading ? (
            <div className="flex items-center justify-center gap-3 py-10 text-restro-text">
              <span className="loading loading-spinner loading-md" />
              <span>{t("core.common.loading")}</span>
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-restro-border-green p-8 text-center">
              <p className="text-restro-text">{t("core.roles.error")}</p>
              <button
                onClick={() => mutate()}
                className="mt-4 text-sm rounded-lg border px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
              >
                {t("core.common.reset")}
              </button>
            </div>
          ) : !roles.length ? (
            <div className="rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
              <IconShieldCheck size={42} stroke={iconStroke} className="mx-auto text-restro-gray" />
              <p className="mt-4 text-restro-text">{t("core.roles.empty")}</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {roles.map((role) => (
                <div
                  key={role.id}
                  className="px-4 py-3 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-lg font-medium">{role.name}</p>
                        <span className="badge badge-sm">
                          {role.is_system ? t("core.roles.system") : t("core.roles.custom")}
                        </span>
                      </div>
                      <p className="text-xs text-restro-gray mt-1">
                        {role.slug} · {t("core.roles.level")} {role.level} ·{" "}
                        {t("core.roles.permissionCount", { count: role.permission_count || 0 })}
                      </p>
                      {role.description ? (
                        <p className="text-xs text-restro-gray mt-1">{role.description}</p>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        title={t("core.roles.permissions")}
                        onClick={() => openPermissions(role)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-restro-text hover:bg-restro-button-hover"
                      >
                        <IconKey stroke={iconStroke} />
                      </button>
                      <button
                        title={t("core.common.edit")}
                        onClick={() => openEdit(role)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-restro-text hover:bg-restro-button-hover"
                      >
                        <IconPencil stroke={iconStroke} />
                      </button>
                      {!role.is_system ? (
                        <button
                          title={t("core.common.delete")}
                          onClick={() => handleDeleteRole(role)}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-restro-red hover:bg-restro-button-hover"
                        >
                          <IconTrash stroke={iconStroke} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <div className="px-4 py-4 border rounded-2xl text-restro-text border-restro-border-green bg-restro-card-bg">
            <div className="flex items-center gap-2">
              <IconUserCheck size={20} stroke={iconStroke} />
              <p className="font-medium">{t("core.roles.assignToUser")}</p>
            </div>

            <div className="mt-3 flex flex-col gap-2">
              <select
                className="select select-bordered select-sm w-full bg-transparent"
                value={assignment.username}
                onChange={(e) => setAssignment((p) => ({ ...p, username: e.target.value }))}
              >
                <option value="">{t("core.roles.selectUser")}</option>
                {users.map((user) => (
                  <option key={user.username} value={user.username}>
                    {user.name || user.username}
                  </option>
                ))}
              </select>

              <select
                className="select select-bordered select-sm w-full bg-transparent"
                value={assignment.role_id}
                onChange={(e) => setAssignment((p) => ({ ...p, role_id: e.target.value }))}
              >
                <option value="">{t("core.roles.selectRole")}</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </select>

              <button
                onClick={handleAssignRole}
                className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
              >
                {t("core.roles.assign")}
              </button>
            </div>

            <div className="mt-4 border-t border-restro-border-green pt-3">
              <label className="mb-1 block text-gray-500 text-sm" htmlFor="role-inspect-user">
                {t("core.roles.heldRoles")}
              </label>
              <select
                id="role-inspect-user"
                className="select select-bordered select-sm w-full bg-transparent"
                value={inspect || ""}
                onChange={(e) => setInspect(e.target.value || null)}
              >
                <option value="">{t("core.roles.selectUser")}</option>
                {users.map((user) => (
                  <option key={user.username} value={user.username}>
                    {user.name || user.username}
                  </option>
                ))}
              </select>

              {userRolesLoading ? (
                <p className="mt-3 text-xs text-restro-gray">{t("core.common.loading")}</p>
              ) : userRoles ? (
                <div className="mt-3 flex flex-col gap-2">
                  {!userRoles.roles?.length ? (
                    <p className="text-xs text-restro-gray">{t("core.roles.noRoles")}</p>
                  ) : (
                    userRoles.roles.map((role) => (
                      <div
                        key={role.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span>{role.name}</span>
                        <button
                          onClick={() => handleRemoveRole(userRoles.username, role.id)}
                          className="text-restro-red"
                        >
                          {t("core.roles.revoke")}
                        </button>
                      </div>
                    ))
                  )}

                  <div>
                    <p className="text-xs uppercase text-restro-gray mt-3">
                      {t("core.roles.effectivePermissions")}
                    </p>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {(userRoles.effective_permissions || []).map((code) => (
                        <span key={code} className="badge badge-sm badge-outline">
                          {code}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {roleModal ? (
        <dialog className="modal modal-open" open>
          <div className="modal-box border border-restro-border-green">
            <h3 className="font-bold text-lg text-restro-text">
              {roleModal.mode === "create" ? t("core.roles.new") : t("core.roles.edit")}
            </h3>

            <div className="my-4 flex flex-col gap-3">
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="role-name">
                  {t("core.common.name")}
                </label>
                <input
                  id="role-name"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.name}
                  onChange={setField("name")}
                />
              </div>

              {roleModal.mode === "create" ? (
                <div>
                  <label className="mb-1 block text-gray-500 text-sm" htmlFor="role-slug">
                    {t("core.roles.slug")}
                  </label>
                  <input
                    id="role-slug"
                    type="text"
                    className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                    value={form.slug}
                    onChange={setField("slug")}
                  />
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="role-description">
                  {t("core.roles.description")}
                </label>
                <input
                  id="role-description"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.description}
                  onChange={setField("description")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="role-level">
                  {t("core.roles.level")}
                </label>
                <input
                  id="role-level"
                  type="number"
                  min={0}
                  max={1000}
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.level}
                  onChange={setField("level")}
                />
              </div>
            </div>

            <div className="modal-action">
              <button
                type="button"
                onClick={() => setRoleModal(null)}
                className="rounded-xl transition active:scale-95 border hover:shadow-lg px-4 py-3 text-gray-500 border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover text-restro-text"
              >
                {t("core.common.cancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveRole}
                className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
              >
                {t("core.common.save")}
              </button>
            </div>
          </div>
        </dialog>
      ) : null}

      {permissionModal ? (
        <dialog className="modal modal-open" open>
          <div className="modal-box max-w-3xl border border-restro-border-green">
            <h3 className="font-bold text-lg text-restro-text">
              {t("core.roles.choosePermissions")} — {permissionModal.name}
            </h3>

            <div className="mt-4 max-h-[50vh] overflow-y-auto flex flex-col gap-4">
              {(modules.length ? modules : Object.keys(permissionsByModule)).map((module) => (
                <div key={module}>
                  <p className="text-xs uppercase text-restro-gray mb-2">{module}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {(permissionsByModule[module] || []).map((permission) => (
                      <label
                        key={permission.code}
                        className="flex items-start gap-2 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          className="checkbox checkbox-xs mt-0.5"
                          checked={selectedPermissions.includes(permission.code)}
                          onChange={() => togglePermission(permission.code)}
                        />
                        <span>
                          {permission.code}
                          <span className="block text-[10px] text-restro-gray">
                            {permission.description}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="modal-action">
              <button
                type="button"
                onClick={() => setPermissionModal(null)}
                className="rounded-xl transition active:scale-95 border hover:shadow-lg px-4 py-3 text-gray-500 border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover text-restro-text"
              >
                {t("core.common.cancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSavePermissions}
                className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white ml-3 border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
              >
                {t("core.common.save")}
              </button>
            </div>
          </div>
        </dialog>
      ) : null}
    </Page>
  );
}
