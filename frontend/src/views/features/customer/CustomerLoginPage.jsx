/**
 * Customer sign in.
 *
 * The customer session is a SEPARATE identity from the staff session: the
 * token is kept in its own storage key and sent in its own header.
 */

import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { Field } from "./ui";
import { login, readSession, writeSession } from "./api";

export default function CustomerLoginPage({ tenantId: tenantIdProp, onSignedIn }) {
  const { t } = useCustomerTranslation();
  const [searchParams] = useSearchParams();

  const tenantId = Number(tenantIdProp || searchParams.get("tenant") || readSession().tenantId) || null;

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!tenantId) {
      toast.error(t("customer.common.error"));
      return;
    }

    setBusy(true);
    try {
      const response = await login({ tenant_id: tenantId, identifier, password });
      const data = response.data?.data || {};
      writeSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        tenantId,
      });
      toast.success(t("customer.common.sign_in"));
      if (onSignedIn) onSignedIn(data.account);
    } catch (error) {
      toast.error(
        error?.response?.data?.message || error?.message || t("customer.login.failed")
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-base-100">
      <div className="w-full max-w-md rounded-2xl border border-restro-border-green bg-restro-card-bg p-8">
        <h1 className="text-2xl font-light text-restro-text">{t("customer.login.title")}</h1>
        <p className="mt-1 text-sm text-restro-gray">{t("customer.login.subtitle")}</p>

        <form className="mt-6 grid gap-4" onSubmit={submit}>
          <Field
            id="customer-identifier"
            label={t("customer.login.identifier")}
            value={identifier}
            onChange={setIdentifier}
          />
          <Field
            id="customer-password"
            label={t("customer.login.password")}
            type="password"
            value={password}
            onChange={setPassword}
          />

          <button
            type="submit"
            disabled={busy}
            className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
          >
            {busy ? t("customer.login.pending") : t("customer.login.submit")}
          </button>
        </form>

        <div className="mt-6 flex items-center justify-between text-sm">
          <span className="text-restro-gray">{t("customer.login.no_account")}</span>
          <span className="text-restro-text">{t("customer.login.create_one")}</span>
        </div>
      </div>
    </div>
  );
}
