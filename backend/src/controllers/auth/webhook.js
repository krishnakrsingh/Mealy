"use strict";
/**
 * Stripe / Paystack subscription webhooks.
 * Moved verbatim from ../auth.controller.js (Facade split).
 * No logic change.
 */
const crypto = require("crypto");
const {
  updateTenantSubscriptionAccess,
  updateSubscriptionHistory,
  getTenantIdFromCustomerEmail,
  updateTenantTrialStatus,
  addTenantSubsctiptionDetails,
  updateTenantIsTrailRunningStatus,
} = require("../../services/auth.service");
const {
  updateTenantPlan,
  resetQRMenuSettings,
} = require("../../services/plans.service");
const { getQRMenuCodeDB } = require("../../services/settings.service");
const { getGatewayDB } = require("../../services/superadmin.service");
const Stripe = require("stripe");
const { decryptCredentials } = require("../../utils/encryptCredentials");
const logger = require("../../utils/logger");
const { getMySqlPromiseConnection } = require("../../config/mysql.db");

function hasPriceChanged(event) {
  const prev = event.data.previous_attributes;
  if (!prev) return false;

  const prevItems = prev.items?.data;
  if (!prevItems || !prevItems.length) return false;

  const prevPriceId = prevItems[0]?.price?.id;
  const newPriceId = event.data.object.items.data[0]?.price?.id;

  return prevPriceId && newPriceId && prevPriceId !== newPriceId;
}

/**
 * P053-06: confirm a gateway product still maps to a live (non-deleted) plan
 * before a webhook links a tenant to it.
 */
async function isLivePlanProduct(productId) {
  if (!productId) return false;
  const conn = await getMySqlPromiseConnection();
  try {
    const [rows] = await conn.query(
      `SELECT id FROM plans
       WHERE payment_gateway_product_id = ? AND is_deleted = 0 LIMIT 1`,
      [productId]
    );
    return rows.length > 0;
  } finally {
    conn.release();
  }
}

/**
 * P017-05: Paystack webhook idempotency via the payment_webhook_events ledger.
 */
async function isPaystackEventProcessed(tenantId, eventId) {
  if (!tenantId || !eventId) return false;
  const conn = await getMySqlPromiseConnection();
  try {
    const [rows] = await conn.query(
      `SELECT id FROM payment_webhook_events
       WHERE tenant_id = ? AND gateway = 'paystack' AND event_id = ?
         AND status = 'processed' LIMIT 1`,
      [tenantId, String(eventId)]
    );
    return rows.length > 0;
  } finally {
    conn.release();
  }
}

async function markPaystackEventProcessed(tenantId, eventId, eventType, payload) {
  if (!tenantId || !eventId) return;
  const conn = await getMySqlPromiseConnection();
  try {
    await conn.query(
      `INSERT INTO payment_webhook_events
        (tenant_id, gateway, event_id, event_type, payload, status, processed_at)
       VALUES (?, 'paystack', ?, ?, ?, 'processed', NOW())
       ON DUPLICATE KEY UPDATE status = 'processed', processed_at = NOW()`,
      [
        tenantId,
        String(eventId),
        eventType || null,
        JSON.stringify(payload || {}).slice(0, 60000),
      ]
    );
  } finally {
    conn.release();
  }
}

exports.stripeWebhook = async (request, response) => {
  let event = request.body;
  // get stripe key from DB
  const row = await getGatewayDB("stripe");

  if (!row?.credentials) {
    console.error("Stripe credentials not configured");
    // Why 200?
    // Stripe event is valid
    // Your system is not ready
    // Retrying won’t fix it
    // So tell Stripe: “Got it, stop retrying”
    return response.status(200).send();
  }

  // 🔓 decrypt here
  const creds = decryptCredentials(row.credentials);
  const stripe = new Stripe(creds?.secret_key);

  // Replace this endpoint secret with your endpoint's unique secret
  // If you are testing with the CLI, find the secret by running 'stripe listen'
  // If you are using an endpoint defined with the API or dashboard, look in your webhook settings
  // at https://dashboard.stripe.com/webhooks

  const endpointSecret = creds?.webhook_secret;

  // Fail closed: without a webhook secret the payload cannot be authenticated,
  // so it must NOT be processed. Previously the signature check was skipped
  // entirely when no secret was configured, which let anybody forge a
  // subscription event.
  if (!endpointSecret) {
    console.error("Stripe webhook secret is not configured — refusing to process an unverified event");
    return response.sendStatus(503);
  }

  // Get the signature sent by Stripe
  const signature = request.headers["stripe-signature"];
  // Stripe signs the RAW body — `req.rawBody` is captured by the raw-body
  // middleware in src/app.js before express.json() runs.
  const rawBody = Buffer.isBuffer(request.rawBody) ? request.rawBody : request.body;
  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      endpointSecret
    );
  } catch (err) {
    if (err && err.status) throw err;
    logger.warn("Webhook signature verification failed", { message: err.message });
    return response.sendStatus(400);
  }

  let subscription;
  let status;
  let customerEmail;

  subscription = event?.data?.object;

  if (!subscription) {
    logger.info("No subscription data in the event, skipping processing");
    return response.sendStatus(200); // still return 200 so Stripe doesn't retry
  }

  status = subscription?.status;

  const stripeCustomerId = subscription?.customer;
  const subscriptionId = subscription?.id;
  const subscriptionStart = subscription?.current_period_start;
  const subscriptionEnd = subscription?.current_period_end;
  const items = subscription?.items?.data || [];
  const firstItem = items[0];
  const priceId = firstItem?.price?.id; // e.g. price_123
  const productId = firstItem?.price?.product; // e.g. prod_abc

  let startDateStr = null;
  let endDateStr = null;

  if (subscriptionStart && subscriptionEnd) {
    const startDate = new Date(subscriptionStart * 1000);
    const endDate = new Date(subscriptionEnd * 1000);

    startDateStr = `${startDate.getFullYear()}-${(startDate.getMonth() + 1)
      .toString()
      .padStart(2, "0")}-${startDate.getDate().toString().padStart(2, "0")}`;
    endDateStr = `${endDate.getFullYear()}-${(endDate.getMonth() + 1)
      .toString()
      .padStart(2, "0")}-${endDate.getDate().toString().padStart(2, "0")}`;
  }

  // get customer email
  try {
    if (stripeCustomerId) {
      const customer = await stripe.customers.retrieve(stripeCustomerId);
      customerEmail = customer?.email;
    }
  } catch (error) {
    if (error && error.status) throw error;
    console.error("Error getting customer from stripe =>");
    console.error(error);
  }

  const tenantId = customerEmail
    ? await getTenantIdFromCustomerEmail(customerEmail)
    : null;

  // Handle the event
  try {
    switch (event.type) {
      case "customer.subscription.created":
        logger.info("Subscription status", { status });
        // Then define and call a method to handle the subscription created.
        // handleSubscriptionCreated(subscription);
        let hasTrial = status === "trialing" ? 1 : 0;
        let isTrailPlanRuning = status === "trialing" ? 1 : 0;

        // P053-06: never link a tenant to a soft-deleted / unknown plan.
        const planIsLive = await isLivePlanProduct(productId);
        if (!planIsLive) {
          // Flag for support and fail closed: do not persist the broken
          // entitlement or the plan link.
          logger.error(
            "SUPPORT FLAG: subscription references a non-live plan; entitlement withheld",
            { customerEmail, productId, priceId, subscriptionId, status }
          );
          await updateTenantSubscriptionAccess(
            customerEmail,
            0,
            subscriptionId,
            stripeCustomerId,
            startDateStr,
            endDateStr
          );
          break;
        }

        // P066-02: only trialing/active subscriptions grant access.
        const accessGranted = ["trialing", "active"].includes(status) ? 1 : 0;
        await updateTenantSubscriptionAccess(
          customerEmail,
          accessGranted,
          subscriptionId,
          stripeCustomerId,
          startDateStr,
          endDateStr
        );
        // await updateTokenVersion(tenantId);
        // await removeRefreshTokenByTenanatId(tenantId);
        await addTenantSubsctiptionDetails(customerEmail, productId, priceId);
        if (status === "trialing") {
          // NOTE: Retaining `isTrialPlan`-style trial fields for backwards
          // compatibility with existing tenants; removing them needs a
          // schema migration plus backfill, so not done as trivial cleanup.
          await updateTenantTrialStatus(customerEmail, hasTrial);
          await updateTenantIsTrailRunningStatus(
            customerEmail,
            isTrailPlanRuning
          );
        } else {
          // P066-02: a non-trial subscription must not leave stale trial flags.
          await updateTenantTrialStatus(customerEmail, 0);
          await updateTenantIsTrailRunningStatus(customerEmail, 0);
        }
        await updateSubscriptionHistory(
          tenantId,
          startDateStr,
          endDateStr,
          "created"
        );
        break;
      case "customer.subscription.deleted":
        logger.info("Subscription status", { status });
        // Then define and call a method to handle the subscription deleted.
        // handleSubscriptionDeleted(subscriptionDeleted);
        // const endedAt = subscription?.ended_at || subscription?.canceled_at || subscription?.current_period_end;

        await updateTenantSubscriptionAccess(
          customerEmail,
          0,
          subscriptionId,
          stripeCustomerId,
          startDateStr,
          endDateStr
        );
        //   await updateTokenVersion(tenantId);
        //   await removeRefreshTokenByTenanatId(tenantId);
        await updateSubscriptionHistory(
          tenantId,
          startDateStr,
          endDateStr,
          "cancelled"
        );
        await updateTenantIsTrailRunningStatus(customerEmail, 0);
        break;
      case "customer.subscription.updated":
        logger.info("Subscription status", { status });

        // Then define and call a method to handle the subscription update.
        // handleSubscriptionUpdated(subscription);

        const newItem = subscription.items.data[0];
        const activePriceId = newItem.price.id;
        const periodEnd = subscription.current_period_end;
        const newEndDateStr = new Date(periodEnd * 1000);
        const pendingUpdate = subscription.pending_update;
        const newPlanId = newItem.price.product;

        //updagrade & downgrade apply
        if (!pendingUpdate && hasPriceChanged(event)) {
          logger.info("Plan upgraded / downgraded");

          await updateTenantPlan({
            subscriptionId: subscription.id,
            currentPlanPriceId: activePriceId,
            nextPlanPriceId: null,
            newPlanId,
            newEndDateStr,
          });

          //reset qrmenu settings
          const qrCodeExists = await getQRMenuCodeDB(tenantId);
          if (qrCodeExists) {
            await resetQRMenuSettings(tenantId);
          }
          // await updateTokenVersion(tenantId);
          // await removeRefreshTokenByTenanatId(tenantId);
          await updateSubscriptionHistory(
            tenantId,
            startDateStr,
            newEndDateStr,
            "plan_changed"
          );
          return;
        }

        // NOTE: CASE 2 (downgrade scheduled) IS handled by the
        // `pendingUpdate` branch below (records `downgrade_scheduled`
        // and stages nextPlanPriceId for period end). Kept as documentation
        // only; no behaviour change needed. If Stripe's `pending_update`
        // payload shape changes, revisit here.
        if (
          pendingUpdate &&
          pendingUpdate.subscription_items &&
          pendingUpdate.subscription_items.length > 0
        ) {
          const nextPriceId = pendingUpdate.subscription_items[0].price;

          await updateTenantPlan({
            subscriptionId: subscription.id,
            currentPlanPriceId: activePriceId,
            nextPlanPriceId: nextPriceId,
            newPlanId,
            newEndDateStr,
          });

          await updateSubscriptionHistory(
            tenantId,
            startDateStr,
            newEndDateStr,
            "downgrade_scheduled"
          );

          return;
        }

        const enableStatuses = ["active", "trialing"];
        const disableStatuses = [
          "past_due",
          "unpaid",
          "incomplete_expired",
          "incomplete",
        ];

        const cancelAtPeriodEnd = subscription?.cancel_at_period_end;
        const currentPeriodEnd = subscription?.current_period_end * 1000; // ms
        const now = Date.now();

        if (status === "trialing") {
          // Trial still running
          await updateTenantIsTrailRunningStatus(customerEmail, 1);
        } else {
          // Trial finished (active / past_due / unpaid etc.)
          await updateTenantIsTrailRunningStatus(customerEmail, 0);
        }

        // ================= 1️⃣ ENABLE ACCESS =================
        if (enableStatuses.includes(status)) {
          // Active + Cancel Scheduled → keep access till expiry
          if (
            status === "active" &&
            cancelAtPeriodEnd &&
            now < currentPeriodEnd
          ) {
            await updateTenantSubscriptionAccess(
              customerEmail,
              1,
              subscriptionId,
              stripeCustomerId,
              startDateStr,
              endDateStr
            );
            await updateSubscriptionHistory(
              tenantId,
              startDateStr,
              endDateStr,
              "cancelAtPeriodEnd"
            );
          }

          // Normal active / trial
          else {
            logger.info("Normal active / trial subscription, enabling access");
            await updateTenantSubscriptionAccess(
              customerEmail,
              1,
              subscriptionId,
              stripeCustomerId,
              startDateStr,
              endDateStr
            );

            await updateSubscriptionHistory(
              tenantId,
              startDateStr,
              endDateStr,
              "updated"
            );
          }
        }
        // ================= 2️⃣ DISABLE ACCESS =================
        if (disableStatuses.includes(status)) {
          await updateTenantSubscriptionAccess(
            customerEmail,
            0,
            subscriptionId,
            stripeCustomerId,
            startDateStr,
            endDateStr
          );
          // await updateTokenVersion(tenantId);
          // await removeRefreshTokenByTenanatId(tenantId);
          await updateSubscriptionHistory(
            tenantId,
            startDateStr,
            endDateStr,
            "canceled"
          );
        }

        // ===== Cancellation Handling =====
        if (status === "canceled") {
          // 1️⃣ If it was TRIAL → disable immediately
          // Paid plan finally ended → disable
          // 3️⃣ Final termination → disable
          await updateTenantSubscriptionAccess(
            customerEmail,
            0,
            subscriptionId,
            stripeCustomerId,
            startDateStr,
            endDateStr
          );
          // await updateTokenVersion(tenantId);
          // await removeRefreshTokenByTenanatId(tenantId);
          await updateSubscriptionHistory(
            tenantId,
            startDateStr,
            endDateStr,
            "canceled"
          );

          // if (subscription?.trial_start && subscription?.trial_end && subscription?.status !== "active") {
          //   await updateTenantSubscriptionAccess(customerEmail, 0, subscriptionId, stripeCustomerId, startDateStr, endDateStr);
          // }
          // else if (!cancelAtPeriodEnd || now >= currentPeriodEnd) {
          //   await updateTenantSubscriptionAccess(
          //     customerEmail, 0, subscriptionId, stripeCustomerId, startDateStr, endDateStr
          //   );
          // }
        }
        break;
      case "entitlements.active_entitlement_summary.updated":
        logger.info("Active entitlement summary updated", { subscriptionId: subscription?.id || null });
        // Then define and call a method to handle active entitlement summary updated
        // handleEntitlementUpdated(subscription);
        break;
      case "customer.subscription.trial_will_end":
        logger.info("Subscription status", { status });
        // Then define and call a method to handle the subscription trial ending.
        // handleSubscriptionTrialEnding(subscription);
        break;
      default:
        // Unexpected event type
        logger.warn("Unhandled event type", { eventType: event.type });
    }
  } catch (error) {
    if (error && error.status) throw error;
    console.error(error);
    // P066-03: do not acknowledge a failed processing with 200 — return 500
    // so Stripe retries instead of silently letting subscription state drift.
    return response.sendStatus(500);
  }

  // Return a 200 response to acknowledge receipt of the event
  response.send();
};

exports.paystackWebhook = async (req, res) => {
  try {
    const row = await getGatewayDB("paystack");
    if (!row?.credentials) {
      console.error("Paystack credentials not configured");
      return res.sendStatus(200);
    }

    const creds = decryptCredentials(row?.credentials);

    const signature = req.headers["x-paystack-signature"];

    // Paystack signs the RAW request body. The raw-body middleware is mounted
    // for this route (see src/app.js) — re-serialising the parsed JSON would
    // produce a different byte sequence and break legitimate deliveries.
    const rawBody = Buffer.isBuffer(req.rawBody)
      ? req.rawBody.toString("utf8")
      : JSON.stringify(req.body || {});

    const computedHash = crypto
      .createHmac("sha512", creds?.secret_key)
      .update(rawBody)
      .digest("hex");

    // Constant-time comparison so the signature cannot be guessed byte by byte.
    const signatureBuffer = Buffer.from(String(signature || ""), "utf8");
    const computedBuffer = Buffer.from(computedHash, "utf8");
    const signatureValid =
      signatureBuffer.length === computedBuffer.length &&
      crypto.timingSafeEqual(signatureBuffer, computedBuffer);

    if (!signatureValid) {
      console.warn("Invalid Paystack webhook signature");
      return res.sendStatus(401);
    }

    const event = req.body;
    const eventType = event?.event;
    const data = event?.data || {};
    logger.debug("Paystack webhook event", { eventType });

    if (!eventType || !data) {
      console.warn("Paystack webhook: missing event or data");
      return res.sendStatus(200);
    }

    const toDateString = (value) => {
      if (!value) return null;
      const d =
        typeof value === "string" || typeof value === "number"
          ? new Date(value)
          : value instanceof Date
            ? value
            : null;

      if (!d || Number.isNaN(d.getTime())) return null;

      const year = d.getFullYear();
      const month = (d.getMonth() + 1).toString().padStart(2, "0");
      const day = d.getDate().toString().padStart(2, "0");
      return `${year}-${month}-${day}`;
    };

    const subscriptionCode = data?.subscription_code || data?.code || null;
    const customerCode = data?.customer?.customer_code || null;

    const productId = data?.metadata?.product_id || null;
    const priceId = data?.metadata?.price_id || null;

    const customerEmail = data?.customer?.email || null;

    if (!customerEmail) {
      console.warn("Paystack subscription.create without customer email");
      return res.sendStatus(200);
    }

    const tenantId = await getTenantIdFromCustomerEmail(customerEmail);

    // P017-05: idempotency — a replayed event must be a no-op.
    const eventId =
      event?.id || data?.id || `${eventType}:${subscriptionCode || ""}:${data?.id || ""}`;
    if (await isPaystackEventProcessed(tenantId, eventId)) {
      logger.info("Duplicate Paystack event, ignoring", { eventId, eventType });
      return res.sendStatus(200);
    }

    switch (eventType) {
      case "subscription.create": {
        const startRaw =
          data?.start ||
          data?.createdAt ||
          data?.created_at ||
          new Date();
        const startDateStr = toDateString(startRaw);

        const endedRaw =
          data?.next_payment_date ||
          data?.disabledAt ||
          data?.end ||
          data?.createdAt ||
          data?.created_at ||
          new Date();
        const endDateStr = toDateString(endedRaw);

        await updateTenantSubscriptionAccess(
          customerEmail,
          1,
          subscriptionCode,
          customerCode,
          startDateStr,
          endDateStr
        );

        // await addTenantSubsctiptionDetails(customerEmail, productId, priceId);

        if (tenantId) {
          await updateSubscriptionHistory(
            tenantId,
            startDateStr,
            endDateStr,
            "created"
          );
        }

        break;
      }

      case "subscription.disable": {
        const startRaw =
          data?.start ||
          data?.createdAt ||
          data?.created_at ||
          new Date();
        const startDateStr = toDateString(startRaw);

        const endedRaw =
          data?.next_payment_date ||
          data?.disabledAt ||
          data?.end ||
          data?.createdAt ||
          data?.created_at ||
          new Date();
        const endDateStr = toDateString(endedRaw);

        await updateTenantSubscriptionAccess(
          customerEmail,
          0,
          subscriptionCode,
          customerCode,
          startDateStr,
          endDateStr
        );

        if (tenantId) {
          await updateSubscriptionHistory(
            tenantId,
            startDateStr,
            endDateStr,
            "cancelled"
          );
        }

        break;
      }

      case "subscription.not_renew": {
        const endedRaw =
          data?.next_payment_date ||
          data?.disabledAt ||
          data?.end ||
          data?.createdAt ||
          data?.created_at ||
          new Date();
        const endDateStr = toDateString(endedRaw);

        if (tenantId) {
          await updateSubscriptionHistory(
            tenantId,
            null,
            endDateStr,
            "cancelAtPeriodEnd"
          );
        }

        break;
      }

      case "charge.success": {
        // For Paystack subscriptions, the authoritative subscription details
        // (subscription_code, next_payment_date, etc.) arrive in the
        // subsequent `subscription.create` event. Avoid overwriting the
        // tenant's subscription with incomplete data here.

        // Still store product / price mapping from the metadata, since that
        // is reliably present on `charge.success`.
        if (productId || priceId) {
          await addTenantSubsctiptionDetails(customerEmail, productId, priceId);
        }

        break;
      }

      default:
        logger.warn("Unhandled Paystack event type", { eventType });
    }

    // P017-05: record the event only after successful processing so a retry
    // after a failure can still be handled; never let a ledger failure turn a
    // successful delivery into a retry.
    try {
      await markPaystackEventProcessed(tenantId, eventId, eventType, event);
    } catch (ledgerError) {
      logger.error("Failed to record Paystack webhook event", {
        eventId,
        message: ledgerError.message,
      });
    }

    return res.sendStatus(200);
  } catch (error) {
    if (error && error.status) throw error;
    console.error("Paystack webhook error:", error);
    // P017-05: 5xx so Paystack retries transient processing failures.
    return res.sendStatus(500);
  }
};
