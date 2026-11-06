import {
  IconBellRinging,
  IconCarrot,
  IconChevronRight,
  IconClock,
  IconMail,
  IconMapPin,
  IconMenu,
  IconPhone,
  IconReceipt,
  IconRefresh,
  IconShare,
  IconShoppingBag,
  IconX,
} from "@tabler/icons-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { iconStroke } from "../config/config";
import { CURRENCIES } from "../config/currencies.config";
import { getImageURL } from "../helpers/ImageHelper";
import toast from "react-hot-toast";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { getQRMenuLink } from "../helpers/QRMenuHelper";
import { useTranslation } from "react-i18next";
import LanguageChanger from "../components/LanguageChanger";
import { useTheme } from "../contexts/ThemeContext";
import {
  fetchGuestMenu,
  getStoredSessionToken,
  saveGuestCart,
  clearStoredSessionToken,
} from "./features/guest/guestApi";
import { getPackingCharge, isTakeawayMode } from "./features/guest/takeawayHelpers";
import GuestCallWaiterPage from "./features/guest/GuestCallWaiterPage";
import GuestOrderHistoryPage from "./features/guest/GuestOrderHistoryPage";
import GuestOrderStatusPage from "./features/guest/GuestOrderStatusPage";
import "../i18n/features/guest";

/* Phase 1: the cart is scoped to this QR code — a phone that visits two
   restaurants must never blend their carts. */
const CART_KEY_PREFIX = "RESTROPROSAAS__CART__";

function cartKey(qrcode) {
  return `${CART_KEY_PREFIX}${qrcode || "default"}`;
}

function readLocalCart(qrcode) {
  try {
    const raw = window.localStorage.getItem(cartKey(qrcode));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function writeLocalCart(qrcode, cart) {
  try {
    window.localStorage.setItem(cartKey(qrcode), JSON.stringify(cart));
  } catch (error) {
    /* storage disabled */
  }
}

export default function QRMenuPage({ channel: channelProp, mode: modeProp } = {}) {
  const { t } = useTranslation("guest");
  const params = useParams();
  const qrcode = params.qrcode;
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const encryptedTableId = searchParams.get("table") ?? null;
  // Phase 2: takeaway mode — no table/waiter UI, channel=takeaway menu,
  // header shows pickup ordering. Props win so /takeaway/:qrcode works
  // without query params; URL query (?channel=takeaway&mode=takeaway) also works.
  const isTakeaway =
    channelProp === "takeaway" ||
    modeProp === "takeaway" ||
    isTakeawayMode({ searchParams, pathname: window.location.pathname });

  const [state, setState] = useState({
    isLoading: true,
    error: null,
    storeSettings: null,
    storeTable: null,
    config: null,
    categories: [],
    currentCategory: "all",
    menuItems: [],
    searchQuery: "",
    currentItem: null,
    cartItems: [],
    currency: "",
    sessionToken: null,
    packingCharge: null,
    takeawayData: null,
  });

  const [view, setView] = useState("menu"); // menu | waiter | status | history
  const [lastOrderId, setLastOrderId] = useState(null);
  const cartSyncTimer = useRef(null);

  /* ------------------------------------------------------------------ */
  /* data loading                                                        */
  /* ------------------------------------------------------------------ */

  const loadMenu = useCallback(async () => {
    setState((prev) => ({ ...prev, isLoading: true, error: null }));
    try {
      const data = await fetchGuestMenu(qrcode, encryptedTableId, isTakeaway ? { channel: "takeaway" } : undefined);
      const currencySymbol =
        CURRENCIES.find((c) => c.cc === data?.storeSettings?.currency)?.symbol || "";

      const localCart = readLocalCart(qrcode);
      const serverCart = data?.session?.cart || [];

      setState((prev) => ({
        ...prev,
        isLoading: false,
        storeSettings: data?.storeSettings || null,
        storeTable: data?.storeTable || data?.table || null,
        config: data?.config || null,
        categories: data?.categories || [],
        menuItems: data?.menuItems || [],
        currency: currencySymbol,
        sessionToken: data?.session?.session_token || getStoredSessionToken(qrcode),
        cartItems: serverCart.length ? mergeCarts(serverCart, localCart) : localCart,
        packingCharge: getPackingCharge(data),
        takeawayData: data?.takeaway || null,
      }));

      if (data?.session?.session_token) {
        writeLocalCart(
          qrcode,
          mergeCarts(data.session.cart || [], localCart)
        );
      }

      if (data?.config?.theme_mode && data.config.theme_mode !== "system") {
        if (data.config.theme_mode === "dark" && theme !== "black") setTheme("black");
        if (data.config.theme_mode === "light" && theme !== "light") setTheme("light");
      }
    } catch (error) {
      setState((prev) => ({
        ...prev,
        isLoading: false,
        error: error?.response?.status === 404 ? "not_found" : "load_error",
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrcode, encryptedTableId, isTakeaway]);

  useEffect(() => {
    loadMenu();
  }, [loadMenu]);

  /**
   * The server cart is the source of truth; the local cart only adds items
   * that the server does not know about yet.
   */
  function mergeCarts(serverCart, localCart) {
    const merged = [...serverCart];
    for (const item of localCart) {
      const id = item.item_id ?? item.id;
      const exists = merged.some(
        (s) =>
          (s.item_id ?? s.id) === id &&
          (s.variant_id ?? null) === (item.variant_id ?? null)
      );
      if (!exists && id) merged.push(item);
    }
    return merged;
  }

  const {
    isLoading,
    error,
    storeSettings,
    storeTable,
    config,
    categories,
    currentCategory,
    searchQuery,
    currentItem,
    cartItems,
    currency,
  } = state;

  const storeName = storeSettings?.store_name || "";
  const address = storeSettings?.address || "";
  const phone = storeSettings?.phone || "";
  const email = storeSettings?.email || "";
  const storeImage = storeSettings?.store_image || "";
  const isQrMenuEnabled = storeSettings?.is_qr_menu_enabled || false;
  const isQrOrderEnabled = config?.qr_order_enabled ?? storeSettings?.is_qr_order_enabled ?? false;
  // Takeaway: degrade gracefully — unknown flags default to visible so an
  // older backend without takeaway flags still serves the takeaway menu.
  const takeawayEnabled =
    storeSettings?.is_takeaway_enabled ??
    storeSettings?.takeaway_enabled ??
    config?.takeaway_enabled ??
    config?.takeaway_order_enabled ??
    null;
  const canShowMenu = isTakeaway ? (takeawayEnabled === null ? true : Boolean(takeawayEnabled)) : isQrMenuEnabled;
  const packingCharge = state.packingCharge;
  const showPrices = config?.show_prices !== 0 && config?.show_prices !== false;
  const showCategories = config?.show_categories !== 0 && config?.show_categories !== false;
  const primaryColor = config?.primary_color || "#16a34a";

  const visibleItems = useMemo(
    () =>
      (state.menuItems || [])
        .filter((item) => item.is_enabled !== 0)
        .filter((item) => {
          if (currentCategory === "all") {
            if (!item.category_id) return true;
            return (state.categories || []).some((c) => c.id === item.category_id);
          }
          return item.category_id === currentCategory;
        })
        .filter((item) => {
          if (!searchQuery) return true;
          return String(item.title || "")
            .trim()
            .toLowerCase()
            .includes(searchQuery.trim().toLowerCase());
        }),
    [state.menuItems, state.categories, currentCategory, searchQuery]
  );

  /* ------------------------------------------------------------------ */
  /* cart                                                               */
  /* ------------------------------------------------------------------ */

  const persistCart = useCallback(
    (cart) => {
      writeLocalCart(qrcode, cart);
      const token = getStoredSessionToken(qrcode);
      if (!token) return;
      if (cartSyncTimer.current) clearTimeout(cartSyncTimer.current);
      cartSyncTimer.current = setTimeout(() => {
        saveGuestCart(
          qrcode,
          token,
          cart.map((item) => ({
            item_id: item.item_id ?? item.id,
            variant_id: item.variant_id ?? null,
            addon_ids: item.addons_ids ?? item.addon_ids ?? [],
            quantity: item.quantity ?? 1,
            notes: item.notes ?? null,
          }))
        ).catch(() => {
          /* the cart stays in the browser, the server copy is best effort */
        });
      }, 600);
    },
    [qrcode]
  );

  function addItemToCart(item) {
    const modifiedItem = {
      ...item,
      item_id: item.id ?? item.item_id,
      quantity: 1,
      notes: null,
    };
    const newCart = [...cartItems, modifiedItem];
    setState((prev) => ({ ...prev, cartItems: newCart }));
    persistCart(newCart);
  }

  const btnOpenMenuItemDetail = (item) => {
    setState((prev) => ({ ...prev, currentItem: item }));
    const dialog = document.getElementById("modal_item_detail");
    if (dialog && !dialog.open) dialog.showModal();
  };

  const btnAddMenuItemToCartWithVariantsAndAddon = () => {
    if (!currentItem) return;

    let selectedVariantId = null;
    document.getElementsByName("variants").forEach((input) => {
      if (input.checked) selectedVariantId = input.value;
    });

    const selectedAddonIds = [];
    document.getElementsByName("addons").forEach((input) => {
      if (input.checked) selectedAddonIds.push(input.value);
    });

    const variants = currentItem.variants || [];
    const addons = currentItem.addons || [];

    const selectedVariant = selectedVariantId
      ? variants.find((v) => String(v.id) === String(selectedVariantId))
      : null;
    const selectedAddons = selectedAddonIds
      .map((id) => addons.find((a) => String(a.id) === String(id)))
      .filter(Boolean);

    addItemToCart({
      ...currentItem,
      variant_id: selectedVariant ? selectedVariant.id : null,
      variant: selectedVariant,
      addons_ids: selectedAddons.map((a) => a.id),
      addons: selectedAddons,
    });

    const dialog = document.getElementById("modal_item_detail");
    if (dialog) dialog.close();
  };

  /* ------------------------------------------------------------------ */
  /* rendering helpers                                                  */
  /* ------------------------------------------------------------------ */

  const btnShare = async () => {
    const shareData = {
      title: storeName || t("menu.add"),
      text: storeName || t("menu.add"),
      url: getQRMenuLink(qrcode),
    };
    try {
      if (navigator.canShare && navigator.canShare(shareData)) {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(getQRMenuLink(qrcode));
        toast.success(t("menu.view_cart"));
      }
    } catch (error) {
      /* the user dismissed the share sheet */
    }
  };

  /* Phase 1: end this device's guest session (shared-device hygiene). The
     next scan creates a fresh session — the previous guest's cart and
     order history on this phone stay private. Table billing is unaffected. */
  const btnStartFresh = () => {
    clearStoredSessionToken(qrcode);
    writeLocalCart(qrcode, []);
    setState((prev) => ({ ...prev, cartItems: [], sessionToken: null }));
    const dialog = document.getElementById("modal_store_details");
    if (dialog) dialog.close();
    toast.success(t("menu.start_fresh_done"));
    loadMenu();
  };

  if (view === "waiter") {
    return (
      <GuestCallWaiterPage
        qrcode={qrcode}
        tableId={storeTable?.id}
        onBack={() => setView("menu")}
      />
    );
  }

  if (view === "status") {
    return (
      <GuestOrderStatusPage
        qrcode={qrcode}
        orderId={lastOrderId}
        onBack={() => setView("menu")}
      />
    );
  }

  if (view === "history") {
    return (
      <GuestOrderHistoryPage
        qrcode={qrcode}
        onBack={() => setView("menu")}
        onSelectOrder={(orderId) => {
          setLastOrderId(orderId);
          setView("status");
        }}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black">
        <div className="flex items-center gap-2 text-gray-500">
          <IconRefresh className="animate-spin" size={20} stroke={iconStroke} />
          <span>{t("menu.loading")}</span>
        </div>
      </div>
    );
  }

  if (error === "not_found") {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black">
        <p className="text-gray-500">{t("menu.broken_link")}</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-6 text-center max-w-sm w-full border border-restro-border-green">
          <p className="text-sm text-gray-500">{t("menu.load_error")}</p>
          <button
            onClick={loadMenu}
            className="mt-4 bg-restro-green text-white px-5 py-2 rounded-lg"
          >
            {t("common.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (!qrcode || !canShowMenu) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black">
        <p className="text-gray-500">{t("menu.not_available")}</p>
      </div>
    );
  }

  const QR_MENU_LINK = getQRMenuLink(qrcode);

  return (
    <div className="w-full pb-28">
      <div className="container mx-auto">
        {/* appbar */}
        <div className="px-4 py-4 w-full max-w-5xl mx-auto flex gap-2 sticky z-50 top-0 shadow-sm rounded-b-3xl bg-white dark:bg-black">
          <input
            type="search"
            name="search"
            id="search"
            className="bg-gray-100 dark:bg-restro-bg-gray rounded-2xl outline-none px-4 py-2 flex-1"
            placeholder={t("menu.search_placeholder")}
            value={searchQuery}
            onChange={(e) => setState((prev) => ({ ...prev, searchQuery: e.target.value }))}
          />
          <button
            className="bg-gray-100 dark:bg-restro-gray rounded-2xl px-2 py-1"
            onClick={() => document.getElementById("modal_store_details")?.showModal()}
            aria-label={t("menu.search_placeholder")}
          >
            <IconMenu stroke={iconStroke} size={20} />
          </button>
        </div>
        {/* appbar */}

        {/* store details */}
        <div className="py-4 px-6 md:px-6 w-full max-w-5xl mx-auto rounded-3xl mt-4 flex flex-col md:flex-row md:border md:gap-6 md:items-center md:justify-center border-restro-border-green">
          <div className="flex items-center gap-1 md:gap-4 flex-col">
            {storeImage && (
              <img
                src={getImageURL(storeImage)}
                className="w-24 h-24 md:w-32 md:h-32 rounded-xl shadow-md"
                alt={`${storeName} Logo`}
              />
            )}
            <h3 className="font-bold text-lg md:text-2xl mt-2">{storeName}</h3>
            {isTakeaway && (
              <span className="mt-1 rounded-full bg-restro-green text-white px-3 py-1 text-xs font-bold">
                {t("takeaway.title")}
              </span>
            )}
            {isTakeaway && packingCharge != null && Number(packingCharge) > 0 && (
              <p className="text-xs text-gray-500 mt-1">
                {t("takeaway.packing_charge")}: {currency}{Number(packingCharge).toFixed(2)}
              </p>
            )}
            {config?.welcome_text && (
              <p className="text-sm text-gray-500 text-center">{config.welcome_text}</p>
            )}
          </div>

          <div>
            {address && (
              <div className="flex gap-2 items-start text-sm md:text-lg mt-2">
                <div>
                  <IconMapPin stroke={iconStroke} size={20} />
                </div>
                <p className="text-wrap break-words">{address}</p>
              </div>
            )}
            {phone && (
              <a
                href={`tel:${phone}`}
                className="flex gap-2 items-center text-sm md:text-lg"
              >
                <IconPhone stroke={iconStroke} size={20} />
                {phone}
              </a>
            )}
            {email && (
              <a
                href={`mailto:${email}`}
                className="flex gap-2 items-center text-sm md:text-lg text-wrap max-w-full break-words mt-2"
              >
                <div>
                  <IconMail stroke={iconStroke} size={20} />
                </div>
                <p>{email}</p>
              </a>
            )}
          </div>
        </div>
        {/* store details */}

        {/* quick actions */}
        <div className="p-2 w-full max-w-5xl mx-auto mt-3 flex gap-2 overflow-x-auto">
          {storeTable && !isTakeaway && (
            <div className="flex items-center gap-1 px-3 py-2 rounded-full bg-white dark:bg-restro-card-bg border border-restro-border-green text-xs">
              <IconClock size={14} stroke={iconStroke} />
              <span>
                {storeTable.table_title}
                {storeTable.status ? ` · ${storeTable.status}` : ""}
              </span>
            </div>
          )}
          <button
            onClick={() => setView("status")}
            className="flex items-center gap-1 px-3 py-2 rounded-full bg-white dark:bg-restro-card-bg border border-restro-border-green text-xs"
          >
            <IconReceipt size={14} stroke={iconStroke} />
            {t("menu.track_order")}
          </button>
          <button
            onClick={() => setView("history")}
            className="flex items-center gap-1 px-3 py-2 rounded-full bg-white dark:bg-restro-card-bg border border-restro-border-green text-xs"
          >
            <IconShoppingBag size={14} stroke={iconStroke} />
            {t("menu.order_history")}
          </button>
          {config?.allow_call_waiter !== 0 && !isTakeaway && (
            <button
              onClick={() => setView("waiter")}
              className="flex items-center gap-1 px-3 py-2 rounded-full bg-white dark:bg-restro-card-bg border border-restro-border-green text-xs"
            >
              <IconBellRinging size={14} stroke={iconStroke} />
              {t("menu.call_waiter")}
            </button>
          )}
        </div>

        {/* categories */}
        {showCategories && (
          <div className="p-2 w-full max-w-5xl overflow-x-auto mx-auto mt-4 flex gap-2 sticky top-20 z-40 bg-white/80 dark:bg-black backdrop-blur">
            <label>
              <input
                onChange={(e) =>
                  setState((prev) => ({ ...prev, currentCategory: e.target.value }))
                }
                type="radio"
                name="category"
                id="all"
                value="all"
                className="peer hidden"
                defaultChecked
              />
              <label
                htmlFor="all"
                className="text-xs cursor-pointer rounded-full px-4 py-3 bg-white dark:bg-restro-card-bg border-restro-border-green hover:bg-gray-50 active:scale-95 transition text-gray-500 dark:text-white peer-checked:text-white peer-checked:bg-restro-green flex"
              >
                <p>{t("menu.all")}</p>
              </label>
            </label>
            {(categories || []).map((category) => {
              const { id, title } = category;
              return (
                <div key={id} className="min-w-fit">
                  <input
                    onChange={(e) =>
                      setState((prev) => ({ ...prev, currentCategory: e.target.value }))
                    }
                    type="radio"
                    name="category"
                    id={id}
                    value={id}
                    className="peer hidden"
                  />
                  <label
                    htmlFor={id}
                    className="text-xs cursor-pointer rounded-full px-4 py-3 bg-white dark:bg-restro-card-bg border-restro-border-green hover:bg-gray-50 active:scale-95 transition text-gray-500 dark:text-white peer-checked:text-white peer-checked:bg-restro-green flex"
                  >
                    <p>{title}</p>
                  </label>
                </div>
              );
            })}
          </div>
        )}
        {/* categories */}

        {/* menu items */}
        {visibleItems.length === 0 ? (
          <div className="p-8 text-center text-gray-500">{t("menu.empty")}</div>
        ) : (
          <div className="p-2 w-full max-w-5xl mx-auto mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 justify-center items-center">
            {visibleItems.map((item) => {
              const {
                addons = [],
                variants = [],
                category_id,
                category_title,
                id,
                image,
                price,
                title,
                description,
              } = item;

              const imageURL = getImageURL(image);
              const hasVariantOrAddon = variants.length > 0 || addons.length > 0;

              return (
                <div
                  key={id}
                  className="w-full rounded-3xl px-4 py-4 flex gap-4"
                  onClick={!isQrOrderEnabled ? () => btnOpenMenuItemDetail(item) : undefined}
                >
                  <div>
                    <div className="rounded-2xl w-32 h-32 object-cover relative bg-gray-200 dark:bg-restro-card-bg flex items-center justify-center text-gray-500">
                      {image ? (
                        <img
                          src={imageURL}
                          alt={title}
                          className="w-full h-full absolute top-0 left-0 rounded-2xl object-cover z-0"
                        />
                      ) : (
                        <IconCarrot />
                      )}
                      {isQrOrderEnabled && (
                        <button
                          className="absolute bottom-0 left-1/2 transform -translate-x-1/2 translate-y-1/2 text-white py-1 px-6 rounded-lg font-bold hover:bg-restro-green-button-hover"
                          style={{ backgroundColor: primaryColor }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (hasVariantOrAddon) {
                              btnOpenMenuItemDetail(item);
                            } else {
                              addItemToCart(item);
                            }
                          }}
                        >
                          {t("menu.add")}
                        </button>
                      )}
                    </div>

                    {isQrOrderEnabled && hasVariantOrAddon && (
                      <div className="text-center mt-5">
                        <p className="text-xs text-gray-500">
                          {variants.length} {t("menu.add")} · {addons.length}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex-1">
                    <p className="text-lg md:text-xl line-clamp-2 text-ellipsis">{title}</p>
                    <p className="line-clamp-2 text-ellipsis text-xs md:text-sm text-gray-500">
                      {description}
                    </p>
                    {showPrices && (
                      <p className="text-sm font-bold md:text-lg" style={{ color: primaryColor }}>
                        {currency}
                        {price}
                      </p>
                    )}
                    {category_id ? (
                      <p className="mt-2 text-xs text-gray-500 md:text-md">
                        {category_title}
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {/* menu items */}

        {isQrOrderEnabled && cartItems.length > 0 && (
          <div
            className="p-2 w-full max-w-5xl mx-auto fixed bottom-0 left-0 right-0 bg-white dark:bg-black shadow-lg flex justify-between items-center rounded-2xl"
            style={{ boxShadow: "0 -4px 10px rgba(0, 0, 0, 0.1)" }}
          >
            <button
              onClick={() => navigate(isTakeaway ? `/takeaway/${qrcode}/cart` : `/m/${qrcode}/cart`)}
              className="text-white py-4 px-6 flex justify-between items-center rounded-xl w-full"
              style={{ backgroundColor: primaryColor }}
            >
              <p className="text-md font-bold md:text-xl">
                {cartItems.length} {t("menu.items_added")}
              </p>
              <p className="text-white text-lg font-bold px-2 rounded-lg flex gap-1 items-center md:text-2xl">
                {t("menu.view_cart")}
                <IconChevronRight size={22} stroke={3} />
              </p>
            </button>
          </div>
        )}

        {/* store details dialog */}
        <dialog id="modal_store_details" className="modal modal-bottom sm:modal-middle">
          <div className="modal-box border border-restro-border-green dark:rounded-2xl">
            <div className="flex justify-between gap-4">
              <LanguageChanger className="rounded-lg px-2 py-2 transition active:scale-95 w-auto border border-restro-gray focus:border-restro-gray" />
              <div className="flex gap-4">
                <button
                  className="btn btn-circle bg-restro-bg-gray hover:bg-restro-button-hover"
                  onClick={btnShare}
                >
                  <IconShare stroke={iconStroke} />
                </button>
                <form method="dialog">
                  <button className="btn btn-circle bg-restro-bg-gray hover:bg-restro-button-hover">
                    <IconX stroke={iconStroke} />
                  </button>
                </form>
              </div>
            </div>
            {/* Phase 1: shared-device hygiene — end this guest session */}
            <button
              className="btn btn-ghost btn-sm w-full mt-3 border border-restro-border-green"
              onClick={btnStartFresh}
            >
              {t("menu.start_fresh")}
            </button>
            <div className="flex flex-col items-center mb-4 mt-10 gap-1 md:gap-4">
              {storeImage && (
                <img
                  src={getImageURL(storeImage)}
                  className="w-24 h-24 md:w-32 md:h-32 rounded-xl shadow-md"
                  alt={`${storeName} Logo`}
                />
              )}
              <h3 className="font-bold text-lg md:text-2xl mt-2">{storeName}</h3>
            </div>
            {address && (
              <div className="flex gap-2 items-start text-sm md:text-lg mt-2">
                <div>
                  <IconMapPin stroke={iconStroke} size={20} />
                </div>
                <p>{address}</p>
              </div>
            )}
            {email && (
              <a
                href={`mailto:${email}`}
                className="flex gap-2 items-center text-sm md:text-lg mt-2"
              >
                <div>
                  <IconMail stroke={iconStroke} size={20} />
                </div>
                <p>{email}</p>
              </a>
            )}
            {phone && (
              <a
                href={`tel:${phone}`}
                className="flex gap-2 items-center text-sm md:text-lg mt-2"
              >
                <div>
                  <IconPhone stroke={iconStroke} size={20} />
                </div>
                <p>{phone}</p>
              </a>
            )}
            <p className="text-xs text-gray-400 mt-6 break-all">{QR_MENU_LINK}</p>
          </div>
        </dialog>

        {/* item detail dialog */}
        <dialog id="modal_item_detail" className="modal modal-bottom sm:modal-middle">
          <div className="bg-white dark:bg-black border border-restro-border-green px-4 py-4 m-2 rounded-2xl">
            <div className="absolute top-4 right-4">
              <form method="dialog">
                <button className="btn btn-circle">
                  <IconX stroke={iconStroke} />
                </button>
              </form>
            </div>

            <div className="w-full flex gap-4">
              <div className="rounded-2xl w-32 h-32 object-cover relative bg-gray-200 flex items-center justify-center text-gray-500">
                {currentItem?.image ? (
                  <img
                    src={getImageURL(currentItem.image)}
                    alt={currentItem?.title}
                    className="w-full h-full absolute top-0 left-0 rounded-2xl object-cover z-0"
                  />
                ) : (
                  <IconCarrot />
                )}
              </div>
              <div className="flex-1">
                <p className="text-lg">{currentItem?.title}</p>
                {showPrices && (
                  <p className="text-sm font-bold" style={{ color: primaryColor }}>
                    {currency}
                    {currentItem?.price}
                  </p>
                )}
                {currentItem?.category_title && (
                  <p className="mt-2 text-xs text-gray-500">{currentItem.category_title}</p>
                )}
              </div>
            </div>

            <div className="my-4 flex flex-col sm:flex-row gap-2">
              {currentItem?.variants?.length > 0 && (
                <div className="flex-1">
                  <h3 className="font-semibold">{t("menu.variants")}</h3>
                  <div className="flex flex-col gap-2 mt-2">
                    {currentItem.variants.map((variant, index) => (
                      <label key={index} className="cursor-pointer label justify-start gap-2">
                        <input
                          type="radio"
                          className="radio"
                          name="variants"
                          id={`variant-${variant.id}`}
                          value={variant.id}
                          defaultChecked={index === 0}
                        />
                        <span className="label-text">
                          {variant.title}
                          {showPrices ? ` - ${currency}${variant.price}` : ""}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {currentItem?.addons?.length > 0 && (
                <div className="flex-1">
                  <h3 className="font-semibold">{t("menu.addons")}</h3>
                  <div className="flex flex-col gap-2 mt-2">
                    {currentItem.addons.map((addon, index) => (
                      <label key={index} className="cursor-pointer label justify-start gap-2">
                        <input
                          type="checkbox"
                          name="addons"
                          className="checkbox checkbox-sm"
                          value={addon.id}
                        />
                        <span className="label-text">
                          {addon.title}
                          {showPrices ? ` (+${currency}${addon.price})` : ""}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {isQrOrderEnabled && (
              <div className="modal-action flex justify-end w-full">
                <button
                  onClick={btnAddMenuItemToCartWithVariantsAndAddon}
                  className="w-full rounded-lg transition active:scale-95 px-6 py-2 text-white font-bold"
                  style={{ backgroundColor: primaryColor }}
                >
                  {t("menu.add_to_cart")}
                </button>
              </div>
            )}
          </div>
        </dialog>
      </div>
    </div>
  );
}
