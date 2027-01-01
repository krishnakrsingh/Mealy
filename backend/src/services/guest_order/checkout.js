/**
 * Self-order checkout & payment webhook pipeline.
 * Extracted from ../guest_order.service.js.
 */

const crypto = require("crypto");
const { query, queryOne } = require("../../db/pool");
const { AppError } = require("../../utils/errors");
const events = require("../events.service");
const audit = require("../audit.service");
const pricing = require("../pricing.service");
const guestSession = require("../guest_session.service");
const qrmenu = require("../qrmenu.service");
const { mapCheckout } = require("./pure");
const { PAYMENT_STATUS, SANDBOX_NOTICE, resolveProviderForTenant } = require("../payment_provider.service");

function createCheckoutHandlers({ placeGuestOrder, runIdempotent, dbIdempotencyStore }) {
/* -------------------------------------------------------------------------- */
/* Self-order checkout                                                         */
/* -------------------------------------------------------------------------- */


/**
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function loadCheckout(tenantId, checkoutToken) {
  const row = await queryOne(
    "SELECT * FROM self_order_checkouts WHERE tenant_id = ? AND checkout_token = ? LIMIT 1",
    [tenantId, String(checkoutToken || "")]
  );
  if (!row) throw AppError.notFound("CHECKOUT_NOT_FOUND", "Checkout not found");
  return row;
}

/**
 * Create a self-order checkout and its payment intent.
 *
 * The cart is repriced on the server; the amount sent to the gateway is the
 * server computed total, never a client supplied one.
 *
 * @param {number} tenantId
 * @param {{sessionToken?:string|null, items?:Array, idempotencyKey?:string|null,
 *          gateway?:string|null, qrCode?:string|null, tableId?:number|null, customer?:object}} params
 */
async function createSelfOrderCheckout(tenantId, params = {}) {
  const {
    sessionToken = null,
    items = [],
    idempotencyKey = null,
    gateway = null,
    qrCode = null,
    tableId = null,
    customer = {},
    channel = null,
    store = dbIdempotencyStore,
  } = params;

  const outcome = await runIdempotent(
    tenantId,
    "guest.checkout",
    idempotencyKey,
    async () => {
      const session = await guestSession.createOrResumeSession(tenantId, {
        sessionToken,
        qrCode,
        tableId,
        guestName: customer?.name || null,
        guestPhone: customer?.phone || null,
      });

      const storeConfig = await qrmenu.getStoreConfig(tenantId);
      const currency = storeConfig.currency;

      // B12 (8.9): the delivery checkout sees the delivery menu.
      const activeChannel = channel ? qrmenu.normalizeChannel(channel) : null;
      const repriceDeps = activeChannel
        ? {
            loadMenuData: (tenantIdInner, requested, opts) =>
              qrmenu.loadChannelMenuData(tenantIdInner, requested, { ...opts, channel: activeChannel }),
          }
        : undefined;

      const priced = await pricing.repriceCart(
        tenantId,
        {
          items,
          currency,
          serviceChargePercent: storeConfig.service_charge_percent,
        },
        repriceDeps
      );

      const resolved = await resolveProviderForTenant(
        tenantId,
        gateway ? { gateway } : {}
      );

      const intent = await resolved.provider.createPaymentIntent({
        amountMinor: priced.totals.payable_total_minor,
        currency,
        receipt: `guest_${session.id}_${Date.now()}`,
        notes: { tenant_id: String(tenantId), session_id: String(session.id) },
      });

      const checkoutToken = `co_${crypto.randomBytes(16).toString("hex")}`;

      try {
        await query(
          `INSERT INTO self_order_checkouts
             (tenant_id, session_token, table_id, checkout_token, idempotency_key, status,
              total_amount, currency, gateway, gateway_payment_id, payload,
              payment_status, settlement_status, is_sandbox, client_payload)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [
            tenantId,
            session.session_token,
            session.table_id,
            checkoutToken,
            idempotencyKey ? String(idempotencyKey).slice(0, 191) : null,
            pricing.toMajor(priced.totals.payable_total_minor, currency),
            currency,
            resolved.gateway,
            intent.intentId || null,
            JSON.stringify({
              requested_items: pricing.normalizeRequestedItems(items),
              totals: priced.totals,
            }),
            intent.status || PAYMENT_STATUS.INITIATED,
            resolved.sandbox ? 1 : 0,
            JSON.stringify(intent.clientPayload || {}),
          ]
        );
      } catch (insertError) {
        if (insertError.code !== "ER_DUP_ENTRY" || !idempotencyKey) throw insertError;

        // The key was already used by an earlier attempt: return that checkout
        // instead of creating (and paying for) a second one.
        const existing = await queryOne(
          "SELECT * FROM self_order_checkouts WHERE tenant_id = ? AND idempotency_key = ? LIMIT 1",
          [tenantId, String(idempotencyKey).slice(0, 191)]
        );
        if (!existing) throw insertError;

        return {
          checkout_token: existing.checkout_token,
          payment_status: existing.payment_status || PAYMENT_STATUS.INITIATED,
          settlement_status: existing.settlement_status || "pending",
          is_sandbox: Number(existing.is_sandbox) === 1,
          gateway: existing.gateway,
          mode: Number(existing.is_sandbox) === 1 ? "sandbox" : "live",
          totals: pricing.toMoneyPayload({ ...priced, currency }),
          client_payload: existing.client_payload || {},
          notice: Number(existing.is_sandbox) === 1 ? SANDBOX_NOTICE : null,
        };
      }

      events.emit("guest.checkout.created", {
        tenant_id: tenantId,
        checkout_token: checkoutToken,
        gateway: resolved.gateway,
        sandbox: resolved.sandbox,
      });

      return {
        checkout_token: checkoutToken,
        payment_status: intent.status || PAYMENT_STATUS.INITIATED,
        settlement_status: "pending",
        is_sandbox: resolved.sandbox,
        gateway: resolved.gateway,
        mode: resolved.mode,
        totals: pricing.toMoneyPayload({ ...priced, currency }),
        client_payload: intent.clientPayload || {},
        notice: resolved.sandbox ? SANDBOX_NOTICE : null,
      };
    },
    { store }
  );

  return { ...outcome.result, replayed: outcome.replayed };
}

/**
 * Read a checkout.
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function getSelfOrderCheckout(tenantId, checkoutToken) {
  return mapCheckout(await loadCheckout(tenantId, checkoutToken));
}

/**
 * Capture the payment of a checkout and import the order into the POS.
 * @param {number} tenantId
 * @param {string} checkoutToken
 * @param {{paymentId?:string|null, signature?:string|null}} [opts]
 */
async function confirmSelfOrderCheckout(tenantId, checkoutToken, opts = {}) {
  const checkout = await loadCheckout(tenantId, checkoutToken);

  if (checkout.payment_status === PAYMENT_STATUS.SETTLED && checkout.status === "imported") {
    return mapCheckout(checkout);
  }
  if (checkout.payment_status === PAYMENT_STATUS.INITIATED) {
    const resolved = await resolveProviderForTenant(tenantId, {
      gateway: checkout.gateway === "mock" ? "mock" : checkout.gateway,
    });
    const capture = await resolved.provider.capturePayment(
      opts.paymentId || checkout.gateway_payment_id,
      pricing.toMinor(checkout.total_amount)
    );

    const clientPayload = { ...(checkout.client_payload || {}) };
    if (opts.paymentId) clientPayload.payment_id = opts.paymentId;

    await query(
      `UPDATE self_order_checkouts
          SET payment_status = ?, status = 'paid', client_payload = ?, failure_reason = NULL
        WHERE tenant_id = ? AND checkout_token = ?`,
      [capture.status, JSON.stringify(clientPayload), tenantId, checkoutToken]
    );

    events.emit("payment.captured", {
      tenant_id: tenantId,
      checkout_token: checkoutToken,
      gateway: resolved.gateway,
      sandbox: resolved.sandbox,
      amount_minor: pricing.toMinor(checkout.total_amount),
    });
  }

  await importCheckoutToPos(tenantId, checkoutToken);
  return mapCheckout(await loadCheckout(tenantId, checkoutToken));
}

/**
 * Import a paid checkout into the POS (creates the QR order).
 *
 * A failure never loses the payment: the row is marked `failed` and can be
 * retried — this is the "paid but not in POS" recovery path.
 *
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function importCheckoutToPos(tenantId, checkoutToken) {
  const checkout = await loadCheckout(tenantId, checkoutToken);

  if (checkout.status === "imported" && checkout.order_id) {
    return mapCheckout(checkout);
  }
  if (checkout.payment_status === PAYMENT_STATUS.INITIATED) {
    throw AppError.conflict(
      "PAYMENT_NOT_CAPTURED",
      "The payment has not been captured yet — nothing can be imported into the POS"
    );
  }

  let payload = {};
  try {
    payload = typeof checkout.payload === "string" ? JSON.parse(checkout.payload) : checkout.payload || {};
  } catch (error) {
    payload = {};
  }

  try {
    const order = await placeGuestOrder(tenantId, {
      sessionToken: checkout.session_token,
      items: payload.requested_items || [],
      source: "self_order",
      idempotencyKey: `checkout:${checkoutToken}`,
      tableId: checkout.table_id,
      allowNewSession: true,
    });

    await query(
      `UPDATE self_order_checkouts
          SET status = 'imported', order_id = ?, failure_reason = NULL, retried_at = NOW()
        WHERE tenant_id = ? AND checkout_token = ?`,
      [order.order.id, tenantId, checkoutToken]
    );

    events.emit("self_order.imported", {
      tenant_id: tenantId,
      checkout_token: checkoutToken,
      order_id: order.order.id,
    });

    return mapCheckout(await loadCheckout(tenantId, checkoutToken));
  } catch (error) {
    await query(
      `UPDATE self_order_checkouts
          SET status = 'failed', failure_reason = ?, retried_at = NOW()
        WHERE tenant_id = ? AND checkout_token = ?`,
      [String(error.message || "Import failed").slice(0, 500), tenantId, checkoutToken]
    );
    events.emit("self_order.import_failed", {
      tenant_id: tenantId,
      checkout_token: checkoutToken,
      reason: error.message,
    });
    throw error;
  }
}

/**
 * Retry a failed POS import.
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function retryCheckoutImport(tenantId, checkoutToken) {
  const checkout = await loadCheckout(tenantId, checkoutToken);
  if (checkout.status !== "failed") {
    throw AppError.conflict("CHECKOUT_NOT_FAILED", "This checkout does not need a retry");
  }
  await query(
    `UPDATE self_order_checkouts SET status = 'paid', failure_reason = NULL WHERE tenant_id = ? AND checkout_token = ?`,
    [tenantId, checkoutToken]
  );

  await audit.record(
    {
      action: audit.ACTIONS.IMPORT,
      entity: "self_order_checkout",
      entity_id: checkoutToken,
      summary: "Guest checkout import retried",
    },
    { tenant_id: tenantId }
  );

  return importCheckoutToPos(tenantId, checkoutToken);
}

/**
 * Explicitly settle a captured payment (staff action — used by the sandbox
 * flow where no real gateway confirmation will ever arrive).
 * @param {number} tenantId
 * @param {string} checkoutToken
 */
async function settleSelfOrderCheckout(tenantId, checkoutToken) {
  const checkout = await loadCheckout(tenantId, checkoutToken);

  if (checkout.payment_status === PAYMENT_STATUS.INITIATED) {
    throw AppError.conflict(
      "PAYMENT_NOT_CAPTURED",
      "The payment has not been captured yet"
    );
  }

  const resolved = await resolveProviderForTenant(tenantId, {
    gateway: checkout.gateway === "mock" ? "mock" : checkout.gateway,
  });
  const settlement = await resolved.provider.settlePayment(checkout.gateway_payment_id);

  await query(
    `UPDATE self_order_checkouts
        SET payment_status = ?, settlement_status = 'settled'
      WHERE tenant_id = ? AND checkout_token = ?`,
    [settlement.status, tenantId, checkoutToken]
  );

  events.emit("payment.settled", {
    tenant_id: tenantId,
    checkout_token: checkoutToken,
    gateway: resolved.gateway,
    sandbox: resolved.sandbox,
  });

  await audit.record(
    {
      action: audit.ACTIONS.PAYMENT,
      entity: "self_order_checkout",
      entity_id: checkoutToken,
      summary: "Guest checkout settled",
      meta: {
        gateway: resolved.gateway,
        sandbox: resolved.sandbox,
        amount_minor: pricing.toMinor(checkout.total_amount),
      },
    },
    { tenant_id: tenantId }
  );

  return mapCheckout(await loadCheckout(tenantId, checkoutToken));
}

/**
 * Handle a provider webhook.
 * @param {number} tenantId
 * @param {string} gatewayName
 * @param {{rawBody:string|Buffer, signature?:string|null, payload?:object}} event
 */
async function handlePaymentWebhook(tenantId, gatewayName, { rawBody, signature = null, payload = null } = {}) {
  const resolved = await resolveProviderForTenant(tenantId, { gateway: gatewayName });

  const verified = await resolved.provider.verifyWebhookSignature({ rawBody, signature });
  if (!verified) {
    throw AppError.unauthorized("INVALID_WEBHOOK_SIGNATURE", "Invalid webhook signature");
  }

  const eventName = payload?.event || "";
  const paymentId = payload?.payload?.payment?.entity?.id || payload?.payload?.order?.entity?.id || null;

  let checkout = null;
  if (paymentId) {
    checkout = await queryOne(
      `SELECT * FROM self_order_checkouts
        WHERE tenant_id = ? AND gateway = ?
          AND (gateway_payment_id = ? OR JSON_UNQUOTE(JSON_EXTRACT(client_payload, '$.payment_id')) = ?)
        LIMIT 1`,
      [tenantId, resolved.gateway, paymentId, paymentId]
    );
  }

  if (!checkout) {
    return { ok: true, matched: false, event: eventName };
  }

  if (eventName === "payment.captured" || eventName === "order.paid") {
    await query(
      `UPDATE self_order_checkouts
          SET payment_status = 'captured', settlement_status = 'settled', status = IF(status = 'pending', 'paid', status)
        WHERE tenant_id = ? AND checkout_token = ?`,
      [tenantId, checkout.checkout_token]
    );
    events.emit("payment.captured", {
      tenant_id: tenantId,
      checkout_token: checkout.checkout_token,
      gateway: resolved.gateway,
      sandbox: resolved.sandbox,
    });
  }

  if (eventName === "payment.failed" || eventName === "order.failed") {
    await query(
      `UPDATE self_order_checkouts
          SET payment_status = 'failed', failure_reason = 'Gateway reported a failed payment'
        WHERE tenant_id = ? AND checkout_token = ?`,
      [tenantId, checkout.checkout_token]
    );
  }

  return { ok: true, matched: true, event: eventName };
}

  return {
    createSelfOrderCheckout,
    getSelfOrderCheckout,
    confirmSelfOrderCheckout,
    importCheckoutToPos,
    retryCheckoutImport,
    settleSelfOrderCheckout,
    handlePaymentWebhook,
  };
}

module.exports = { createCheckoutHandlers };
