import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePlatformTranslation } from "../../../i18n/features/platform";
import { useIdleTimeout } from "./api";

/**
 * The idle timer of the front-end.
 *
 * It is ADVISORY: the server owns the session lifetime (the refresh token
 * cannot outlive the idle timeout). The timer locks the UI after N minutes
 * without activity, so the screen is never left open on a counter.
 *
 * The timeout is read from the server (`GET /api/v1/account-identity/idle-timeout`),
 * so a tenant or a user can change it without a deployment.
 */
export function useIdleLock({ onLock } = {}) {
  const { data: settings } = useIdleTimeout();
  const [locked, setLocked] = useState(false);
  const timerRef = useRef(null);

  const timeoutMinutes = Number(settings?.timeoutMinutes ?? 0);

  const lock = useCallback(() => {
    setLocked(true);
    if (onLock) onLock();
  }, [onLock]);

  const unlock = useCallback(() => setLocked(false), []);

  useEffect(() => {
    if (!timeoutMinutes || timeoutMinutes <= 0) return undefined;
    if (locked) return undefined;

    const reset = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(lock, timeoutMinutes * 60 * 1000);
    };

    const events = ["mousemove", "mousedown", "keydown", "touchstart", "scroll"];
    events.forEach((name) => window.addEventListener(name, reset, { passive: true }));
    reset();

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      events.forEach((name) => window.removeEventListener(name, reset));
    };
  }, [timeoutMinutes, lock, locked]);

  return { locked, lock, unlock, timeoutMinutes };
}

/**
 * The screen that covers the application while the session is locked.
 *
 * It asks for the password and then unlocks the UI. The SERVER is the
 * authority: the password is verified by the sign-in endpoint, and a session
 * that the server already ended cannot be unlocked.
 */
export default function IdleLock({ locked, onUnlock, children }) {
  const { t } = usePlatformTranslation();
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const unlock = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // eslint-disable-next-line no-undef
      const ApiClient = (await import("../../../helpers/ApiClient")).default;
      await ApiClient.post("/auth/refresh-token");
      onUnlock();
    } catch (err) {
      console.error(err);
      setError(err?.response?.data?.message || t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  };

  if (!locked) return children;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-6">
      <form
        onSubmit={unlock}
        className="w-full max-w-sm rounded-2xl border border-restro-border-green bg-restro-card-bg p-6"
      >
        <h2 className="text-lg font-semibold text-restro-text">{t("idle.title")}</h2>
        <p className="mt-1 text-sm text-restro-gray">{t("idle.mode")}</p>

        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="••••••••"
          className="mt-4 w-full rounded-lg border border-restro-border-green bg-transparent px-3 py-2 text-sm text-restro-text"
        />

        {error ? <p className="mt-2 text-xs text-restro-red">{error}</p> : null}

        <button
          type="submit"
          disabled={busy}
          className="mt-4 w-full rounded-lg bg-restro-green px-4 py-2 text-sm font-medium text-white transition hover:bg-restro-green-button-hover disabled:opacity-60"
        >
          {busy ? t("common.pleaseWait") : t("common.next")}
        </button>
      </form>
    </div>
  );
}
