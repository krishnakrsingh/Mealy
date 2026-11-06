import React from "react";
import { useTranslation } from "react-i18next";
import { IconDeviceTablet, IconQrcode, IconShoppingBag, IconToolsKitchen2, IconPalette, IconSettingsAutomation, IconHandClick } from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import Page from "../../components/Page";
import WaiterPage from "../WaiterPage";
import KioskPage from "../KioskPage";
import { MenusPage, MenuItemsMapPage, BrandingPage, KioskSettingsPage, TakeawayBoardPage } from "../features/channels";
import { useChannelsTranslation } from "../../i18n/features/channels";
import useTouchMode from "../../components/pos/useTouchMode";

/** mode-query navigation for the channel screens (extracted from POSPage.jsx). */
export function useGoToMode(setSearchParams) {
  return (nextMode, nextParams = {}) => {
    if (nextMode === "register") {
      setSearchParams({});
      return;
    }
    setSearchParams({ ...nextParams, mode: nextMode });
  };
}

/** The header row linking the waiter / kiosk / takeaway / menus screens. */
export function ChannelsHeader({ mode, goToMode }) {
  const { t: tChannels } = useChannelsTranslation();
  const { touchMode: touch, setTouchMode } = useTouchMode();
  const btn =
    "text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-2 py-1 flex items-center gap-1 text-restro-text bg-restro-gray border-restro-border-green hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => goToMode("waiter")} className={btn}>
        <IconDeviceTablet size={18} stroke={iconStroke} /> {tChannels("channels.waiter.title")}
      </button>
      <button onClick={() => goToMode("kiosk")} className={btn}>
        <IconQrcode size={18} stroke={iconStroke} /> {tChannels("channels.kiosk.title")}
      </button>
      <button onClick={() => goToMode("takeaway")} className={btn}>
        <IconShoppingBag size={18} stroke={iconStroke} /> {tChannels("channels.takeaway.title")}
      </button>
      <button onClick={() => goToMode("menus")} className={btn}>
        <IconToolsKitchen2 size={18} stroke={iconStroke} /> {tChannels("channels.menus.title")}
      </button>
      <button onClick={() => goToMode("branding")} className={btn}>
        <IconPalette size={18} stroke={iconStroke} /> {tChannels("channels.branding.title")}
      </button>
      <button onClick={() => goToMode("settings")} className={btn}>
        <IconSettingsAutomation size={18} stroke={iconStroke} /> {tChannels("channels.kiosk.title")}
      </button>
      <button
        onClick={() => setTouchMode(!touch)}
        aria-pressed={touch}
        title={tChannels("channels.pos.touch_mode")}
        className={btn}
      >
        <IconHandClick size={18} stroke={iconStroke} /> {tChannels("channels.pos.touch_mode")}
        <span className={`badge badge-sm ${touch ? "badge-success" : "badge-ghost"}`}>
          {touch ? tChannels("channels.common.on") : tChannels("channels.common.off")}
        </span>
      </button>
      {mode !== "register" ? (
        <button
          onClick={() => goToMode("register")}
          className="text-sm rounded-lg border transition active:scale-95 hover:shadow-lg px-2 py-1 flex items-center gap-1 text-white border-restro-border-green bg-restro-green hover:bg-restro-green-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
        >
          {tChannels("channels.pos.back_to_register")}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Renders the non-register channel screens. Returns null for the register
 * mode so POSPage can render the register itself.
 */
export function PosChannelScreens({ mode, menuId, goToMode, children }) {
  const header = <ChannelsHeader mode={mode} goToMode={goToMode} />;
  if (mode === "waiter") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0">
          <WaiterPage embedded onBack={() => goToMode("register")} />
        </div>
      </Page>
    );
  }
  if (mode === "kiosk") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0 overflow-auto">
          <KioskPage embedded />
        </div>
      </Page>
    );
  }
  if (mode === "takeaway") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0 overflow-auto">
          <TakeawayBoardPage embedded />
        </div>
      </Page>
    );
  }
  if (mode === "menus") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0 overflow-auto">
          <MenusPage
            embedded
            onNavigate={(next, params) =>
              goToMode(next === "menu-items" ? "menu-items" : "menus", params?.menuId ? { menu: params.menuId } : {})
            }
          />
        </div>
      </Page>
    );
  }
  if (mode === "menu-items") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0 overflow-auto">
          <MenuItemsMapPage
            embedded
            menuId={menuId ? Number(menuId) : null}
            onNavigate={(next, params) =>
              goToMode("menu-items", params?.menuId ? { menu: params.menuId } : {})
            }
          />
        </div>
      </Page>
    );
  }
  if (mode === "branding") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0 overflow-auto">
          <BrandingPage embedded />
        </div>
      </Page>
    );
  }
  if (mode === "settings") {
    return (
      <Page className="px-4 py-3 flex flex-col min-h-0">
        {header}
        <div className="mt-4 flex-1 min-h-0 overflow-auto">
          <KioskSettingsPage embedded />
        </div>
      </Page>
    );
  }
  return children || null;
}

export default ChannelsHeader;
