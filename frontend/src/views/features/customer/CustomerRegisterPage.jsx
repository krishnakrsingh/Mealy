/**
 * Customer registration.
 *
 * A guest that registers can hand over its guest session token: the orders
 * that were placed with it are then linked to the new account.
 */

import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { Field } from "./ui";
import { register, readSession } from "./api";

export default function CustomerRegisterPage({ tenantId: tenantIdProp, onRegistered }) {
  const { t } = useCustomerTranslation();
  const [searchParams] = useSearchParams();

  const tenantId = Number(tenantIdProp || searchParams.get("tenant") || readSession().tenantId) || null;
  const guestSessionToken = searchParams.get("guest") || null;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [verification, setVerification] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    if (!tenantId) {
      toast.error(t("customer.common.error"));
      return;
    }

    setBusy(true);
    try {
      const response = await register({
        tenant_id: tenantId,
        name,
        email,
        phone,
        password,
        guest_session_token: guestSessionToken,
      });

      const data = response.data?.data || {};
      setVerification(data.verification || null);
      toast.success(t("customer.register.created"));

      if (onRegistered) onRegistered(data.account, data.verification);
    } catch (error) {
      toast.error(
        error?.response?.data?.message || error?.message || t("customer.register.failed")
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-base-100">
      <div className="w-full max-w-md rounded-2xl border border-restro-border-green bg-restro-card-bg p-8">
        <h1 className="text-2xl font-light text-restro-text">{t("customer.register.title")}</h1>
        <p className="mt-1 text-sm text-restro-gray">{t("customer.register.subtitle")}</p>

        <form className="mt-6 grid gap-4" onSubmit={submit}>
          <Field id="customer-name" label={t("customer.register.name")} value={name} onChange={setName} />
          <Field
            id="customer-email"
            label={t("customer.register.email")}
            type="email"
            value={email}
            onChange={setEmail}
          />
          <Field
            id="customer-phone"
            label={t("customer.register.phone")}
            value={phone}
            onChange={setPhone}
          />
          <Field
            id="customer-password"
            label={t("customer.register.password")}
            type="password"
            value={password}
            onChange={setPassword}
            hint={t("customer.register.password_hint")}
          />

          <button
            type="submit"
            disabled={busy}
            className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
          >
            {busy ? t("customer.register.pending") : t("customer.register.submit")}
          </button>
        </form>

        {verification ? (
          <div className="mt-4 rounded-xl border border-restro-border-green p-4 text-sm text-restro-text">
            <p>{t("customer.register.created")}</p>
            {verification.code ? (
              <p className="mt-2 font-mono text-lg">{verification.code}</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
