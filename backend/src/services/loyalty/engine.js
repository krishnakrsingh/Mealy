/**
 * Loyalty engine — the earn logic over a pluggable store.
 *
 * This module NEVER touches the database directly. It only speaks the store
 * contract, so it can be unit tested against an in-memory store without
 * MySQL. All pure calculations live in `loyalty/pure.js`; this file only
 * orchestrates `findMembership -> getProgram -> listTiers -> earn` and
 * keeps idempotency per invoice / order.
 */

const money = require("../../utils/money");
const {
  normalizePaidOrderPayload,
  computeEarnPoints,
  resolveTier,
} = require("./pure");

/**
 * Build the loyalty engine over a store.
 *
 * Store contract:
 *   findMembership(tenantId, phone)          -> membership|null
 *   getProgram(tenantId)                     -> programme|null
 *   listTiers(tenantId, programId)           -> tiers[]
 *   hasTransaction(tenantId, idempotencyKey) -> boolean
 *   insertTransaction(entry)                 -> { id }
 *   updateMembership(tenantId, membershipId, patch) -> void
 *
 * @param {{store:object}} options
 */
function createLoyaltyEngine({ store }) {
  if (!store) throw new Error("createLoyaltyEngine requires a store");

  /**
   * Earn the points of a paid order. Idempotent per invoice.
   * @param {object} payload the `order.paid` payload
   * @returns {Promise<object>} what happened
   */
  async function earnOnPaidOrder(payload = {}) {
    const order = normalizePaidOrderPayload(payload);
    if (!order.tenantId) return { skipped: "NO_TENANT" };
    if (!order.phone) return { skipped: "NO_CUSTOMER" };
    if (!order.amountMinor) return { skipped: "NO_AMOUNT" };

    const reference = order.invoiceId || order.orderId;
    if (!reference) return { skipped: "NO_REFERENCE" };

    const idempotencyKey = `earn:${order.invoiceId ? `invoice:${order.invoiceId}` : `order:${order.orderId}`}`;

    if (await store.hasTransaction(order.tenantId, idempotencyKey)) {
      return { skipped: "ALREADY_EARNED", idempotencyKey };
    }

    const membership = await store.findMembership(order.tenantId, order.phone);
    if (!membership) return { skipped: "NO_MEMBERSHIP" };
    if (String(membership.status || "active") !== "active") {
      return { skipped: "MEMBERSHIP_INACTIVE" };
    }

    const program = await store.getProgram(order.tenantId);
    if (!program || Number(program.is_active ?? 1) !== 1) {
      return { skipped: "NO_PROGRAM" };
    }

    const tiers = await store.listTiers(order.tenantId, program.id);
    const lifetimePoints = Number(membership.lifetime_points || 0);
    const tier = resolveTier(tiers, lifetimePoints);

    const { points, stamps } = computeEarnPoints({
      mode: program.mode,
      earnRate: Number(program.earn_rate || 0),
      earnMultiplier: tier ? Number(tier.earn_multiplier || 1) : 1,
      amountMinor: order.amountMinor,
    });

    if (points <= 0 && stamps <= 0) return { skipped: "NOTHING_TO_EARN" };

    const balanceAfter = Number(membership.points_balance || 0) + points;
    const stampsAfter = Number(membership.stamps_balance || 0) + stamps;
    const lifetimeAfter = lifetimePoints + points;

    let inserted;
    try {
      inserted = await store.insertTransaction({
        tenantId: order.tenantId,
        membershipId: Number(membership.id),
        type: "earn",
        points,
        stamps,
        amount: money.toMajor(order.amountMinor),
        orderId: order.orderId,
        invoiceId: order.invoiceId,
        description: `Earned on order ${reference}`,
        idempotencyKey,
        balanceAfter,
      });
    } catch (error) {
      // The unique idempotency key caught a concurrent duplicate.
      if (error && (error.code === "ER_DUP_ENTRY" || error.errno === 1062)) {
        return { skipped: "ALREADY_EARNED", idempotencyKey };
      }
      throw error;
    }

    await store.updateMembership(order.tenantId, Number(membership.id), {
      points_balance: balanceAfter,
      stamps_balance: stampsAfter,
      lifetime_points: lifetimeAfter,
      loyalty_tier_id: tier ? Number(tier.id) : membership.loyalty_tier_id ?? null,
    });

    return {
      earned: true,
      points,
      stamps,
      membership_id: Number(membership.id),
      tier_id: tier ? Number(tier.id) : null,
      idempotencyKey,
      transaction_id: inserted?.id ?? null,
    };
  }

  return { earnOnPaidOrder };
}

module.exports = {
  createLoyaltyEngine,
};
