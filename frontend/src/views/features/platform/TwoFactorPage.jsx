import React, { useEffect, useState } from "react";
import Page from "../../../components/Page";
import { IconCopy, IconDeviceMobile, IconQrcode, IconShieldCheck } from "@tabler/icons-react";
import QRCode from "qrcode";
import toast from "react-hot-toast";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import {
  confirmTwoFactor,
  disableTwoFactor,
  enrollTwoFactor,
  regenerateRecoveryCodes,
  useTwoFactorStatus,
  useTwoFactorTenantSettings,
  setTwoFactorTenantSettings,
} from "./api";
import { ErrorState, LoadingState } from "./StateBlocks";

/**
 * The two factor authentication screen.
 *
 * The QR code of the `otpauth://` URI is rendered in the browser (the secret
 * never leaves the server in clear except to the user who enrolled).
 */
export default function TwoFactorPage() {
  const { t } = usePlatformTranslation();
  const { data: status, error, isLoading, mutate } = useTwoFactorStatus();
  const { data: tenantSettings, mutate: mutateTenantSettings } = useTwoFactorTenantSettings();

  const [enrollment, setEnrollment] = useState(null);
  const [qr, setQr] = useState(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [policy, setPolicy] = useState({ isRequired: false, requireForAdmins: true });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (tenantSettings) {
      setPolicy({
        isRequired: Boolean(tenantSettings.is_required),
        requireForAdmins: Boolean(tenantSettings.require_for_admins),
      });
    }
  }, [tenantSettings]);

  useEffect(() => {
    if (!enrollment?.otpauthUri) {
      setQr(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(enrollment.otpauthUri, { margin: 1, width: 220 })
      .then((dataUrl) => {
        if (!cancelled) setQr(dataUrl);
      })
      .catch((error) => console.error(error));
    return () => {
      cancelled = true;
    };
  }, [enrollment]);

  const startEnrollment = async () => {
    setBusy(true);
    try {
      const result = await enrollTwoFactor();
      setEnrollment(result?.data || null);
      setRecoveryCodes(null);
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const result = await confirmTwoFactor(code);
      setRecoveryCodes(result?.data?.recoveryCodes || []);
      setEnrollment(null);
      setCode("");
      toast.success(t("twoFactor.confirmed"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      await disableTwoFactor();
      toast.success(t("twoFactor.disabled"));
      await mutate();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const regenerate = async () => {
    setBusy(true);
    try {
      const result = await regenerateRecoveryCodes();
      setRecoveryCodes(result?.data?.recoveryCodes || []);
      toast.success(t("twoFactor.regenerate"));
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const savePolicy = async () => {
    setBusy(true);
    try {
      await setTwoFactorTenantSettings(policy);
      toast.success(t("twoFactor.policySaved"));
      await mutateTenantSettings();
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  const copyCodes = async () => {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      toast.success(t("twoFactor.copied"));
    } catch (err) {
      console.error(err);
    }
  };

  if (isLoading) {
    return (
      <Page className="px-8 py-6">
        <LoadingState label={t("common.loading")} />
      </Page>
    );
  }

  if (error) {
    return (
      <Page className="px-8 py-6">
        <ErrorState message={t("common.error")} onRetry={mutate} />
      </Page>
    );
  }

  return (
    <Page className="px-8 py-6">
      <h3 className="text-3xl font-light text-restro-text">{t("twoFactor.title")}</h3>
      <p className="mt-1 text-sm text-restro-gray">{t("twoFactor.subtitle")}</p>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-restro-border-green p-6">
          <div className="flex items-center gap-2">
            <IconShieldCheck size={20} className="text-restro-green" />
            <span className="font-medium text-restro-text">{t("twoFactor.status")}</span>
            <span className="ml-auto rounded-full bg-restro-card-bg px-3 py-1 text-xs text-restro-gray">
              {status?.enabled
                ? t("twoFactor.enabled")
                : status?.pending
                  ? t("twoFactor.pending")
                  : t("twoFactor.disabled")}
            </span>
          </div>

          {status?.lastUsedAt ? (
            <p className="mt-3 text-xs text-restro-gray">
              {t("twoFactor.lastUsed")}: {new Date(status.lastUsedAt).toLocaleString()}
            </p>
          ) : null}

          {enrollment ? (
            <div className="mt-5">
              <p className="text-sm text-restro-gray">{t("twoFactor.scanTheQr")}</p>
              {qr ? (
                <img src={qr} alt="otpauth" className="mt-3 h-48 w-48 rounded-lg bg-white p-2" />
              ) : (
                <div className="mt-3 h-48 w-48 animate-pulse rounded-lg bg-restro-card-bg" />
              )}
              <p className="mt-3 break-all text-xs text-restro-gray">{enrollment.secret}</p>

              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                placeholder={t("twoFactor.enterTheCode")}
                className="mt-3 w-40 rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm tracking-widest text-restro-text"
              />

              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={confirm}
                  disabled={busy || code.length < 6}
                  className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
                >
                  {t("twoFactor.confirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setEnrollment(null)}
                  className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover"
                >
                  {t("common.cancel")}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startEnrollment}
                disabled={busy}
                className="rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
              >
                <IconQrcode size={16} className="mr-1 inline" />
                {status?.enabled ? t("twoFactor.regenerate") : t("twoFactor.enroll")}
              </button>
              {status?.enabled ? (
                <button
                  type="button"
                  onClick={turnOff}
                  disabled={busy}
                  className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
                >
                  {t("twoFactor.disable")}
                </button>
              ) : null}
              {status?.enabled ? (
                <button
                  type="button"
                  onClick={regenerate}
                  disabled={busy}
                  className="rounded-lg border border-restro-border-green px-4 py-2 text-sm text-restro-text transition hover:bg-restro-button-hover disabled:opacity-60"
                >
                  {t("twoFactor.recoveryCodes")}
                </button>
              ) : null}
            </div>
          )}

          {recoveryCodes ? (
            <div className="mt-5 rounded-xl border border-restro-border-green p-4">
              <p className="text-sm text-restro-text">{t("twoFactor.recoveryCodesHint")}</p>
              <ul className="mt-3 grid grid-cols-2 gap-1 font-mono text-sm text-restro-gray">
                {recoveryCodes.map((recoveryCode) => (
                  <li key={recoveryCode}>{recoveryCode}</li>
                ))}
              </ul>
              <button
                type="button"
                onClick={copyCodes}
                className="mt-3 rounded-lg border border-restro-border-green px-3 py-1 text-xs text-restro-text transition hover:bg-restro-button-hover"
              >
                <IconCopy size={14} className="mr-1 inline" />
                {t("twoFactor.copy")}
              </button>
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-restro-border-green p-6">
          <div className="flex items-center gap-2">
            <IconDeviceMobile size={20} className="text-restro-green" />
            <span className="font-medium text-restro-text">{t("twoFactor.tenantPolicy")}</span>
          </div>

          <label className="mt-4 flex items-center gap-2 text-sm text-restro-text">
            <input
              type="checkbox"
              className="checkbox"
              checked={policy.isRequired}
              onChange={(event) =>
                setPolicy((current) => ({ ...current, isRequired: event.target.checked }))
              }
            />
            {t("twoFactor.required")}
          </label>

          <label className="mt-2 flex items-center gap-2 text-sm text-restro-text">
            <input
              type="checkbox"
              className="checkbox"
              checked={policy.requireForAdmins}
              onChange={(event) =>
                setPolicy((current) => ({ ...current, requireForAdmins: event.target.checked }))
              }
            />
            {t("twoFactor.requiredForAdmins")}
          </label>

          <button
            type="button"
            onClick={savePolicy}
            disabled={busy}
            className="mt-4 rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
          >
            {t("twoFactor.savePolicy")}
          </button>
        </div>
      </div>
    </Page>
  );
}
