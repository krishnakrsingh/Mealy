/**
 * Send a bill to the guest over WhatsApp (feature 15.13).
 *
 * The delivery itself goes through `notification_channel.service`, so the same
 * honesty rules apply: the sandbox provider records the message and reports
 * `queued`, it never claims the guest received it. A tenant with live Twilio
 * credentials gets the real Twilio status back.
 *
 * Every attempt is written to `notification_logs` (`event_key = bill.whatsapp`)
 * so the outlet can prove what was sent, to which number, and with which
 * provider outcome.
 */

const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const channels = require("./notification_channel.service");
const notifications = require("./notification.service");
const invoices = require("./invoice.service");

let _audit = null;
function audit() {
  if (!_audit) _audit = require("./audit.service");
  return _audit;
}

const EVENT_KEY = "bill.whatsapp";

/* ========================================================================== */
/* Pure helpers                                                               */
/* ========================================================================== */

/**
 * Normalise a phone number to the shape a provider expects.
 * @param {string} value
 * @returns {{ ok:boolean, phone:string, reason?:string }}
 */
function normalisePhone(value) {
  const raw = String(value || "").trim();
  if (!raw) return { ok: false, phone: "", reason: "NO_DESTINATION" };
  const plus = raw.startsWith("+");
  const digits = raw.replace(/[^0-9]/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { ok: false, phone: "", reason: "INVALID_PHONE" };
  }
  return { ok: true, phone: `${plus ? "+" : ""}${digits}` };
}

/**
 * The phone a bill should go to: the explicit override wins, then the invoice,
 * then the first order's customer.
 */
function resolveBillPhone(invoice, override = null) {
  const candidates = [
    override,
    invoice && invoice.customer_phone,
    invoice && Array.isArray(invoice.orders) && invoice.orders[0] && invoice.orders[0].customer_phone,
    invoice && invoice.customer_id,
  ];
  for (const candidate of candidates) {
    const phone = normalisePhone(candidate);
    if (phone.ok) return phone;
  }
  return { ok: false, phone: "", reason: "NO_DESTINATION" };
}

/**
 * The WhatsApp body of a bill.
 *
 * @param {object} invoice  the shape returned by `getInvoiceDetailDB`
 * @param {object} [options] { storeName, currency, locale, paymentLink }
 * @returns {string}
 */
function buildBillMessage(invoice, options = {}) {
  const currency = options.currency || "INR";
  const store = String(options.storeName || "RestroPro").trim() || "RestroPro";
  const lines = [];
  const billNumber = invoice.bill_number || invoice.id;
  const date = invoice.created_at ? String(invoice.created_at).slice(0, 10) : "";

  lines.push(`*${store}*`);
  lines.push(`Bill #${billNumber}${date ? ` - ${date}` : ""}`);
  lines.push("");

  const items = Array.isArray(invoice.items) ? invoice.items : [];
  for (const item of items) {
    const quantity = Number(item.quantity) || 1;
    const title = item.item_title || item.title || `Item ${item.item_id || ""}`.trim();
    const unitMinor =
      item.unit_price_minor !== undefined && item.unit_price_minor !== null
        ? Number(item.unit_price_minor)
        : money.toMinor(item.price !== undefined ? item.price : item.unit_price);
    const lineMinor = item.line_total_minor !== undefined && item.line_total_minor !== null
      ? Number(item.line_total_minor)
      : unitMinor * quantity;
    lines.push(`${quantity} x ${title} - ${money.format(lineMinor, currency)}`);
  }
  if (!items.length) lines.push("(no item lines recorded)");
  lines.push("");

  const subtotal = Number(invoice.sub_total_minor) || 0;
  const tax = Number(invoice.tax_minor) || 0;
  const service = invoice.service_charge_minor !== undefined
    ? Number(invoice.service_charge_minor) || 0
    : money.toMinor(invoice.service_charge_total);
  const discount = Number(invoice.discount_minor) || 0;
  const total = Number(invoice.total_minor) || 0;
  const paid = Number(invoice.paid_minor) || 0;
  const due = Math.max(0, total - paid);

  lines.push(`Subtotal: ${money.format(subtotal, currency)}`);
  if (discount > 0) lines.push(`Discount: -${money.format(discount, currency)}`);
  if (service > 0) lines.push(`Service charge: ${money.format(service, currency)}`);
  lines.push(`Tax: ${money.format(tax, currency)}`);
  lines.push(`*Total: ${money.format(total, currency)}*`);
  if (paid > 0) lines.push(`Paid: ${money.format(paid, currency)}`);
  if (due > 0) lines.push(`Due: ${money.format(due, currency)}`);
  if (options.paymentLink) lines.push("", `Pay online: ${options.paymentLink}`);

  lines.push("", "Thank you for dining with us.");

  // FEA-06 guest loop: feedback link + loyalty CTA (staff-free follow-through).
  const billId = invoice.bill_number || invoice.id;
  const feedbackLink = options.feedbackLink || (billId ? `${options.baseUrl || ""}/feedback/${billId}`.replace("//", "/") : null);
  if (feedbackLink) lines.push("", `Rate your meal: ${feedbackLink}`);
  const loyaltyLink = options.loyaltyJoinUrl || `${options.baseUrl || ""}/loyalty/join`.replace("//", "/");
  if (loyaltyLink) lines.push(`Join loyalty and earn on your next visit: ${loyaltyLink}`);
  return lines.join("\n");
}

/* ========================================================================== */
/* Delivery                                                                   */
/* ========================================================================== */

/**
 * Deliver the bill of one invoice over WhatsApp.
 *
 * @param {number} tenantId
 * @param {number|string} invoiceId
 * @param {object} [payload] { phone, note }
 * @param {object} [ctx]     { username, ip }
 */
exports.sendBillWhatsAppDB = async (tenantId, invoiceId, payload = {}, ctx = {}) => {
  const invoice = await invoices.getInvoiceDetailDB(tenantId, invoiceId);
  const phone = resolveBillPhone(invoice, payload.phone);
  if (!phone.ok) {
    throw AppError.badRequest(
      phone.reason === "INVALID_PHONE" ? "INVALID_PHONE" : "NO_DESTINATION",
      phone.reason === "INVALID_PHONE"
        ? "The phone number is not a valid destination"
        : "This bill has no customer phone number; supply one explicitly"
    );
  }

  const body = buildBillMessage(invoice, {
    storeName: payload.store_name || payload.storeName,
    currency: payload.currency,
    paymentLink: payload.payment_link || payload.paymentLink,
    baseUrl: payload.base_url || payload.baseUrl,
    feedbackLink: payload.feedback_link || payload.feedbackLink,
    loyaltyJoinUrl: payload.loyalty_join_url || payload.loyaltyJoinUrl,
  });

  const result = await channels.dispatch({
    tenantId,
    channel: "whatsapp",
    to: phone.phone,
    subject: `Bill ${invoice.bill_number || invoice.id}`,
    body,
    meta: { invoice_id: Number(invoiceId), source: "bill_delivery" },
  });

  const logId = await notifications.writeLog(tenantId, {
    channel: "whatsapp",
    eventKey: EVENT_KEY,
    recipient: invoice.customer_name || null,
    destination: phone.phone,
    status: result.status,
    provider: result.provider,
    providerMessageId: result.providerMessageId,
    error: result.error,
    cost: result.cost,
    meta: {
      invoice_id: Number(invoiceId),
      bill_number: invoice.bill_number || null,
      sandbox: Boolean(result.meta && result.meta.sandbox),
      note: payload.note || null,
    },
  });

  try {
    await audit().record(
      {
        action: audit().ACTIONS.UPDATE,
        entity: "invoice",
        entity_id: Number(invoiceId),
        summary: `Bill sent over WhatsApp (${result.status})`,
        meta: {
          destination: phone.phone,
          provider: result.provider,
          provider_message_id: result.providerMessageId,
          log_id: logId,
        },
      },
      { tenant_id: tenantId, username: ctx.username }
    );
  } catch (e) {
    /* audit must not break the delivery record */
  }

  return {
    invoice_id: Number(invoiceId),
    bill_number: invoice.bill_number || null,
    to: phone.phone,
    channel: "whatsapp",
    status: result.status,
    provider: result.provider,
    provider_message_id: result.providerMessageId,
    sandbox: Boolean(result.meta && result.meta.sandbox),
    error: result.error || null,
    log_id: logId,
    message: body,
  };
};

exports.EVENT_KEY = EVENT_KEY;
exports.normalisePhone = normalisePhone;
exports.resolveBillPhone = resolveBillPhone;
exports.buildBillMessage = buildBillMessage;

/* -------------------------------------------------------------------------- */
/* FEA-06: auto-send the WhatsApp bill on `order.paid` (guest loop)            */
/* -------------------------------------------------------------------------- */

/**
 * Normalise an `order.paid` payload for auto-bill delivery.
 * @param {object} payload
 * @returns {{tenantId:number, invoiceId:number|null, phone:string|null, orderId:number|null, amountMinor:number|null}}
 */
function normalizeOrderPaidPayload(payload = {}) {
  const tenantId = Number(payload.tenant_id ?? payload.tenantId ?? 0);
  const invoiceId = payload.invoice_id ?? payload.invoiceId ?? null;
  const orderId = payload.order_id ?? payload.orderId ?? null;
  const phone = payload.customer_phone ?? payload.phone ?? payload.customer_id ?? null;
  let amountMinor = payload.amount_minor ?? payload.total_minor ?? payload.paid_amount_minor ?? null;
  if (amountMinor === null || amountMinor === undefined) {
    const major = payload.amount ?? payload.total ?? payload.paid_amount ?? null;
    amountMinor = major === null || major === undefined ? null : money.toMinor(major);
  }
  return {
    tenantId,
    invoiceId: invoiceId ? Number(invoiceId) : null,
    orderId: orderId ? Number(orderId) : null,
    phone: phone ? String(phone) : null,
    amountMinor: amountMinor === null || amountMinor === undefined ? null : Number(amountMinor),
  };
}

/**
 * Handle `order.paid`: auto-send the WhatsApp bill (with the feedback link +
 * loyalty CTA built into the message). Pure orchestration — `deps.send` is
 * injectable for tests; the default is the real delivery.
 * @param {object} payload the `order.paid` payload
 * @param {{send?:Function, baseUrl?:string, feedbackLink?:string, loyaltyJoinUrl?:string}} [deps]
 * @returns {Promise<object>} what happened
 */
async function handleOrderPaidAutoBill(payload = {}, deps = {}) {
  const order = normalizeOrderPaidPayload(payload);
  if (!order.tenantId) return { skipped: "NO_TENANT" };
  if (!order.invoiceId) return { skipped: "NO_INVOICE" };
  if (!order.phone) return { skipped: "NO_CUSTOMER" };
  const send = deps.send || ((tenantId, invoiceId, opts) => require("./bill_delivery.service").sendBillWhatsAppDB(tenantId, invoiceId, opts, {}));
  try {
    const result = await send(order.tenantId, order.invoiceId, {
      phone: order.phone,
      base_url: deps.baseUrl,
      feedback_link: deps.feedbackLink,
      loyalty_join_url: deps.loyaltyJoinUrl,
      auto: true,
    });
    return { sent: true, ...result };
  } catch (error) {
    console.error("[bill_delivery] auto-send on order.paid failed:", error && error.message ? error.message : error);
    return { skipped: "SEND_FAILED", error: error && error.message ? String(error.message) : "SEND_FAILED" };
  }
}

/**
 * Subscribe the auto-bill handler to `order.paid` (events.service pattern).
 * @param {{send?:Function, baseUrl?:string}} [deps]
 * @returns {Function} unsubscribe function
 */
function registerAutoBillSubscriber(deps = {}) {
  let events;
  try {
    events = require("./events.service");
  } catch (e) {
    return () => {};
  }
  return events.on(
    "order.paid",
    async (payload) => {
      try {
        await handleOrderPaidAutoBill(payload, deps);
      } catch (error) {
        console.error("[bill_delivery] order.paid subscriber failed:", error && error.message ? error.message : error);
      }
    },
    { name: "bill_delivery.auto_whatsapp" }
  );
}

// Register the subscriber as soon as the module is loaded (mirrors loyalty/crm).
try {
  registerAutoBillSubscriber();
} catch (e) {
  /* events bus unavailable at require time — delivery still works manually */
}

exports.normalizeOrderPaidPayload = normalizeOrderPaidPayload;
exports.handleOrderPaidAutoBill = handleOrderPaidAutoBill;
exports.registerAutoBillSubscriber = registerAutoBillSubscriber;
