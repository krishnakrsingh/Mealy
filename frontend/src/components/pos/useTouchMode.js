import { useCallback, useMemo, useState } from "react";
import { useChannelSettings, saveChannelSettings } from "../../views/features/channels/api";

/**
 * Touch mode (18.2).
 *
 * Touch mode enlarges the hit targets of the register (big cart action
 * buttons, the virtual keypad, …). The setting has two layers:
 *
 *   - the TENANT default lives in `channel_settings.touch_mode`
 *     (the Kiosk & channels settings page writes it),
 *   - the DEVICE override lives in `localStorage` and wins, so a counter
 *     terminal can be touch-first while the back office laptop is not.
 *
 * Changing the setting persists it per device immediately and per tenant
 * through the settings API (best effort — an offline device keeps its local
 * switch).
 *
 * ```jsx
 * const { touchMode, setTouchMode } = useTouchMode();
 * ```
 */

/** The localStorage key of the per-device override ("on" | "off"). */
const STORAGE_KEY = "restro_touch_mode";

/**
 * Read the per-device override.
 * @returns {"on"|"off"|null}
 */
function readStoredOverride() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

/**
 * The touch mode of the current tenant / device.
 *
 * @param {{outletId?:number}} [opts]
 * @returns {{touchMode:boolean, setTouchMode:(next:boolean)=>void, tenantTouch:boolean, ready:boolean}}
 */
export default function useTouchMode({ outletId = 0 } = {}) {
  const { data: settings, isLoading } = useChannelSettings(
    outletId ? { outlet_id: outletId } : {}
  );
  const [override, setOverride] = useState(readStoredOverride);

  // The tenant default: `channel_settings.touch_mode`.
  const tenantTouch = useMemo(() => {
    const raw = settings?.data?.touch_mode ?? settings?.touch_mode;
    return Boolean(Number(raw));
  }, [settings]);

  // The device override wins over the tenant default.
  const touchMode = override === null ? tenantTouch : override === "on";

  const setTouchMode = useCallback((next) => {
    const value = next ? "on" : "off";
    setOverride(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      /* private mode — the in-memory override still applies */
    }
    // And per tenant, best effort.
    saveChannelSettings({ touch_mode: next ? 1 : 0 }).catch(() => {});
  }, []);

  return { touchMode, setTouchMode, tenantTouch, ready: !isLoading };
}
