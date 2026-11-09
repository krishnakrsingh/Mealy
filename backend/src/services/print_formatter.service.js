/**
 * Print formatter.
 *
 * Pure module: turns an order / invoice / KOT payload into a structured
 * document (header, item lines, totals breakdown, tax lines, footer, QR).
 * The same document feeds the browser print path (plain text lines) and the
 * ESC/POS renderer (rich blocks), so both always agree.
 *
 * No database, no clock, no randomness: `now` is injectable.
 */

const money = require("../utils/money");

const DEFAULT_WIDTH = 42;
const DEFAULT_CURRENCY = "INR";

/**
 * Strip printer command / C0-C1 control characters from user supplied text.
 *
 * A formatter string is one print row, so every line break / tab collapses to
 * a space; all other control bytes (ESC 0x1B, GS 0x1D, FS, NUL, CAN, FF, DEL
 * and C1 controls) are removed so a malicious item title / note / customer
 * or table name cannot inject ESC-POS commands through the rendered
 * document. Printable characters (including non-ASCII glyphs that the ESC-POS
 * encoder later maps to the printer code page) are preserved.
 *
 * @param {*} value
 * @returns {string}
 */
function sanitizePrintText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[\r\n\t\v\f]+/g, " ")
    .replace(/[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g, "");
}

/**
 * Same stripping as {@link sanitizePrintText} but line breaks are preserved
 * (for multi-line templates and header/footer bodies).
 *
 * @param {*} value
 * @returns {string}
 */
function sanitizePrintTextMultiline(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "");
}

/**
 * Format minor units as a plain decimal string with thousand separators.
 * Deliberately not Intl based: the output must be identical on every host.
 * @param {number} minor
 * @returns {string}
 */
function formatAmount(minor) {
  const value = money.toMajor(Math.round(Number(minor) || 0), DEFAULT_CURRENCY);
  const negative = value < 0;
  const fixed = Math.abs(value).toFixed(2);
  const [whole, fraction] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}.${fraction}`;
}

/**
 * Format a date as DD/MM/YYYY HH:MM using UTC-stable parts of the given value.
 * @param {Date|string|number} value
 * @returns {string}
 */
function formatDateTime(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}` +
    ` ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  );
}

/**
 * Pad a left aligned label so a right aligned value sits at the edge.
 * @param {string} left
 * @param {string} right
 * @param {number} width
 */
function padRow(left, right, width) {
  const l = sanitizePrintText(left ?? "");
  const r = sanitizePrintText(right ?? "");
  if (!r) return l;
  if (l.length + r.length + 1 > width) return l;
  return l + " ".repeat(width - l.length - r.length) + r;
}

/**
 * Normalise the incoming order payload.
 * Accepts both snake_case (API) and camelCase shapes.
 */
function normalisePayload(payload = {}) {
  const order = payload.order || payload.invoice || {};
  const items = Array.isArray(payload.items)
    ? payload.items
    : Array.isArray(order.items)
      ? order.items
      : [];

  const normalisedItems = items.map((item) => ({
    title: sanitizePrintText(item.title || item.name || item.item_title || "Item") || "Item",
    variant: item.variant || item.variant_title ? sanitizePrintText(item.variant || item.variant_title) : null,
    quantity: Number(item.quantity) || 1,
    priceMinor: Math.round(Number(item.price_minor ?? item.priceMinor ?? item.price ?? 0) || 0),
    addons: (Array.isArray(item.addons) ? item.addons : [])
      .map((addon) => ({
        title: sanitizePrintText(addon.title || addon.name || "Addon") || "Addon",
        priceMinor: Math.round(Number(addon.price_minor ?? addon.priceMinor ?? addon.price ?? 0) || 0),
      })),
    notes: item.notes ? sanitizePrintText(item.notes) : null,
  }));

  const taxLines = (payload.taxes || payload.tax_lines || []).map((line) => ({
    name: sanitizePrintText(line.name || line.title || "Tax") || "Tax",
    amount_minor: Math.round(Number(line.amount_minor ?? line.amountMinor ?? line.amount ?? 0) || 0),
    rate: line.rate ?? null,
  }));

  const subtotalMinor = Math.round(
    Number(payload.subtotal_minor ?? payload.sub_total_minor ?? payload.sub_total ?? 0) || 0
  );
  const taxTotalMinor = Math.round(
    Number(payload.tax_total_minor ?? payload.tax_total ?? 0) || 0
  );
  const serviceChargeMinor = Math.round(
    Number(payload.service_charge_minor ?? payload.serviceChargeMinor ?? 0) || 0
  );
  const discountMinor = Math.round(
    Number(payload.discount_minor ?? payload.discount ?? 0) || 0
  );
  const totalMinor = Math.round(
    Number(payload.total_minor ?? payload.total ?? 0) || 0
  );

  const rawStore = payload.store || {};
  const store = {
    ...rawStore,
    name: rawStore.name != null ? sanitizePrintText(rawStore.name) : null,
    address: rawStore.address != null ? sanitizePrintTextMultiline(rawStore.address) : null,
    phone: rawStore.phone != null ? sanitizePrintText(rawStore.phone) : null,
    gstin: rawStore.gstin != null ? sanitizePrintText(rawStore.gstin) : null,
  };
  const rawPayment = payload.payment || null;
  const payment = rawPayment
    ? {
        ...rawPayment,
        method: rawPayment.method != null ? sanitizePrintText(rawPayment.method) : null,
        reference: rawPayment.reference != null ? sanitizePrintText(rawPayment.reference) : null,
      }
    : null;
  const rawQr = payload.qr || null;
  const qr = rawQr
    ? { ...rawQr, payload: rawQr.payload != null ? sanitizePrintTextMultiline(rawQr.payload) : null }
    : null;

  return {
    store,
    order: {
      id: order.id ?? payload.order_id ?? null,
      token: order.token_no ?? order.token ?? payload.token_no ?? null,
      date: order.date ?? payload.date ?? null,
      customer:
        order.customer_name || order.customer || payload.customer_name
          ? sanitizePrintText(order.customer_name || order.customer || payload.customer_name)
          : null,
      customerType:
        order.customer_type || payload.customer_type
          ? sanitizePrintText(order.customer_type || payload.customer_type)
          : null,
      table:
        order.table_title || order.table || payload.table_title
          ? sanitizePrintText(order.table_title || order.table || payload.table_title)
          : null,
      deliveryType:
        order.delivery_type || payload.delivery_type
          ? sanitizePrintText(order.delivery_type || payload.delivery_type)
          : null,
      cashier: order.created_by || payload.cashier ? sanitizePrintText(order.created_by || payload.cashier) : null,
      notes: order.notes || payload.order_notes ? sanitizePrintText(order.notes || payload.order_notes) : null,
      outlet: order.outlet_name || payload.outlet_name ? sanitizePrintText(order.outlet_name || payload.outlet_name) : null,
    },
    items: normalisedItems,
    taxLines,
    subtotalMinor,
    taxTotalMinor,
    serviceChargeMinor,
    discountMinor,
    totalMinor,
    currency: payload.currency || DEFAULT_CURRENCY,
    qr,
    payment,
  };
}

/**
 * Format a receipt document.
 *
 * @param {object} payload order / invoice payload
 * @param {object} [options]
 * @param {number} [options.width=42] characters per line
 * @param {boolean} [options.showStoreDetails=true]
 * @param {boolean} [options.showCustomerDetails=true]
 * @param {boolean} [options.showNotes=true]
 * @param {string} [options.header] extra header lines
 * @param {string} [options.footer] extra footer lines
 * @param {boolean} [options.includeQr=true]
 * @returns {object} structured document
 */
function formatReceipt(payload = {}, options = {}) {
  const width = Number(options.width) || DEFAULT_WIDTH;
  const data = normalisePayload(payload);
  const showStoreDetails = options.showStoreDetails !== false;
  const showCustomerDetails = options.showCustomerDetails !== false;
  const showNotes = options.showNotes !== false;

  const lines = [];
  const blocks = [];

  const push = (text, opts = {}) => {
    const cleaned = sanitizePrintText(text ?? "");
    lines.push(cleaned);
    blocks.push({ type: "text", text: cleaned, align: opts.align || "left", bold: !!opts.bold });
  };
  const pushRow = (left, right, opts = {}) => {
    const cleanedLeft = sanitizePrintText(left ?? "");
    const cleanedRight = sanitizePrintText(right ?? "");
    lines.push(padRow(cleanedLeft, cleanedRight, width));
    blocks.push({ type: "row", left: cleanedLeft, right: cleanedRight, align: opts.align || "left", bold: !!opts.bold });
  };
  const pushDivider = (char = "-") => {
    const cleaned = sanitizePrintText(char || "-") || "-";
    const dividerChar = cleaned[0] || "-";
    lines.push(dividerChar.repeat(width));
    blocks.push({ type: "divider", char: dividerChar });
  };

  if (showStoreDetails) {
    const storeName = data.store.name || "";
    if (storeName) push(storeName, { align: "center", bold: true });
    const address = data.store.address || "";
    if (address) {
      for (const part of String(address).split(/\r?\n/)) {
        if (part.trim()) push(part.trim(), { align: "center" });
      }
    }
    const contact = [];
    if (data.store.phone) contact.push(`Ph: ${data.store.phone}`);
    if (data.store.gstin) contact.push(`GSTIN: ${data.store.gstin}`);
    if (contact.length) push(contact.join("  "), { align: "center" });
  }

  const extraHeader = String(options.header || "").trim();
  if (extraHeader) {
    for (const part of extraHeader.split(/\r?\n/)) {
      if (part.trim()) push(part.trim(), { align: "center" });
    }
  }

  pushDivider();

  const tokenValue = data.order.token === null || data.order.token === undefined ? "-" : String(data.order.token);
  pushRow("Token: " + tokenValue, data.order.table ? `Table: ${data.order.table}` : "");

  const dateText = formatDateTime(data.order.date);
  pushRow(dateText ? `Date: ${dateText}` : "Date: -", data.order.cashier ? `By: ${data.order.cashier}` : "");

  if (showCustomerDetails && data.order.customer) {
    pushRow(`Customer: ${data.order.customer}`, data.order.deliveryType ? String(data.order.deliveryType).toUpperCase() : "");
  }
  if (showCustomerDetails && data.order.customerType) {
    pushRow(`Type: ${data.order.customerType}`, data.order.outlet ? `Outlet: ${data.order.outlet}` : "");
  }

  pushDivider();

  for (const item of data.items) {
    const label = `${item.quantity} x ${item.title}${item.variant ? ` (${item.variant})` : ""}`;
    pushRow(label, formatAmount(item.priceMinor * item.quantity));
    for (const addon of item.addons) {
      pushRow(`  + ${addon.title}`, formatAmount(addon.priceMinor));
    }
    if (showNotes && item.notes) {
      push(`  * ${item.notes}`);
    }
  }

  pushDivider();

  pushRow("Subtotal", formatAmount(data.subtotalMinor));
  if (data.discountMinor) {
    pushRow("Discount", `-${formatAmount(data.discountMinor)}`);
  }
  if (data.serviceChargeMinor) {
    pushRow("Service Charge", formatAmount(data.serviceChargeMinor));
  }
  for (const tax of data.taxLines) {
    pushRow(`Tax ${tax.name}`, formatAmount(tax.amount_minor));
  }
  if (!data.taxLines.length && data.taxTotalMinor) {
    pushRow("Tax", formatAmount(data.taxTotalMinor));
  }
  pushRow("TOTAL", formatAmount(data.totalMinor), { bold: true });

  pushDivider();

  const extraFooter = String(options.footer || "").trim();
  if (extraFooter) {
    for (const part of extraFooter.split(/\r?\n/)) {
      if (part.trim()) push(part.trim(), { align: "center" });
    }
  }

  if (data.payment && data.payment.method) {
    pushRow("Paid by", String(data.payment.method).toUpperCase());
  }
  if (data.payment && data.payment.reference) {
    pushRow("Ref", String(data.payment.reference));
  }

  let qr = null;
  if (options.includeQr !== false && data.qr && data.qr.payload) {
    qr = { payload: String(data.qr.payload), size: data.qr.size || 6 };
    push("[ QR CODE ]", { align: "center" });
    push(String(data.qr.payload), { align: "center" });
  }

  push("Thank you - visit again!", { align: "center" });

  return {
    documentType: "receipt",
    title: data.store.name || "Receipt",
    width,
    meta: {
      orderId: data.order.id,
      token: data.order.token,
      date: data.order.date,
      customer: data.order.customer,
      table: data.order.table,
      currency: data.currency,
      itemCount: data.items.reduce((sum, item) => sum + item.quantity, 0),
    },
    totals: {
      subtotalMinor: data.subtotalMinor,
      discountMinor: data.discountMinor,
      serviceChargeMinor: data.serviceChargeMinor,
      taxMinor: data.taxTotalMinor,
      totalMinor: data.totalMinor,
    },
    taxes: data.taxLines,
    lines,
    blocks,
    qr,
  };
}

/**
 * Format a kitchen order ticket.
 *
 * @param {object} payload
 * @param {object} [options]
 * @returns {object} structured document
 */
function formatKot(payload = {}, options = {}) {
  const width = Number(options.width) || DEFAULT_WIDTH;
  const station = payload.station || {};
  const order = payload.order || {};
  const batch = payload.batch || {};

  const items = (Array.isArray(payload.items) ? payload.items : []).map((item) => ({
    title: sanitizePrintText(item.title || "Item") || "Item",
    variant: item.variant || item.variant_title ? sanitizePrintText(item.variant || item.variant_title) : null,
    quantity: Number(item.quantity) || 1,
    notes: item.notes ? sanitizePrintText(item.notes) : null,
    addons: Array.isArray(item.addons)
      ? item.addons.map((addon) =>
          typeof addon === "string"
            ? sanitizePrintText(addon) || "Addon"
            : sanitizePrintText(addon.title || addon.name || "Addon") || "Addon"
        )
      : [],
  }));

  const lines = [];
  const blocks = [];
  const push = (text, opts = {}) => {
    const cleaned = sanitizePrintText(text ?? "");
    lines.push(cleaned);
    blocks.push({ type: "text", text: cleaned, align: opts.align || "left", bold: !!opts.bold });
  };
  const pushRow = (left, right, opts = {}) => {
    const cleanedLeft = sanitizePrintText(left ?? "");
    const cleanedRight = sanitizePrintText(right ?? "");
    lines.push(padRow(cleanedLeft, cleanedRight, width));
    blocks.push({ type: "row", left: cleanedLeft, right: cleanedRight, align: opts.align || "left", bold: !!opts.bold });
  };
  const pushDivider = (char = "-") => {
    const cleaned = sanitizePrintText(char || "-") || "-";
    const dividerChar = cleaned[0] || "-";
    lines.push(dividerChar.repeat(width));
    blocks.push({ type: "divider", char: dividerChar });
  };

  push("KITCHEN TICKET", { align: "center", bold: true });
  pushDivider();
  pushRow(`Station: ${station.name || "-"}`, batch.kot_number ? `KOT: ${batch.kot_number}` : "");
  pushRow(`Token: ${order.token_no ?? order.token ?? "-"}`, order.id ? `Order: ${order.id}` : "");
  const dateText = formatDateTime(batch.sent_at || order.date);
  if (dateText) pushRow(`Time: ${dateText}`, "");
  if (batch.priority && batch.priority !== "normal") {
    pushRow("Priority: RUSH", "", { bold: true });
  }
  pushDivider();

  for (const item of items) {
    push(`${item.quantity} x ${item.title}${item.variant ? ` (${item.variant})` : ""}`);
    for (const addon of item.addons) push(`   + ${addon}`);
    if (item.notes) push(`   * ${item.notes}`);
  }

  pushDivider();

  const estimateSeconds = Number(payload.prep_seconds_estimate) || 0;
  if (estimateSeconds > 0) {
    pushRow(`Prep estimate: ${Math.round(estimateSeconds / 60)} min`, `Items: ${items.length}`);
  } else {
    pushRow("", `Items: ${items.length}`);
  }

  const footer = String(options.footer || payload.footer || "").trim();
  if (footer) {
    for (const part of footer.split(/\r?\n/)) {
      if (part.trim()) push(part.trim(), { align: "center" });
    }
  }

  return {
    documentType: "kot",
    title: sanitizePrintText(`KOT ${batch.kot_number || ""}`).trim(),
    width,
    meta: {
      stationId: station.id ?? null,
      stationName: station.name != null ? sanitizePrintText(station.name) : null,
      kotNumber: batch.kot_number != null ? sanitizePrintText(batch.kot_number) : null,
      orderId: order.id ?? null,
      token: order.token_no ?? order.token ?? null,
      priority: batch.priority || "normal",
    },
    items,
    lines,
    blocks,
    qr: null,
  };
}

/**
 * Resolve `{{token}}` placeholders inside a template body.
 * Supports dotted paths (`{{order.total_minor}}`); unknown tokens render empty.
 *
 * @param {string} template
 * @param {object} context
 * @returns {string}
 */
function resolveTemplate(template, context = {}) {
  if (template === null || template === undefined) return "";
  const rendered = String(template).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, path) => {
    const value = path.split(".").reduce((acc, key) => {
      if (acc === null || acc === undefined) return undefined;
      return acc[key];
    }, context);
    if (value === null || value === undefined) return "";
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
  });
  return sanitizePrintTextMultiline(rendered);
}

/**
 * Flatten a structured document to plain text (browser print path).
 * @param {object} document
 * @returns {string}
 */
function documentToText(document) {
  if (!document || !Array.isArray(document.lines)) return "";
  return document.lines.join("\n");
}

module.exports = {
  DEFAULT_WIDTH,
  sanitizePrintText,
  sanitizePrintTextMultiline,
  formatAmount,
  formatDateTime,
  padRow,
  formatReceipt,
  formatKot,
  resolveTemplate,
  documentToText,
};
