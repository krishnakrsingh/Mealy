import ApiClient from "../helpers/ApiClient";

const DRAFTS_KEY = "RESTROPROSAAS__DRAFTS";

export async function initPOS() {
    try {
      const response = await ApiClient.get("/pos/init");
      return response;
    } catch (error) {
      throw error;
    }
}

export async function createOrder(cart, deliveryType, customerType, customerId, tableId, selectedQrOrderItem, options = {}) {
  try {
    const clientRequestId = options.clientRequestId || options.client_request_id || null;
    const response = await ApiClient.post("/pos/create-order", {
      cart, deliveryType, customerType, customerId, tableId, selectedQrOrderItem, client_request_id: clientRequestId
    }, clientRequestId ? { headers: { "Idempotency-Key": clientRequestId } } : undefined);
    return response;
  } catch (error) {
    throw error;
  }
}

// drafts (feature 1.15) — server-backed POS drafts, cached locally for offline
/**
 * Unwrap the `{ success, data }` envelope of the API.
 * @param {object} response
 * @returns {Array}
 */
function unwrapList(response) {
  const body = response?.data;
  const rows = body && typeof body === "object" && "data" in body ? body.data : body;
  return Array.isArray(rows) ? rows : [];
}

function readLocalDrafts() {
  try {
    const draftsString = localStorage.getItem(DRAFTS_KEY);
    const drafts = draftsString ? JSON.parse(draftsString) : [];
    return Array.isArray(drafts) ? drafts : [];
  } catch (error) {
    return [];
  }
}

function writeLocalDrafts(drafts) {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch (error) {
    /* storage unavailable - drafts stay server-side */
  }
}

function toLocalDraft(row) {
  return {
    id: row.client_ref ?? String(row.id),
    client_ref: row.client_ref ?? String(row.id),
    server_id: row.id ?? null,
    nameRef: row.title || "",
    date: row.created_at || new Date().toLocaleString(),
    cart: row.payload?.cart ?? [],
  };
}

/** The drafts of this terminal (server source of truth, local cache offline). */
export async function getDrafts() {
  try {
    const response = await ApiClient.get("/held-orders/drafts");
    const drafts = unwrapList(response).map(toLocalDraft);
    writeLocalDrafts(drafts);
    return drafts;
  } catch (error) {
    return readLocalDrafts();
  }
}

/**
 * Replace the terminal's draft set. The server replaces the set atomically;
 * when the terminal is offline the local cache is updated and the next
 * successful call replaces the server set wholesale.
 */
export async function setDrafts(drafts) {
  const normalized = (Array.isArray(drafts) ? drafts : []).map((draft, index) => {
    const cart = Array.isArray(draft?.cart) ? draft.cart : [];
    const title = draft?.nameRef ?? draft?.title ?? "";
    return {
      client_ref: String(draft?.client_ref ?? (draft?.id ? String(draft.id) : `d-${Date.now()}-${index}`)),
      title: String(title).slice(0, 150),
      cart,
      date: draft?.date || new Date().toLocaleString(),
    };
  });

  writeLocalDrafts(
    normalized.map((draft) => ({
      id: draft.client_ref,
      client_ref: draft.client_ref,
      nameRef: draft.title,
      date: draft.date,
      cart: draft.cart,
    }))
  );

  try {
    const response = await ApiClient.put("/held-orders/drafts", { drafts: normalized });
    return response;
  } catch (error) {
    /* offline - the local cache holds the set until the next online sync */
    return { status: 0, data: normalized, offline: true };
  }
}
// drafts

// qr orders
export async function getQROrdersCount() {
  try {
    const response = await ApiClient.get("/pos/qrorders/count");
    return response;
  } catch (error) {
    throw error;
  }
}
export async function getQROrders() {
  try {
    const response = await ApiClient.get("/pos/qrorders");
    return response;
  } catch (error) {
    throw error;
  }
}

export async function cancelAllQROrders() {
  try {
    const response = await ApiClient.post("/pos/qrorders/cancel-all");
    return response;
  } catch (error) {
    throw error;
  }
}

export async function cancelQROrder(orderId) {
  try {
    const response = await ApiClient.post(`/pos/qrorders/update-status/${orderId}`, {
      status: "cancelled"
    });
    return response;
  } catch (error) {
    throw error;
  }
}

export async function completeQROrder(orderId) {
  try {
    const response = await ApiClient.post(`/pos/qrorders/update-status/${orderId}`, {
      status: "completed"
    });
    return response;
  } catch (error) {
    throw error;
  }
}
// qr orders

export async function getBundles() {
  try {
    const response = await ApiClient.get("/bundles", { params: { active: "true" } });
    return response;
  } catch (error) {
    throw error;
  }
}
