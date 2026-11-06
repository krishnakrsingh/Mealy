/**
 * Takeaway helpers for the public takeaway ordering flow.
 *
 * Pure helpers only — no API client usage here, so this module stays
 * outside the api-layer gate. The backend takeaway contract is:
 *   - guest menu accepts ?channel=takeaway
 *   - place-order accepts channel + pickup_time and requires name/phone
 * Every function degrades gracefully when the store data is absent.
 */

/**
 * @param {{searchParams?: URLSearchParams|null, pathname?: string}} [ctx]
 * @returns {boolean} true when the current route/query asks for takeaway
 */
export function isTakeawayMode({ searchParams = null, pathname = "" } = {}) {
  if (typeof pathname === "string" && pathname.startsWith("/takeaway")) return true;
  const channel = searchParams?.get?.("channel");
  const mode = searchParams?.get?.("mode");
  return channel === "takeaway" || mode === "takeaway";
}

/**
 * Phone validation for takeaway checkout: exactly 10 digits.
 * A leading country code (91) is tolerated and stripped.
 *
 * @param {string} phone
 * @returns {boolean}
 */
export function isValidTakeawayPhone(phone) {
  if (!phone || typeof phone !== "string") return false;
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^\d{10}$/.test(digits);
}

/**
 * Normalise the phone for the order payload: digits only, 10 digit core.
 *
 * @param {string} phone
 * @returns {string}
 */
export function normalizeTakeawayPhone(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

/**
 * Read the takeaway packing charge from any of the server shapes.
 * @param {object|null} data
 * @returns {number|null}
 */
export function getPackingCharge(data) {
  const candidates = [
    data?.takeaway?.packing_charge,
    data?.takeaway?.packingCharge,
    data?.storeSettings?.packing_charge,
    data?.storeSettings?.takeaway_packing_charge,
    data?.config?.packing_charge,
    data?.packing_charge,
    data?.totals?.packing_charge,
    data?.totals?.packing_charge_minor != null ? data.totals.packing_charge_minor / 100 : undefined,
  ];
  for (const value of candidates) {
    const num = Number(value);
    if (value !== undefined && value !== null && !Number.isNaN(num)) return num;
  }
  return null;
}

/**
 * Read server-provided pickup slots, if any.
 * @param {object|null} data
 * @returns {Array<{value:string,label:string}>|null}
 */
export function getServerPickupSlots(data) {
  const raw =
    data?.takeaway?.pickup_slots ||
    data?.takeaway?.slots ||
    data?.storeSettings?.pickup_slots ||
    data?.config?.pickup_slots ||
    data?.pickup_slots ||
    null;
  if (!Array.isArray(raw) || !raw.length) return null;
  const slots = raw
    .map((slot) => {
      if (typeof slot === "string") return { value: slot, label: slot };
      return { value: slot?.value ?? slot?.iso ?? slot?.time ?? null, label: slot?.label ?? slot?.time ?? null };
    })
    .filter((s) => s.value);
  return slots.length ? slots : null;
}

/**
 * Build pickup slots: ASAP + 30-minute intervals for the next 3 hours.
 * Uses server slots when available, otherwise generates them locally.
 *
 * @param {object|null} [data] store/menu payload that may carry slots
 * @param {Date} [now]
 * @returns {Array<{value:string,label:string}>}
 */
export function buildPickupSlots(data = null, now = new Date()) {
  const serverSlots = getServerPickupSlots(data);
  if (serverSlots) return serverSlots;

  const slots = [{ value: "ASAP", label: "ASAP (20–30 min)" }];
  try {
    const start = new Date(now.getTime());
    start.setSeconds(0, 0);
    // Round up to the next 30-minute boundary, at least 30 min from now.
    const minutes = start.getMinutes();
    const remainder = minutes % 30;
    start.setMinutes(minutes + (remainder === 0 ? 30 : 30 - remainder));
    if (start.getTime() < now.getTime() + 30 * 60 * 1000) {
      start.setTime(now.getTime() + 30 * 60 * 1000);
      start.setSeconds(0, 0);
      const m = start.getMinutes();
      start.setMinutes(m + (30 - (m % 30)) % 30);
    }
    for (let i = 0; i < 6; i += 1) {
      const slotDate = new Date(start.getTime() + i * 30 * 60 * 1000);
      const label = slotDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      slots.push({ value: slotDate.toISOString(), label });
    }
  } catch (error) {
    /* return at least ASAP */
  }
  return slots;
}

/**
 * Format a pickup/eta value for display. Returns "—" when absent.
 * @param {string|number|null} value
 * @returns {string}
 */
export function formatPickupValue(value) {
  if (!value) return "—";
  if (String(value).toUpperCase() === "ASAP") return "ASAP";
  try {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString();
  } catch (error) {
    return String(value);
  }
}
