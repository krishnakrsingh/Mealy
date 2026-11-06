/**
 * The "Add to my wallet" buttons.
 *
 * The backend produces the pass (Apple) or the object (Google); the frontend
 * only offers the buttons and reports honestly what the server answered.
 *
 * The Apple pass comes back as a base64 encoded `.pkpass` file: it is handed
 * to the device through the WalletKit javascript, and as a download when the
 * browser cannot open it.
 */

import React, { useState } from "react";
import toast from "react-hot-toast";
import { useCustomerTranslation } from "../../../i18n/features/customer";
import { createApplePass, createGoogleWalletObject, useWalletStatus } from "./api";

export default function WalletButtons() {
  const { t } = useCustomerTranslation();
  const { data: status } = useWalletStatus();

  const [busy, setBusy] = useState(null);
  const [applePass, setApplePass] = useState(null);

  const addToApple = async () => {
    setBusy("apple");
    try {
      const response = await createApplePass();
      const pass = response.data?.data?.pass || {};
      setApplePass(pass);

      // The Apple Wallet javascript opens the pass on the device.
      if (window.WalletKit && typeof window.WalletKit.addPass === "function") {
        window.WalletKit.addPass(pass.pass_base64);
      }
      toast.success(t("customer.wallet.apple_done"));
    } catch (error) {
      toast.error(
        error?.response?.data?.message || error?.message || t("customer.wallet.failed")
      );
    } finally {
      setBusy(null);
    }
  };

  const addToGoogle = async () => {
    setBusy("google");
    try {
      const response = await createGoogleWalletObject();
      const wallet = response.data?.data?.wallet || {};
      if (wallet.save_url) {
        window.open(wallet.save_url, "_blank", "noopener,noreferrer");
      }
      toast.success(t("customer.wallet.google_done"));
    } catch (error) {
      toast.error(
        error?.response?.data?.message || error?.message || t("customer.wallet.failed")
      );
    } finally {
      setBusy(null);
    }
  };

  const appleConfigured = status?.apple?.configured !== false;
  const googleConfigured = status?.google?.configured !== false;

  return (
    <div>
      <h2 className="text-lg text-restro-text">{t("customer.wallet.title")}</h2>

      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={addToApple}
          disabled={!appleConfigured || busy === "apple"}
          className="rounded-xl px-4 py-3 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover disabled:opacity-50"
        >
          {busy === "apple" ? t("customer.wallet.apple_busy") : t("customer.wallet.apple")}
        </button>

        <button
          type="button"
          onClick={addToGoogle}
          disabled={!googleConfigured || busy === "google"}
          className="rounded-xl px-4 py-3 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover disabled:opacity-50"
        >
          {busy === "google" ? t("customer.wallet.google_busy") : t("customer.wallet.google")}
        </button>

        {applePass?.pass_base64 ? (
          <a
            href={`data:application/vnd.apple.pkpass,${applePass.pass_base64}`}
            download={`${applePass.serial_number}.pkpass`}
            className="rounded-xl px-4 py-3 text-sm text-restro-text border border-restro-border-green bg-restro-gray hover:bg-restro-button-hover"
          >
            {t("customer.wallet.download")}
          </a>
        ) : null}
      </div>

      {status && !appleConfigured ? (
        <p className="mt-2 text-xs text-restro-gray">{t("customer.wallet.apple_missing")}</p>
      ) : null}
      {status && !googleConfigured ? (
        <p className="mt-2 text-xs text-restro-gray">{t("customer.wallet.google_missing")}</p>
      ) : null}
    </div>
  );
}
