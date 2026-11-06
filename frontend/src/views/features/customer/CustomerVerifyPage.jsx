/**
 * E-mail verification of a customer account.
 */

import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { Field } from "./ui";
import { readSession, resendVerification, verifyEmail } from "./api";

export default function CustomerVerifyPage({ tenantId: tenantIdProp, onVerified }) {
  const { t } = useCustomerTranslation();
  const [searchParams] = useSearchParams();

  const tenantId = Number(tenantIdProp || searchParams.get("tenant") || readSession().tenantId) || null;

  const [email, setEmail] = useState(searchParams.get("email") || "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!tenantId) {
      toast.error(t("customer.common.error"));
      return;
    }

    setBusy(true);
    try {
      await verifyEmail({ tenant_id: tenantId, email, code });
      toast.success(t("customer.verify.verified"));
      if (onVerified) onVerified();
    } catch (error) {
      toast.error(
        error?.response?.data?.message || error?.message || t("customer.verify.failed")
      );
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!tenantId) return;
    try {
      await resendVerification({ tenant_id: tenantId, email });
      toast.success(t("customer.verify.resent"));
    } catch (error) {
      toast.error(
        error?.response?.data?.message || error?.message || t("customer.verify.failed")
      );
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-base-100">
      <div className="w-full max-w-md rounded-2xl border border-restro-border-green bg-restro-card-bg p-8">
        <h1 className="text-2xl font-light text-restro-text">{t("customer.verify.title")}</h1>
        <p className="mt-1 text-sm text-restro-gray">{t("customer.verify.subtitle")}</p>

        <form className="mt-6 grid gap-4" onSubmit={submit}>
          <Field
            id="verify-email"
            label={t("customer.register.email")}
            type="email"
            value={email}
            onChange={setEmail}
          />
          <Field
            id="verify-code"
            label={t("customer.verify.code")}
            value={code}
            onChange={setCode}
          />

          <button
            type="submit"
            disabled={busy}
            className="rounded-xl transition active:scale-95 hover:shadow-lg px-4 py-3 text-white border border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover"
          >
            {busy ? t("customer.verify.pending") : t("customer.verify.submit")}
          </button>
        </form>

        <button
          type="button"
          onClick={resend}
          className="mt-4 text-sm text-restro-text underline"
        >
          {t("customer.verify.resend")}
        </button>
      </div>
    </div>
  );
}
