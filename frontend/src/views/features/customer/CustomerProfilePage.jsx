/**
 * The profile of a customer.
 */

import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { Field, StateBlock } from "./ui";
import {
  changePassword,
  clearSession,
  deleteAccount,
  logout,
  updateProfile,
  useAccount,
} from "./api";

export default function CustomerProfilePage() {
  const { t } = useCustomerTranslation();
  const { data: account, error, isLoading, mutate } = useAccount();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!account) return;
    setName(account.name || "");
    setEmail(account.email || "");
    setPhone(account.phone || "");
  }, [account]);

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await updateProfile({ name, email, phone });
      toast.success(t("customer.profile.saved"));
      await mutate();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || t("customer.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const change = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await changePassword({ current_password: currentPassword, password: newPassword });
      toast.success(t("customer.profile.changed"));
      clearSession();
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || t("customer.common.error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(t("customer.profile.delete_title"))) return;
    try {
      await deleteAccount();
      clearSession();
      toast.success(t("customer.profile.deleted"));
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || t("customer.common.error"));
    }
  };

  const signOut = async () => {
    try {
      // The session id comes from the signed-in token, so nothing else is sent.
      await logout({});
    } catch (err) {
      /* the local session is cleared anyway */
    }
    clearSession();
    toast.success(t("customer.common.sign_out"));
  };

  return (
    <div className="px-4 py-6 sm:px-8">
      <h1 className="text-2xl font-light text-restro-text">{t("customer.profile.title")}</h1>
      <p className="mt-1 text-sm text-restro-gray">{t("customer.profile.subtitle")}</p>

      <StateBlock
        isLoading={isLoading}
        error={error}
        onRetry={mutate}
        loadingText={t("customer.common.loading")}
        errorText={t("customer.common.loading_failed")}
      >
        <form className="mt-6 max-w-lg grid gap-4" onSubmit={save}>
          <Field id="profile-name" label={t("customer.profile.name")} value={name} onChange={setName} />
          <Field
            id="profile-email"
            label={t("customer.profile.email")}
            type="email"
            value={email}
            onChange={setEmail}
          />
          <Field id="profile-phone" label={t("customer.profile.phone")} value={phone} onChange={setPhone} />

          <button
            type="submit"
            disabled={busy}
            className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
          >
            {t("customer.profile.save")}
          </button>
        </form>

        <h2 className="mt-10 text-lg text-restro-text">{t("customer.profile.password_title")}</h2>
        <form className="mt-3 max-w-lg grid gap-4" onSubmit={change}>
          <Field
            id="profile-current-password"
            label={t("customer.profile.current_password")}
            type="password"
            value={currentPassword}
            onChange={setCurrentPassword}
          />
          <Field
            id="profile-new-password"
            label={t("customer.profile.new_password")}
            type="password"
            value={newPassword}
            onChange={setNewPassword}
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
          >
            {t("customer.profile.change")}
          </button>
        </form>

        <div className="mt-10 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={signOut}
            className="rounded-xl px-4 py-3 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
          >
            {t("customer.common.sign_out")}
          </button>
          <button
            type="button"
            onClick={remove}
            className="rounded-xl px-4 py-3 text-sm text-restro-red border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
          >
            {t("customer.profile.delete")}
          </button>
        </div>
      </StateBlock>
    </div>
  );
}
