import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconCarrot,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconMinus,
  IconNote,
  IconPlus,
  IconRefresh,
  IconShoppingCartX,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { iconStroke } from "../config/config";
import { getImageURL } from "../helpers/ImageHelper";
import { validatePhone } from "../utils/phoneValidator";
import GuestCheckoutPage from "./features/guest/GuestCheckoutPage";
import {
  fetchGuestMenu,
  getStoredSessionToken,
  makeIdempotencyKey,
  placeGuestOrder,
  quoteCart,
  saveGuestCart,
} from "./features/guest/guestApi";
import {
  buildPickupSlots,
  getPackingCharge,
  isTakeawayMode,
  isValidTakeawayPhone,
  normalizeTakeawayPhone,
} from "./features/guest/takeawayHelpers";
import "../i18n/features/guest";

/* Phase 1: cart scoped to this QR code — no mixing across restaurants. */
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

const CartPage = () => {
  const { t } = useTranslation("guest");
  const params = useParams();
  const qrcode = params.qrcode;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  // Phase 2: takeaway mode (path /takeaway/... or ?channel=takeaway / ?mode=takeaway)
  const isTakeaway = isTakeawayMode({ searchParams, pathname: location.pathname });

  const [cartItems, setCartItems] = useState([]);
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [placedOrder, setPlacedOrder] = useState(null);
  const [showPhoneFields, setShowPhoneFields] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  // Phase 2: takeaway checkout fields + store data for pickup slots / packing
  const [takeawayName, setTakeawayName] = useState("");
  const [takeawayPhone, setTakeawayPhone] = useState("");
  const [pickupTime, setPickupTime] = useState("ASAP");
  const [storeData, setStoreData] = useState(null);
  const [pickupSlots, setPickupSlots] = useState(() => buildPickupSlots(null));

  const nameRef = useRef(null);
  const phoneRef = useRef(null);
  const dialogNotesIndexRef = useRef();
  const dialogNotesTextRef = useRef();
  const idempotencyKeyRef = useRef(makeIdempotencyKey("order"));

  /* ------------------------------------------------------------------ */
  /* cart + server quote                                                */
  /* ------------------------------------------------------------------ */

  const requestPayload = useCallback(
    (items) =>
      items.map((item) => ({
        item_id: item.item_id ?? item.id,
        variant_id: item.variant_id ?? null,
        addon_ids: item.addons_ids ?? item.addon_ids ?? [],
        quantity: item.quantity ?? 1,
        notes: item.notes ?? null,
      })),
    []
  );

  const refreshQuote = useCallback(
    async (items) => {
      if (!items.length) {
        setQuote(null);
        setLoading(false);
        return;
      }
      try {
        const data = await quoteCart(qrcode, requestPayload(items), isTakeaway ? { channel: "takeaway" } : undefined);
        setQuote(data);
        setQuoteError(false);
      } catch (error) {
        setQuoteError(true);
      } finally {
        setLoading(false);
      }
    },
    [qrcode, requestPayload, isTakeaway]
  );

  useEffect(() => {
    const stored = readLocalCart(qrcode);
    setCartItems(stored);
    refreshQuote(stored);
  }, [refreshQuote]);

  // Phase 2: try to load store data for server pickup slots (degrade gracefully)
  useEffect(() => {
    if (!isTakeaway || !qrcode) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchGuestMenu(qrcode, null, { channel: "takeaway" });
        if (cancelled) return;
        setStoreData(data);
        setPickupSlots(buildPickupSlots(data));
      } catch (error) {
        /* generated slots already cover this */
      }
    })();
    return () => { cancelled = true; };
  }, [isTakeaway, qrcode]);

  const persistCart = useCallback(
    (items) => {
      writeLocalCart(qrcode, items);
      const token = getStoredSessionToken(qrcode);
      if (!token) return;
      saveGuestCart(qrcode, token, requestPayload(items)).catch(() => {
        /* the local copy stays authoritative for this device */
      });
    },
    [qrcode, requestPayload]
  );

  const updateCart = (items) => {
    setCartItems(items);
    persistCart(items);
    refreshQuote(items);
  };

  function removeItemFromCart(index) {
    updateCart(cartItems.filter((_, i) => i !== index));
  }

  function addCartItemQuantity(index) {
    const next = [...cartItems];
    next[index] = { ...next[index], quantity: (next[index].quantity || 1) + 1 };
    updateCart(next);
  }

  function minusCartItemQuantity(index) {
    const next = [...cartItems];
    const quantity = (next[index].quantity || 1) - 1;
    if (quantity <= 0) {
      updateCart(next.filter((_, i) => i !== index));
      return;
    }
    next[index] = { ...next[index], quantity };
    updateCart(next);
  }

  const btnOpenNotesModal = (index, notes) => {
    dialogNotesIndexRef.current.value = index;
    dialogNotesTextRef.current.value = notes || "";
    document.getElementById("modal-notes")?.showModal();
  };

  const btnAddNotes = () => {
    const index = Number(dialogNotesIndexRef.current.value);
    const notes = dialogNotesTextRef.current.value || null;
    const next = [...cartItems];
    next[index] = { ...next[index], notes };
    updateCart(next);
    document.getElementById("modal-notes")?.close();
  };

  /* ------------------------------------------------------------------ */
  /* order                                                              */
  /* ------------------------------------------------------------------ */

  const btnPlaceOrder = async () => {
    if (!cartItems.length) return;

    let customer = { name: null, phone: null };
    let pickup_time = null;
    if (isTakeaway) {
      // Phase 2: name + phone (10 digits) + pickup are all required.
      const name = takeawayName.trim();
      const phone = takeawayPhone.trim();
      if (!name) {
        toast.error(t("takeaway.name_required"));
        return;
      }
      if (!phone) {
        toast.error(t("takeaway.phone_required"));
        return;
      }
      if (!isValidTakeawayPhone(phone)) {
        toast.error(t("takeaway.phone_invalid"));
        return;
      }
      if (!pickupTime) {
        toast.error(t("takeaway.pickup_required"));
        return;
      }
      customer = { name, phone: normalizeTakeawayPhone(phone) };
      pickup_time = pickupTime;
    } else if (showPhoneFields) {
      const name = nameRef.current?.value || "";
      const phone = phoneRef.current?.value || "";

      if (!name.trim()) {
        toast.error(t("cart.name_required"));
        return;
      }
      if (!validatePhone(phone)) {
        toast.error(t("cart.valid_phone_error"));
        return;
      }
      customer = { name: name.trim(), phone: phone.trim() };
    }

    setPlacing(true);
    toast.loading(t("cart.please_wait"));
    try {
      const data = await placeGuestOrder(
        qrcode,
        requestPayload(cartItems),
        customer,
        idempotencyKeyRef.current,
        isTakeaway ? { channel: "takeaway", pickup_time } : undefined
      );
      toast.dismiss();
      toast.success(t("cart.order_success"));
      writeLocalCart(qrcode, []);
      setCartItems([]);
      setQuote(null);
      // Phase 2: takeaway orders land on the guest order status page.
      const orderId = data?.order?.id ?? data?.order_id ?? data?.id ?? null;
      if (isTakeaway && orderId) {
        navigate(`/m/${qrcode}/orders/${orderId}`);
        return;
      }
      setPlacedOrder(data);
    } catch (error) {
      toast.dismiss();
      const code = error?.response?.data?.code;
      const message =
        error?.response?.data?.message ||
        (code === "CART_EMPTY" ? t("cart.empty") : t("cart.something_went_wrong"));
      toast.error(message);
    } finally {
      setPlacing(false);
    }
  };

  /* ------------------------------------------------------------------ */
  /* rendering                                                          */
  /* ------------------------------------------------------------------ */

  const totals = quote?.totals;
  const payableFormatted = totals?.payable_total_formatted || "—";
  const currencySymbol = quote?.currency || "";
  const packingCharge = getPackingCharge(quote) ?? getPackingCharge(storeData);
  const packingFormatted =
    totals?.packing_charge_formatted ||
    (packingCharge != null && Number(packingCharge) > 0
      ? `${currencySymbol}${Number(packingCharge).toFixed(2)}`
      : null);

  const rejected = useMemo(() => quote?.rejected || [], [quote]);
  const menuBackPath = isTakeaway ? `/takeaway/${qrcode}` : `/m/${qrcode}`;

  if (showCheckout) {
    return (
      <GuestCheckoutPage
        qrcode={qrcode}
        items={cartItems}
        onBack={() => setShowCheckout(false)}
        onPaid={(checkout) => {
          if (checkout?.order_id) setPlacedOrder({ order: { id: checkout.order_id } });
        }}
      />
    );
  }

  if (placedOrder) {
    return (
      <div className="w-full min-h-screen flex items-center justify-center bg-gray-100 dark:bg-black p-4">
        <div className="bg-white dark:bg-restro-card-bg rounded-2xl p-6 text-center max-w-sm w-full border border-restro-border-green">
          <IconCheck size={54} className="text-restro-green mx-auto" />
          <p className="mt-3 font-semibold">{t("cart.order_success")}</p>
          {placedOrder.order?.id && (
            <p className="text-sm text-gray-500 mt-1">
              {t("status.order_number")} #{placedOrder.order.id}
            </p>
          )}
          {rejected.length > 0 && (
            <p className="text-xs text-gray-500 mt-2">{t("cart.unavailable_removed")}</p>
          )}
          <div className="flex flex-col gap-2 mt-4">
            <button
              onClick={() => navigate(menuBackPath)}
              className="bg-restro-green text-white px-5 py-2 rounded-lg"
            >
              {t("common.back")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="container w-full max-w-5xl mx-auto flex justify-center items-center">
        <div className="w-full mx-auto max-w-5xl bg-gray-50 dark:bg-black rounded-xl p-4 min-h-screen border border-restro-green-light">
          <div className="relative flex items-center justify-between p-4 shadow-md">
            <button
              className="absolute left-0 p-2"
              onClick={() => navigate(menuBackPath)}
              aria-label={t("common.back")}
            >
              <IconChevronLeft size={24} stroke={2} />
            </button>
            <h3 className="text-xl md:text-2xl font-bold text-center w-full">{t("cart.title")}</h3>
          </div>

          {isTakeaway && (
            <div className="mt-4 rounded-xl border border-restro-border-green bg-white dark:bg-black p-4">
              <h4 className="text-sm font-bold">{t("takeaway.checkout_title")}</h4>
              <p className="text-xs text-gray-500 mt-1">{t("takeaway.subtitle")}</p>
              <div className="grid gap-3 mt-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300" htmlFor="takeaway-name">
                    {t("cart.name_label")} *
                  </label>
                  <input
                    id="takeaway-name"
                    type="text"
                    value={takeawayName}
                    onChange={(e) => setTakeawayName(e.target.value)}
                    className="mt-1 text-sm w-full rounded-lg px-4 py-2 border border-restro-green dark:bg-black focus:outline-restro-border-green"
                    placeholder={t("cart.name_placeholder")}
                    autoComplete="name"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300" htmlFor="takeaway-phone">
                    {t("cart.phone_label")} *
                  </label>
                  <input
                    id="takeaway-phone"
                    type="tel"
                    inputMode="numeric"
                    value={takeawayPhone}
                    onChange={(e) => setTakeawayPhone(e.target.value)}
                    className="mt-1 text-sm w-full rounded-lg px-4 py-2 border border-restro-green dark:bg-black focus:outline-restro-border-green"
                    placeholder={t("cart.phone_placeholder")}
                    autoComplete="tel"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">{t("takeaway.phone_invalid")}</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300" htmlFor="takeaway-pickup">
                    {t("takeaway.pickup_time")} *
                  </label>
                  <select
                    id="takeaway-pickup"
                    value={pickupTime}
                    onChange={(e) => setPickupTime(e.target.value)}
                    className="mt-1 text-sm w-full rounded-lg px-4 py-2 border border-restro-green dark:bg-black focus:outline-restro-border-green"
                  >
                    {(pickupSlots || []).map((slot) => (
                      <option key={slot.value} value={slot.value}>
                        {slot.label}
                      </option>
                    ))}
                  </select>
                </div>
                {packingFormatted ? (
                  <p className="flex justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-300">{t("takeaway.packing_charge")}</span>
                    <span className="font-semibold">{packingFormatted}</span>
                  </p>
                ) : null}
              </div>
            </div>
          )}

          {/* cart items */}
          <div className="mt-4">
            {loading ? (
              <div className="flex items-center justify-center gap-2 text-gray-500 h-[60vh]">
                <IconRefresh className="animate-spin" size={20} stroke={iconStroke} />
                <span>{t("common.loading")}</span>
              </div>
            ) : cartItems.length > 0 ? (
              cartItems.map((item, i) => {
                const { title, image, notes } = item;
                const quantity = item.quantity || 1;
                const imageURL = getImageURL(image);
                const pricedLine = (quote?.lines || []).find(
                  (line) =>
                    line.item_id === (item.item_id ?? item.id) &&
                    (line.variant_id ?? null) === (item.variant_id ?? null)
                );

                return (
                  <div
                    key={i}
                    className="w-full bg-white dark:bg-black rounded-lg p-2 mb-2 md:mb-4 flex items-center justify-between"
                  >
                    <div className="flex items-start">
                      <div className="w-20 h-20 md:w-28 md:h-28 bg-gray-200 dark:bg-black rounded-lg overflow-hidden mr-4 md:mr-6 object-cover flex items-center justify-center text-gray-500 flex-shrink-0">
                        {image ? (
                          <img src={imageURL} alt={title} className="object-cover w-full h-full" />
                        ) : (
                          <IconCarrot size={24} />
                        )}
                      </div>
                      <div className="flex-grow">
                        <p className="text-sm font-semibold md:text-lg line-clamp-2 text-ellipsis">
                          {title}
                        </p>
                        <div className="text-xs text-gray-400 md:text-sm">
                          {item?.variant?.title && <p>{item.variant.title}</p>}
                          {item.addons?.length > 0 && (
                            <p>
                              {item.addons.length} {t("history.items")}
                            </p>
                          )}
                        </div>
                        <p className="text-sm md:text-lg">
                          {pricedLine
                            ? `${currencySymbol}${(pricedLine.line_total_minor / 100).toFixed(2)}`
                            : "—"}
                        </p>
                        {notes && (
                          <p className="text-xs text-gray-500 md:text-sm">
                            {t("cart.notes")}: {notes}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-center gap-2">
                      <div className="flex items-center">
                        <button
                          onClick={() => minusCartItemQuantity(i)}
                          className="btn btn-square btn-xs md:btn-sm rounded-lg"
                          aria-label="-"
                        >
                          <IconMinus stroke={iconStroke} size={14} />
                        </button>
                        <div className="text-center text-sm w-6 md:text-xl rounded-lg">{quantity}</div>
                        <button
                          onClick={() => addCartItemQuantity(i)}
                          className="btn btn-square btn-xs md:btn-sm rounded-lg"
                          aria-label="+"
                        >
                          <IconPlus stroke={iconStroke} size={14} />
                        </button>
                        <button
                          onClick={() => removeItemFromCart(i)}
                          className="text-restro-red hover:text-red-700 transition ml-4 w-4 h-4 md:w-8 md:h-8"
                          aria-label={t("common.cancel")}
                        >
                          <IconTrash stroke={iconStroke} className="w-full h-full" />
                        </button>
                      </div>

                      <button
                        onClick={() => btnOpenNotesModal(i, notes)}
                        className="text-sm transition active:scale-95 px-2 py-1 flex items-center gap-1 mt-4 ml-auto rounded-xl border border-restro-border-green bg-restro-card-bg hover:bg-restro-button-hover"
                      >
                        <IconNote size={18} stroke={iconStroke} />
                        <p className="text-sm">{t("cart.add_notes")}</p>
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="text-center text-gray-500 flex flex-col justify-center items-center h-[70vh] gap-4">
                <IconShoppingCartX size={50} />
                <p className="text-xl">{t("cart.empty")}</p>
                <p className="text-sm">{t("cart.empty_hint")}</p>
                <button
                  onClick={() => navigate(menuBackPath)}
                  className="bg-restro-green text-white px-5 py-2 rounded-lg"
                >
                  {t("menu.add")}
                </button>
              </div>
            )}
          </div>

          {/* server priced summary */}
          {cartItems.length > 0 && (
            <div className="join join-vertical w-full mt-4">
              <div className="collapse collapse-arrow join-item bg-white dark:bg-black">
                <input type="checkbox" className="peer" />
                <div className="collapse-title text-lg md:text-xl font-bold flex justify-between">
                  <span>{t("cart.payable_total")}</span>
                  <span className="text-restro-green font-bold">{payableFormatted}</span>
                </div>
                <div className="collapse-content space-y-2 text-sm md:text-md">
                  <div className="flex justify-between">
                    <span>{t("cart.items_total")}</span>
                    <span>{totals?.items_total_formatted || "—"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t("cart.tax_total")}</span>
                    <span>{totals?.tax_total_formatted || "—"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t("cart.service_charge_total")}</span>
                    <span>{totals?.service_charge_formatted || "—"}</span>
                  </div>
                  {isTakeaway && packingFormatted ? (
                    <div className="flex justify-between">
                      <span>{t("takeaway.packing_charge")}</span>
                      <span>{packingFormatted}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          )}

          {quoteError && (
            <p className="text-xs text-restro-red mt-2">{t("cart.something_went_wrong")}</p>
          )}

          {rejected.length > 0 && (
            <p className="text-xs text-gray-500 mt-2">{t("cart.unavailable_removed")}</p>
          )}

          <div className="h-28" />

          {/* checkout */}
          {cartItems.length > 0 && (
            <div className="fixed bottom-0 left-0 right-0 bg-white dark:bg-black shadow-lg p-4 flex justify-between items-center rounded-2xl max-w-5xl mx-auto">
              <button
                onClick={isTakeaway ? btnPlaceOrder : () => document.getElementById("modal-place-order")?.showModal()}
                disabled={placing}
                className="bg-restro-green text-white py-4 px-6 rounded-xl flex justify-between w-full items-center"
              >
                <p className="text-md font-bold md:text-lg">
                  {t("cart.total")} {payableFormatted}
                </p>
                <p className="text-white text-lg md:text-xl font-bold px-2 rounded-lg flex items-center">
                  {t("cart.checkout")} <IconChevronRight size={20} stroke={3} />
                </p>
              </button>
            </div>
          )}
        </div>

        {/* place order dialog */}
        <dialog id="modal-place-order" className="modal modal-bottom sm:modal-middle w-full mx-auto max-w-5xl">
          <div className="modal-box border border-restro-border-green dark:rounded-2xl">
            <div className="my-2 mx-auto w-full relative">
              <h3 className="text-center text-xl font-semibold">{t("cart.continue_as")}</h3>

              <div className="absolute top-0 right-0 text-red-400 cursor-pointer">
                <button onClick={() => document.getElementById("modal-place-order")?.close()}>
                  <IconX size={20} />
                </button>
              </div>

              <div className="flex flex-col justify-around mt-4">
                <button
                  className={`rounded-lg transition px-4 py-3 text-lg font-semibold border-2 ${
                    !showPhoneFields
                      ? "bg-white dark:bg-black border-restro-green text-restro-green shadow-sm"
                      : "bg-gray-100 dark:bg-black text-gray-600 hover:bg-gray-200"
                  }`}
                  onClick={() => setShowPhoneFields(false)}
                >
                  {t("cart.guest")}
                </button>

                <div className="relative flex items-center justify-center my-6">
                  <div className="border-t border-restro-green w-full" />
                  <span className="absolute bg-white dark:bg-black px-4 text-gray-500 text-sm">
                    {t("cart.or")}
                  </span>
                </div>

                <button
                  className={`rounded-lg transition px-4 py-3 text-lg font-semibold border-2 ${
                    showPhoneFields
                      ? "bg-white dark:bg-black border-restro-green text-restro-green shadow-sm"
                      : "bg-gray-100 dark:bg-black text-restro-text hover:bg-gray-200 border-restro-green"
                  }`}
                  onClick={() => setShowPhoneFields(true)}
                >
                  {t("cart.using_phone_number")}
                </button>
              </div>

              {showPhoneFields && (
                <div className="mt-6">
                  <label className="block text-sm font-medium text-gray-700">
                    {t("cart.name_label")}
                  </label>
                  <input
                    type="text"
                    ref={nameRef}
                    className="text-sm w-full rounded-lg px-4 py-2 border border-restro-green dark:bg-black focus:outline-restro-border-green"
                    placeholder={t("cart.name_placeholder")}
                  />
                  <label className="block text-sm font-medium text-gray-700 mt-4">
                    {t("cart.phone_label")}
                  </label>
                  <input
                    type="tel"
                    ref={phoneRef}
                    className="text-sm w-full rounded-lg px-4 py-2 border border-restro-green dark:bg-black focus:outline-restro-border-green"
                    placeholder={t("cart.phone_placeholder")}
                  />
                </div>
              )}
            </div>

            <div className="modal-action justify-center w-full">
              <button
                onClick={btnPlaceOrder}
                disabled={placing}
                className="rounded-lg transition active:scale-95 px-4 py-4 bg-restro-green text-white w-full text-xl font-semibold"
              >
                {placing ? t("cart.please_wait") : t("cart.place_order")}
              </button>
            </div>
          </div>
        </dialog>

        {/* notes dialog */}
        <dialog id="modal-notes" className="modal modal-bottom sm:modal-middle">
          <div className="modal-box border border-restro-border-green dark:rounded-2xl">
            <h3 className="font-bold text-lg">{t("cart.add_notes")}</h3>

            <div className="my-4">
              <input type="hidden" ref={dialogNotesIndexRef} />
              <label htmlFor="dialogNotesText" className="mb-1 block text-gray-500 text-sm">
                {t("cart.notes")}
              </label>
              <input
                ref={dialogNotesTextRef}
                type="text"
                name="dialogNotesText"
                id="dialogNotesText"
                maxLength={250}
                className="text-sm w-full rounded-lg px-4 py-2 border border-restro-green dark:bg-black focus:outline-restro-border-green"
                placeholder={t("cart.notes_placeholder")}
              />
            </div>

            <div className="modal-action">
              <button
                onClick={() => document.getElementById("modal-notes")?.close()}
                className="rounded-lg transition active:scale-95 px-4 py-3 bg-restro-gray hover:bg-restro-button-hover"
              >
                {t("common.close")}
              </button>
              <button
                onClick={btnAddNotes}
                className="rounded-lg transition active:scale-95 px-4 py-3 bg-restro-green text-white ml-3"
              >
                {t("common.save")}
              </button>
            </div>
          </div>
        </dialog>
      </div>
    </div>
  );
};

export default CartPage;
