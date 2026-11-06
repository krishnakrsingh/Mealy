import React, { useState } from "react";
import Page from "../../../components/Page";
import { IconCopy, IconMail, IconPlus, IconTrash } from "@tabler/icons-react";
import { iconStroke, FRONTEND_DOMAIN } from "../../../config/config";
import toast from "react-hot-toast";
import { useCoreTranslation } from "../../../i18n/features/core";
import { createStaffInvite, revokeStaffInvite, useStaffInvites } from "./api";

const EMPTY_FORM = {
  email: "",
  name: "",
  role: "user",
  scopes: "",
  expires_in_hours: 72,
};

const STATUS_LABEL = {
  pending: "core.invites.pending",
  accepted: "core.invites.accepted",
  revoked: "core.invites.revokedStatus",
  expired: "core.invites.expired",
};

const STATUS_BADGE = {
  pending: "badge-info",
  accepted: "badge-success",
  revoked: "badge-error",
  expired: "badge-ghost",
};

export default function StaffInvitesPage() {
  const { t } = useCoreTranslation();
  const { data: invites, error, isLoading, mutate } = useStaffInvites();
  const [modal, setModal] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);

  const setField = (key) => (event) => {
    const { value } = event.target;
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const inviteLink = (token) => {
    const base = FRONTEND_DOMAIN || (typeof window !== "undefined" ? window.location.origin : "");
    return `${base}/staff-invite/${token}`;
  };

  const handleCreate = async () => {
    if (!form.email || !/^\S+@\S+\.\S+$/.test(form.email)) {
      toast.error(t("core.common.email"));
      return;
    }

    setBusy(true);
    try {
      toast.loading(t("core.common.pleaseWait"));
      await createStaffInvite({
        email: form.email,
        name: form.name || undefined,
        role: form.role,
        scopes: form.scopes
          ? String(form.scopes)
              .split(",")
              .map((scope) => scope.trim())
              .filter(Boolean)
          : [],
        expires_in_hours: Number(form.expires_in_hours) || 72,
      });
      toast.dismiss();
      toast.success(t("core.invites.created"));
      setForm(EMPTY_FORM);
      setModal(false);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (invite) => {
    if (!window.confirm(t("core.invites.revokeConfirm"))) return;
    try {
      toast.loading(t("core.common.pleaseWait"));
      await revokeStaffInvite(invite.id);
      toast.dismiss();
      toast.success(t("core.invites.revoked"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.dismiss();
      toast.error(err?.response?.data?.message || t("core.common.somethingWentWrong"));
    }
  };

  const handleCopy = async (token) => {
    const link = inviteLink(token);
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else {
        const field = document.createElement("textarea");
        field.value = link;
        document.body.appendChild(field);
        field.select();
        document.execCommand("copy");
        document.body.removeChild(field);
      }
      toast.success(t("core.invites.copied"));
    } catch (err) {
      console.error(err);
      toast.error(t("core.common.somethingWentWrong"));
    }
  };

  return (
    <Page className="px-8 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-light text-restro-text">{t("core.invites.title")}</h3>
          <p className="text-sm text-restro-gray mt-1">{t("core.invites.subtitle")}</p>
        </div>
        <button
          onClick={() => setModal(true)}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-3 py-2 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
        >
          <IconPlus size={22} stroke={iconStroke} /> {t("core.invites.add")}
        </button>
      </div>

      {isLoading ? (
        <div className="mt-10 flex items-center justify-center gap-3 text-restro-text">
          <span className="loading loading-spinner loading-md" />
          <span>{t("core.common.loading")}</span>
        </div>
      ) : error ? (
        <div className="mt-10 rounded-2xl border border-restro-border-green p-8 text-center">
          <p className="text-restro-text">{t("core.invites.error")}</p>
          <button
            onClick={() => mutate()}
            className="mt-4 text-sm rounded-lg border px-3 py-2 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover"
          >
            {t("core.common.reset")}
          </button>
        </div>
      ) : !invites?.length ? (
        <div className="mt-10 rounded-2xl border border-dashed border-restro-border-green p-12 text-center">
          <IconMail size={42} stroke={iconStroke} className="mx-auto text-restro-gray" />
          <p className="mt-4 text-restro-text">{t("core.invites.empty")}</p>
        </div>
      ) : (
        <div className="mt-8 overflow-x-auto w-full">
          <table className="table table-sm table-zebra border w-full border-restro-border-green">
            <thead>
              <tr>
                <th>{t("core.common.email")}</th>
                <th>{t("core.common.name")}</th>
                <th>{t("core.invites.role")}</th>
                <th>{t("core.invites.scopes")}</th>
                <th>{t("core.common.status")}</th>
                <th>{t("core.invites.expires")}</th>
                <th>{t("core.common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {invites.map((invite) => (
                <tr key={invite.id}>
                  <td>{invite.email}</td>
                  <td>{invite.name || "—"}</td>
                  <td>{invite.role}</td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {(invite.scopes || []).map((scope) => (
                        <span key={scope} className="badge badge-sm badge-outline">
                          {scope}
                        </span>
                      ))}
                      {!(invite.scopes || []).length ? "—" : null}
                    </div>
                  </td>
                  <td>
                    <span className={`badge badge-sm ${STATUS_BADGE[invite.status] || "badge-ghost"}`}>
                      {t(STATUS_LABEL[invite.status] || "core.common.none")}
                    </span>
                  </td>
                  <td>{invite.expires_at || "—"}</td>
                  <td className="flex items-center gap-2">
                    <button
                      title={t("core.invites.copy")}
                      onClick={() => handleCopy(invite.token)}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-restro-text hover:bg-restro-button-hover"
                    >
                      <IconCopy stroke={iconStroke} />
                    </button>
                    {invite.status === "pending" ? (
                      <button
                        title={t("core.invites.revoke")}
                        onClick={() => handleRevoke(invite)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-restro-red hover:bg-restro-button-hover"
                      >
                        <IconTrash stroke={iconStroke} />
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal ? (
        <dialog className="modal modal-open" open>
          <div className="modal-box border border-restro-border-green">
            <h3 className="font-bold text-lg text-restro-text">{t("core.invites.new")}</h3>

            <div className="my-4 flex flex-col gap-3">
              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="invite-email">
                  {t("core.common.email")}
                </label>
                <input
                  id="invite-email"
                  type="email"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.email}
                  onChange={setField("email")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="invite-name">
                  {t("core.common.name")}
                </label>
                <input
                  id="invite-name"
                  type="text"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.name}
                  onChange={setField("name")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="invite-role">
                  {t("core.invites.role")}
                </label>
                <select
                  id="invite-role"
                  className="select select-bordered select-sm w-full bg-transparent"
                  value={form.role}
                  onChange={setField("role")}
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="invite-scopes">
                  {t("core.invites.scopes")}
                </label>
                <input
                  id="invite-scopes"
                  type="text"
                  placeholder="POS,ORDERS"
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.scopes}
                  onChange={setField("scopes")}
                />
              </div>

              <div>
                <label className="mb-1 block text-gray-500 text-sm" htmlFor="invite-expiry">
                  {t("core.invites.expiryHours")}
                </label>
                <input
                  id="invite-expiry"
                  type="number"
                  min={1}
                  max={8760}
                  className="text-sm w-full rounded-lg px-4 py-2 border border-restro-border-green bg-transparent"
                  value={form.expires_in_hours}
                  onChange={setField("expires_in_hours")}
                />
              </div>
            </div>

            <div className="modal-action">
              <button
                type="button"
                onClick={() => setModal(false)}
                className="rounded-xl transition active:scale-95 border hover:shadow-lg px-4 py-3 text-gray-500 border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover text-restro-text"
              >
                {t("core.common.cancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreate}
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
