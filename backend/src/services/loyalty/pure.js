/**
 * PURE loyalty logic.
 *
 * This module NEVER touches the database. It holds the programme constants,
 * payload normalisation, earn / redeem calculations, tier resolution, token
 * generation, and the feedback orchestration factory.
 *
 * All arithmetic happens in integer minor units via `utils/money`, so the
 * results are exact and unit-testable without MySQL. The MySQL-backed
 * engine and every database function live in the facade
 * (`loyalty.service.js`) and in `loyalty/engine.js`, neither of which is
 * required from here — keeping the graph acyclic.
 */

const crypto = require("crypto");
const money = require("../../utils/money");

/** The membership statuses. */
const MEMBERSHIP_STATUSES = ["active", "blocked", "opted_out"];

/** The transaction types. */
const TRANSACTION_TYPES = [
  "earn",
  "redeem",
  "adjust",
  "expire",
  "bonus",
  "referral",
  "birthday",
  "refund",
];

/**
 * Normalise the payload of an `order.paid` event.
 *
 * The event is published by the billing module, which may use different key
 * names depending on the order source, so every known alias is accepted.
 *
 * @param {object} payload
 * @returns {{tenantId:number, invoiceId:number|null, orderId:number|null, phone:string|null, amountMinor:number|null}}
 */
function normalizePaidOrderPayload(payload = {}) {
  const tenantId = Number(payload.tenant_id ?? payload.tenantId ?? 0);
  const invoiceId = payload.invoice_id ?? payload.invoiceId ?? null;
  const orderId = payload.order_id ?? payload.orderId ?? null;
  const phone =
    payload.customer_phone ?? payload.phone ?? payload.customer_id ?? null;

  let amountMinor =
    payload.amount_minor ?? payload.total_minor ?? payload.paid_amount_minor ?? null;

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
 * The points (or stamps) a paid order earns.
 * @param {object} input
 * @param {string} [input.mode="points"] "points" | "stamps"
 * @param {number} [input.earnRate=1] points per currency unit spent
 * @param {number} [input.earnMultiplier=1] tier multiplier
 * @param {number} [input.amountMinor=0] the amount paid, in minor units
 * @returns {{points:number, stamps:number}}
 */
function computeEarnPoints({
  mode = "points",
  earnRate = 1,
  earnMultiplier = 1,
  amountMinor = 0,
} = {}) {
  const minor = Math.max(0, Number(amountMinor || 0));
  if (minor <= 0) return { points: 0, stamps: 0 };

  if (String(mode).toLowerCase() === "stamps") {
    // One stamp per paid bill.
    return { points: 0, stamps: 1 };
  }

  const major = money.toMajor(minor);
  const rate = Number(earnRate || 0);
  const multiplier = Number(earnMultiplier || 1);
  const points = Math.floor(major * rate * multiplier);

  return { points: Math.max(0, points), stamps: 0 };
}

/**
 * The money a number of points is worth, in minor units.
 * @param {{points:number, redeemRate?:number, minRedemptionPoints?:number}} input
 * @returns {{allowed:boolean, amountMinor:number, reason?:string}}
 */
function computeRedeemValue({
  points = 0,
  redeemRate = 1,
  minRedemptionPoints = 0,
} = {}) {
  const available = Math.max(0, Number(points || 0));
  const minimum = Math.max(0, Number(minRedemptionPoints || 0));

  if (available <= 0) {
    return { allowed: false, amountMinor: 0, reason: "NO_POINTS" };
  }
  if (minimum > 0 && available < minimum) {
    return {
      allowed: false,
      amountMinor: 0,
      reason: "BELOW_MINIMUM_REDEMPTION",
      minimum,
    };
  }

  const rate = Number(redeemRate || 0);
  const amountMinor = Math.round(available * rate * money.minorUnits("INR"));

  return { allowed: true, amountMinor: Math.max(0, amountMinor) };
}

/**
 * The tier a member belongs to, based on the lifetime points.
 * @param {Array<{min_lifetime_points:number, id:number, name:string}>} tiers
 * @param {number} lifetimePoints
 * @returns {object|null}
 */
function resolveTier(tiers = [], lifetimePoints = 0) {
  const points = Number(lifetimePoints || 0);
  if (!Array.isArray(tiers) || !tiers.length) return null;

  return (
    tiers
      .slice()
      .sort((a, b) => Number(a.min_lifetime_points || 0) - Number(b.min_lifetime_points || 0))
      .filter((tier) => points >= Number(tier.min_lifetime_points || 0))
      .pop() || null
  );
}

/**
 * A referral code.
 * @returns {string}
 */
function generateReferralCode() {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

/**
 * A card token used to identify a member without a phone number.
 * @returns {string}
 */
function generateCardToken() {
  return `lc_${crypto.randomBytes(12).toString("hex")}`;
}

/**
 * Pure orchestration for the guest loop: on guest feedback save, auto-join
 * loyalty (reuse the public join path) and backfill earn for the just-paid
 * order when membership was missing (the `NO_MEMBERSHIP` skip).
 * @param {{find:Function, join:Function, earn:Function}} deps
 * @returns {(feedback:object) => Promise<object>}
 */
function createFeedbackLoyaltyJoiner(deps) {
  if (!deps || typeof deps.find !== "function") throw new Error("createFeedbackLoyaltyJoiner requires { find, join, earn }");
  return async function handleFeedbackJoin(feedback = {}) {
    const tenantId = Number(feedback.tenant_id ?? feedback.tenantId ?? 0);
    const phone = feedback.phone ? String(feedback.phone).trim() : null;
    if (!tenantId || !phone) return { skipped: "NO_TENANT_OR_PHONE" };

    let membership = null;
    try {
      membership = await deps.find(tenantId, phone);
    } catch (e) {
      membership = null;
    }
    let joined = false;
    if (!membership) {
      try {
        membership = await deps.join(tenantId, { phone, name: feedback.name || null, email: feedback.email || null });
        joined = true;
      } catch (error) {
        if (error && error.code === "ALREADY_A_MEMBER") {
          membership = await deps.find(tenantId, phone).catch(() => null);
        } else if (error && error.code === "NO_LOYALTY_PROGRAM") {
          return { skipped: "NO_LOYALTY_PROGRAM", joined: false };
        } else {
          throw error;
        }
      }
    }

    const orderId = feedback.order_id ?? feedback.orderId ?? null;
    const invoiceId = feedback.invoice_id ?? feedback.invoiceId ?? null;
    const hasAmount = feedback.amount_minor !== undefined || feedback.amount !== undefined || feedback.total !== undefined;
    let earn = { skipped: "NO_ORDER" };
    if (orderId || invoiceId) {
      if (hasAmount) {
        earn = await deps.earn({
          tenant_id: tenantId,
          phone,
          order_id: orderId ? Number(orderId) : null,
          invoice_id: invoiceId ? Number(invoiceId) : null,
          amount_minor: feedback.amount_minor ?? feedback.amount ?? feedback.total ?? null,
        });
      } else {
        // Amount unknown — the earn engine needs it; surface the gap honestly.
        earn = { skipped: "NO_AMOUNT" };
      }
    }
    return { joined, membership_id: membership ? Number(membership.id) : null, earn };
  };
}

module.exports = {
  MEMBERSHIP_STATUSES,
  TRANSACTION_TYPES,
  normalizePaidOrderPayload,
  computeEarnPoints,
  computeRedeemValue,
  resolveTier,
  generateReferralCode,
  generateCardToken,
  createFeedbackLoyaltyJoiner,
};
