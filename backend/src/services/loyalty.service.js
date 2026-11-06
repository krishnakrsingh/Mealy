/**
 * Loyalty programme: programmes, tiers, memberships, points and stamps.
 *
 * The points are earned by an EVENT SUBSCRIBER on `order.paid` so every order
 * source (POS, QR, kiosk, aggregator) is covered. The subscriber is
 * idempotent: one invoice can only ever earn once, even when the event is
 * delivered twice.
 *
 * The earn logic lives in `createLoyaltyEngine({ store })` so it can be unit
 * tested against an in-memory store without MySQL.
 */

const crypto = require("crypto");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const audit = require("./audit.service");
const events = require("./events.service");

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

/* -------------------------------------------------------------------------- */
/* Engine — the earn / redeem logic over a pluggable store                    */
/* -------------------------------------------------------------------------- */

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

/* -------------------------------------------------------------------------- */
/* Default store (MySQL)                                                       */
/* -------------------------------------------------------------------------- */

function createDbStore() {
  return {
    async findMembership(tenantId, phone) {
      return queryOne(
        `SELECT id, points_balance, stamps_balance, lifetime_points, loyalty_tier_id, status
           FROM loyalty_memberships
          WHERE tenant_id = ? AND phone = ?
          LIMIT 1`,
        [tenantId, phone]
      );
    },
    async getProgram(tenantId) {
      return queryOne(
        `SELECT id, mode, earn_rate, redeem_rate, min_redemption_points, is_active
           FROM loyalty_programs
          WHERE tenant_id = ?
          LIMIT 1`,
        [tenantId]
      );
    },
    async listTiers(tenantId, programId) {
      return query(
        `SELECT id, name, min_lifetime_points, earn_multiplier, redeem_rate
           FROM loyalty_tiers
          WHERE tenant_id = ? AND loyalty_program_id = ?
          ORDER BY min_lifetime_points ASC`,
        [tenantId, programId]
      );
    },
    async hasTransaction(tenantId, idempotencyKey) {
      const row = await queryOne(
        `SELECT id FROM loyalty_transactions
          WHERE tenant_id = ? AND idempotency_key = ?
          LIMIT 1`,
        [tenantId, idempotencyKey]
      );
      return Boolean(row);
    },
    async insertTransaction(entry) {
      const result = await query(
        `INSERT INTO loyalty_transactions
           (membership_id, tenant_id, type, points, stamps, amount, balance_after,
            order_id, invoice_id, description, idempotency_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.membershipId,
          entry.tenantId,
          entry.type,
          entry.points || 0,
          entry.stamps || 0,
          entry.amount || 0,
          entry.balanceAfter || 0,
          entry.orderId ?? null,
          entry.invoiceId ?? null,
          entry.description ?? null,
          entry.idempotencyKey ?? null,
        ]
      );
      return { id: Number(result.insertId) };
    },
    async updateMembership(tenantId, membershipId, patch) {
      await query(
        `UPDATE loyalty_memberships
            SET points_balance = ?, stamps_balance = ?, lifetime_points = ?, loyalty_tier_id = ?
          WHERE id = ? AND tenant_id = ?`,
        [
          patch.points_balance ?? 0,
          patch.stamps_balance ?? 0,
          patch.lifetime_points ?? 0,
          patch.loyalty_tier_id ?? null,
          membershipId,
          tenantId,
        ]
      );
    },
  };
}

let defaultEngine = null;

/**
 * The engine backed by MySQL.
 * @returns {ReturnType<typeof createLoyaltyEngine>}
 */
function getDefaultEngine() {
  if (!defaultEngine) defaultEngine = createLoyaltyEngine({ store: createDbStore() });
  return defaultEngine;
}

/* -------------------------------------------------------------------------- */
/* Programmes and tiers                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The loyalty programme of a tenant.
 * @param {number} tenantId
 */
async function getProgram(tenantId) {
  return queryOne(
    `SELECT id, tenant_id, name, mode, currency, earn_rate, redeem_rate,
            min_redemption_points, points_expiry_days, birthday_bonus_points,
            referral_bonus_points, referral_invitee_bonus_points, is_wallet_enabled,
            is_active, created_at, updated_at
       FROM loyalty_programs
      WHERE tenant_id = ?
      LIMIT 1`,
    [tenantId]
  );
}

/**
 * Create (or replace) the loyalty programme of a tenant.
 * @param {number} tenantId
 * @param {object} payload
 */
async function saveProgram(tenantId, payload = {}) {
  const name = String(payload.name || "Loyalty").trim();
  const data = {
    name,
    mode: payload.mode === "stamps" ? "stamps" : "points",
    currency: payload.currency || "INR",
    earn_rate: Number(payload.earn_rate ?? 1),
    redeem_rate: Number(payload.redeem_rate ?? 1),
    min_redemption_points: Math.max(0, Number(payload.min_redemption_points ?? 100)),
    points_expiry_days:
      payload.points_expiry_days === undefined || payload.points_expiry_days === null
        ? null
        : Number(payload.points_expiry_days),
    birthday_bonus_points: Math.max(0, Number(payload.birthday_bonus_points ?? 0)),
    referral_bonus_points: Math.max(0, Number(payload.referral_bonus_points ?? 0)),
    referral_invitee_bonus_points: Math.max(
      0,
      Number(payload.referral_invitee_bonus_points ?? 0)
    ),
    is_wallet_enabled: payload.is_wallet_enabled ? 1 : 0,
    is_active: payload.is_active === false ? 0 : 1,
  };

  await query(
    `INSERT INTO loyalty_programs
       (tenant_id, name, mode, currency, earn_rate, redeem_rate, min_redemption_points,
        points_expiry_days, birthday_bonus_points, referral_bonus_points,
        referral_invitee_bonus_points, is_wallet_enabled, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       name = VALUES(name), mode = VALUES(mode), currency = VALUES(currency),
       earn_rate = VALUES(earn_rate), redeem_rate = VALUES(redeem_rate),
       min_redemption_points = VALUES(min_redemption_points),
       points_expiry_days = VALUES(points_expiry_days),
       birthday_bonus_points = VALUES(birthday_bonus_points),
       referral_bonus_points = VALUES(referral_bonus_points),
       referral_invitee_bonus_points = VALUES(referral_invitee_bonus_points),
       is_wallet_enabled = VALUES(is_wallet_enabled), is_active = VALUES(is_active)`,
    [
      tenantId,
      data.name,
      data.mode,
      data.currency,
      data.earn_rate,
      data.redeem_rate,
      data.min_redemption_points,
      data.points_expiry_days,
      data.birthday_bonus_points,
      data.referral_bonus_points,
      data.referral_invitee_bonus_points,
      data.is_wallet_enabled,
      data.is_active,
    ]
  );

  events.emit("loyalty.program_saved", { tenant_id: tenantId });
  return getProgram(tenantId);
}

/**
 * The tiers of a programme.
 * @param {number} tenantId
 */
async function listTiers(tenantId) {
  const rows = await query(
    `SELECT id, loyalty_program_id, tenant_id, name, min_lifetime_points,
            earn_multiplier, redeem_rate, sort_order
       FROM loyalty_tiers
      WHERE tenant_id = ?
      ORDER BY min_lifetime_points ASC, sort_order ASC`,
    [tenantId]
  );
  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    min_lifetime_points: Number(row.min_lifetime_points || 0),
    earn_multiplier: Number(row.earn_multiplier || 1),
    redeem_rate: Number(row.redeem_rate || 1),
    sort_order: Number(row.sort_order || 0),
  }));
}

/**
 * Create a tier.
 * @param {number} tenantId
 * @param {object} payload
 */
async function createTier(tenantId, payload = {}) {
  const program = await getProgram(tenantId);
  if (!program) {
    throw AppError.badRequest("NO_LOYALTY_PROGRAM", "Create the loyalty programme first");
  }

  const name = String(payload.name || "").trim();
  if (!name) throw AppError.badRequest("TIER_NAME_REQUIRED", "A tier name is required");

  const result = await query(
    `INSERT INTO loyalty_tiers
       (loyalty_program_id, tenant_id, name, min_lifetime_points, earn_multiplier, redeem_rate, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      program.id,
      tenantId,
      name,
      Math.max(0, Number(payload.min_lifetime_points ?? 0)),
      Number(payload.earn_multiplier ?? 1),
      Number(payload.redeem_rate ?? program.redeem_rate ?? 1),
      Math.max(0, Number(payload.sort_order ?? 100)),
    ]
  );

  events.emit("loyalty.tier_created", {
    tenant_id: tenantId,
    tier_id: Number(result.insertId),
  });
  return listTiers(tenantId);
}

/**
 * Update a tier.
 * @param {number} tenantId
 * @param {number} tierId
 * @param {object} payload
 */
async function updateTier(tenantId, tierId, payload = {}) {
  const tier = await queryOne(
    "SELECT id FROM loyalty_tiers WHERE id = ? AND tenant_id = ? LIMIT 1",
    [tierId, tenantId]
  );
  if (!tier) throw AppError.notFound("TIER_NOT_FOUND", "Tier not found");

  const sets = [];
  const params = [];

  if (payload.name !== undefined) {
    sets.push("name = ?");
    params.push(String(payload.name).trim());
  }
  if (payload.min_lifetime_points !== undefined) {
    sets.push("min_lifetime_points = ?");
    params.push(Math.max(0, Number(payload.min_lifetime_points)));
  }
  if (payload.earn_multiplier !== undefined) {
    sets.push("earn_multiplier = ?");
    params.push(Number(payload.earn_multiplier));
  }
  if (payload.redeem_rate !== undefined) {
    sets.push("redeem_rate = ?");
    params.push(Number(payload.redeem_rate));
  }
  if (payload.sort_order !== undefined) {
    sets.push("sort_order = ?");
    params.push(Number(payload.sort_order));
  }

  if (sets.length) {
    await query(
      `UPDATE loyalty_tiers SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, tierId, tenantId]
    );
  }

  await reassignTiers(tenantId);
  return listTiers(tenantId);
}

/**
 * Delete a tier.
 * @param {number} tenantId
 * @param {number} tierId
 */
async function deleteTier(tenantId, tierId) {
  const tier = await queryOne(
    "SELECT id FROM loyalty_tiers WHERE id = ? AND tenant_id = ? LIMIT 1",
    [tierId, tenantId]
  );
  if (!tier) throw AppError.notFound("TIER_NOT_FOUND", "Tier not found");

  await query("DELETE FROM loyalty_tiers WHERE id = ? AND tenant_id = ?", [tierId, tenantId]);
  await reassignTiers(tenantId);
  return listTiers(tenantId);
}

/**
 * Recompute the tier of every member of a tenant.
 * @param {number} tenantId
 */
async function reassignTiers(tenantId) {
  const program = await getProgram(tenantId);
  if (!program) return 0;

  const tiers = await listTiers(tenantId);
  if (!tiers.length) return 0;

  const members = await query(
    `SELECT id, lifetime_points FROM loyalty_memberships WHERE tenant_id = ?`,
    [tenantId]
  );

  let changed = 0;
  for (const member of members) {
    const tier = resolveTier(tiers, Number(member.lifetime_points || 0));
    const tierId = tier ? tier.id : null;
    await query(
      "UPDATE loyalty_memberships SET loyalty_tier_id = ? WHERE id = ? AND tenant_id = ?",
      [tierId, Number(member.id), tenantId]
    );
    changed += 1;
  }

  return changed;
}

/* -------------------------------------------------------------------------- */
/* Memberships                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Join the loyalty programme.
 * @param {number} tenantId
 * @param {{phone:string, name?:string, email?:string, birth_date?:string, referral_code?:string}} payload
 */
async function joinProgram(tenantId, payload = {}) {
  const phone = String(payload.phone || "").trim();
  if (!phone) throw AppError.badRequest("PHONE_REQUIRED", "A phone number is required");

  const program = await getProgram(tenantId);
  if (!program) {
    throw AppError.badRequest("NO_LOYALTY_PROGRAM", "Create the loyalty programme first");
  }

  const existing = await queryOne(
    "SELECT id FROM loyalty_memberships WHERE tenant_id = ? AND phone = ? LIMIT 1",
    [tenantId, phone]
  );
  if (existing) {
    throw AppError.conflict("ALREADY_A_MEMBER", "This phone number is already a member");
  }

  let referredBy = null;
  const referralCode = String(payload.referral_code || "").trim();
  if (referralCode) {
    const referrer = await queryOne(
      "SELECT id FROM loyalty_memberships WHERE tenant_id = ? AND referral_code = ? LIMIT 1",
      [tenantId, referralCode]
    );
    if (referrer) referredBy = Number(referrer.id);
  }

  const referralCodeOwn = generateReferralCode();
  const cardToken = generateCardToken();

  const result = await query(
    `INSERT INTO loyalty_memberships
       (tenant_id, loyalty_program_id, phone, name, email, birth_date, points_balance,
        stamps_balance, lifetime_points, referral_code, referred_by_membership_id,
        card_token, status, joined_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 'active', NOW())`,
    [
      tenantId,
      program.id,
      phone,
      payload.name ?? null,
      payload.email ?? null,
      payload.birth_date ?? null,
      referralCodeOwn,
      referredBy,
      cardToken,
    ]
  );

  const membershipId = Number(result.insertId);

  // The referral bonuses.
  if (referredBy && Number(program.referral_bonus_points || 0) > 0) {
    await grantPoints(tenantId, referredBy, {
      points: Number(program.referral_bonus_points),
      type: "referral",
      description: `Referral bonus for a new member`,
    });
  }
  if (referredBy && Number(program.referral_invitee_bonus_points || 0) > 0) {
    await grantPoints(tenantId, membershipId, {
      points: Number(program.referral_invitee_bonus_points),
      type: "referral",
      description: "Welcome bonus",
    });
  }

  events.emit("loyalty.member_joined", {
    tenant_id: tenantId,
    membership_id: membershipId,
    phone,
  });

  return getMembership(tenantId, membershipId);
}

/**
 * Look a member up by phone, e-mail or card token.
 * @param {number} tenantId
 * @param {{phone?:string, email?:string, card_token?:string}} payload
 */
async function findMembership(tenantId, payload = {}) {
  const phone = payload.phone ? String(payload.phone).trim() : null;
  const email = payload.email ? String(payload.email).trim().toLowerCase() : null;
  const cardToken = payload.card_token ? String(payload.card_token).trim() : null;

  if (!phone && !email && !cardToken) {
    throw AppError.badRequest("LOOKUP_KEY_REQUIRED", "A phone, e-mail or card token is required");
  }

  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (phone) {
    where.push("phone = ?");
    params.push(phone);
  }
  if (email) {
    where.push("email = ?");
    params.push(email);
  }
  if (cardToken) {
    where.push("card_token = ?");
    params.push(cardToken);
  }

  return queryOne(
    `SELECT id, tenant_id, loyalty_program_id, phone, name, email, birth_date,
            points_balance, stamps_balance, lifetime_points, loyalty_tier_id,
            wallet_balance, referral_code, referred_by_membership_id, card_token,
            status, joined_at, created_at
       FROM loyalty_memberships
      WHERE ${where.join(" AND ")}
      LIMIT 1`,
    params
  );
}

/**
 * @param {number} tenantId
 * @param {number} membershipId
 */
async function getMembership(tenantId, membershipId) {
  const member = await queryOne(
    `SELECT id, tenant_id, loyalty_program_id, phone, name, email, birth_date,
            points_balance, stamps_balance, lifetime_points, loyalty_tier_id,
            wallet_balance, referral_code, referred_by_membership_id, card_token,
            status, joined_at, created_at
       FROM loyalty_memberships
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [membershipId, tenantId]
  );
  if (!member) throw AppError.notFound("MEMBERSHIP_NOT_FOUND", "Member not found");

  return {
    ...member,
    id: Number(member.id),
    points_balance: Number(member.points_balance || 0),
    stamps_balance: Number(member.stamps_balance || 0),
    lifetime_points: Number(member.lifetime_points || 0),
    wallet_balance_minor: money.toMinor(member.wallet_balance || 0),
    wallet_balance: money.format(money.toMinor(member.wallet_balance || 0)),
  };
}

/**
 * List the members of a tenant.
 * @param {number} tenantId
 * @param {{search?:string, page?:number, perPage?:number}} [filters]
 */
async function listMemberships(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.search) {
    const like = `%${String(filters.search).trim()}%`;
    where.push("(phone LIKE ? OR name LIKE ? OR email LIKE ? OR referral_code = ?)");
    params.push(like, like, like, String(filters.search).trim());
  }

  const page = Math.max(1, Number(filters.page || 1));
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage || 50)));
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT id, phone, name, email, birth_date, points_balance, stamps_balance,
            lifetime_points, loyalty_tier_id, wallet_balance, referral_code, card_token,
            status, joined_at
       FROM loyalty_memberships
      WHERE ${where.join(" AND ")}
      ORDER BY lifetime_points DESC, id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const total = await queryOne(
    `SELECT COUNT(*) AS total FROM loyalty_memberships WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    members: rows.map((row) => ({
      ...row,
      id: Number(row.id),
      points_balance: Number(row.points_balance || 0),
      stamps_balance: Number(row.stamps_balance || 0),
      lifetime_points: Number(row.lifetime_points || 0),
      wallet_balance_minor: money.toMinor(row.wallet_balance || 0),
    })),
    pagination: {
      page,
      perPage,
      total: Number(total?.total || 0),
      totalPages: Math.ceil(Number(total?.total || 0) / perPage),
    },
  };
}

/**
 * Update a member.
 * @param {number} tenantId
 * @param {number} membershipId
 * @param {object} payload
 */
async function updateMembership(tenantId, membershipId, payload = {}) {
  await getMembership(tenantId, membershipId);

  const sets = [];
  const params = [];

  const push = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (payload.name !== undefined) push("name", payload.name);
  if (payload.email !== undefined) push("email", payload.email);
  if (payload.birth_date !== undefined) push("birth_date", payload.birth_date);
  if (payload.status !== undefined) {
    const status = String(payload.status).toLowerCase();
    if (!MEMBERSHIP_STATUSES.includes(status)) {
      throw AppError.badRequest("INVALID_MEMBERSHIP_STATUS", "Unknown membership status");
    }
    push("status", status);
  }
  if (payload.wallet_balance !== undefined) {
    push("wallet_balance", money.toMajor(money.toMinor(payload.wallet_balance)));
  }

  if (sets.length) {
    await query(
      `UPDATE loyalty_memberships SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`,
      [...params, membershipId, tenantId]
    );
  }

  return getMembership(tenantId, membershipId);
}

/**
 * Delete a member.
 * @param {number} tenantId
 * @param {number} membershipId
 */
async function deleteMembership(tenantId, membershipId) {
  await getMembership(tenantId, membershipId);
  await query("DELETE FROM loyalty_memberships WHERE id = ? AND tenant_id = ?", [
    membershipId,
    tenantId,
  ]);
  events.emit("loyalty.member_deleted", {
    tenant_id: tenantId,
    membership_id: Number(membershipId),
  });
  return { id: Number(membershipId), deleted: true };
}

/**
 * The transactions of a member.
 * @param {number} tenantId
 * @param {number} membershipId
 * @param {{limit?:number}} [filters]
 */
async function listTransactions(tenantId, membershipId, filters = {}) {
  const limit = Math.min(500, Math.max(1, Number(filters.limit || 100)));
  return query(
    `SELECT id, membership_id, type, points, stamps, amount, balance_after, order_id,
            invoice_id, description, created_at
       FROM loyalty_transactions
      WHERE tenant_id = ? AND membership_id = ?
      ORDER BY id DESC
      LIMIT ${limit}`,
    [tenantId, membershipId]
  );
}

/* -------------------------------------------------------------------------- */
/* Points                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Add (or remove) points on a member.
 * @param {number} tenantId
 * @param {number} membershipId
 * @param {{points:number, type?:string, description?:string, order_id?:number, invoice_id?:number, actor?:string}} payload
 */
async function grantPoints(tenantId, membershipId, payload = {}) {
  const points = Math.round(Number(payload.points || 0));
  const type = payload.type || (points >= 0 ? "bonus" : "adjust");

  return withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT points_balance, lifetime_points FROM loyalty_memberships
        WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [membershipId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("MEMBERSHIP_NOT_FOUND", "Member not found");

    const member = rows[0];
    const balanceAfter = Math.max(0, Number(member.points_balance || 0) + points);
    const lifetimeAfter = Math.max(
      0,
      Number(member.lifetime_points || 0) + (points > 0 ? points : 0)
    );

    await conn.query(
      `INSERT INTO loyalty_transactions
         (membership_id, tenant_id, type, points, stamps, amount, balance_after,
          order_id, invoice_id, description, created_by)
       VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`,
      [
        membershipId,
        tenantId,
        type,
        points,
        balanceAfter,
        payload.order_id ?? null,
        payload.invoice_id ?? null,
        payload.description ?? null,
        payload.actor ?? null,
      ]
    );

    await conn.query(
      `UPDATE loyalty_memberships
          SET points_balance = ?, lifetime_points = ?
        WHERE id = ? AND tenant_id = ?`,
      [balanceAfter, lifetimeAfter, membershipId, tenantId]
    );

    return { balance: balanceAfter, lifetime_points: lifetimeAfter };
  });
}

/**
 * Redeem points at checkout.
 * @param {number} tenantId
 * @param {number} membershipId
 * @param {{points:number, order_id?:number, invoice_id?:number, actor?:string}} payload
 */
async function redeemPoints(tenantId, membershipId, payload = {}) {
  const member = await getMembership(tenantId, membershipId);
  const program = await getProgram(tenantId);
  if (!program) {
    throw AppError.badRequest("NO_LOYALTY_PROGRAM", "Create the loyalty programme first");
  }

  const tiers = await listTiers(tenantId);
  const tier = resolveTier(tiers, Number(member.lifetime_points || 0));
  const redeemRate = tier ? Number(tier.redeem_rate || program.redeem_rate) : Number(program.redeem_rate);

  const points = Math.floor(Number(payload.points || 0));
  const value = computeRedeemValue({
    points,
    redeemRate,
    minRedemptionPoints: Number(program.min_redemption_points || 0),
  });

  if (!value.allowed) {
    throw AppError.badRequest("REDEMPTION_NOT_ALLOWED", "This redemption is not allowed", {
      reason: value.reason,
      minimum: value.minimum,
    });
  }

  if (points > Number(member.points_balance || 0)) {
    throw AppError.badRequest("NOT_ENOUGH_POINTS", "The member does not have enough points");
  }

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      `SELECT points_balance FROM loyalty_memberships WHERE id = ? AND tenant_id = ? FOR UPDATE`,
      [membershipId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("MEMBERSHIP_NOT_FOUND", "Member not found");

    const balanceAfter = Math.max(0, Number(rows[0].points_balance || 0) - points);

    await conn.query(
      `INSERT INTO loyalty_transactions
         (membership_id, tenant_id, type, points, stamps, amount, balance_after,
          order_id, invoice_id, description, created_by)
       VALUES (?, ?, 'redeem', ?, 0, ?, ?, ?, ?, ?, ?)`,
      [
        membershipId,
        tenantId,
        -points,
        money.toMajor(value.amountMinor),
        balanceAfter,
        payload.order_id ?? null,
        payload.invoice_id ?? null,
        payload.description || "Points redeemed",
        payload.actor ?? null,
      ]
    );

    await conn.query(
      "UPDATE loyalty_memberships SET points_balance = ? WHERE id = ? AND tenant_id = ?",
      [balanceAfter, membershipId, tenantId]
    );
  });

  events.emit("loyalty.redeemed", {
    tenant_id: tenantId,
    membership_id: Number(membershipId),
    points,
    amount_minor: value.amountMinor,
  });

  await audit.record(
    {
      action: audit.ACTIONS.PAYMENT,
      entity: "loyalty_membership",
      entity_id: Number(membershipId),
      summary: `${points} points redeemed`,
      meta: { amount_minor: value.amountMinor },
    },
    { tenant_id: tenantId, username: payload.actor }
  );

  return {
    membership_id: Number(membershipId),
    points_redeemed: points,
    amount_minor: value.amountMinor,
    amount: money.format(value.amountMinor),
    balance: Math.max(0, Number(member.points_balance || 0) - points),
  };
}

/**
 * Grant the birthday bonus of a member.
 * @param {number} tenantId
 * @param {number} membershipId
 */
async function grantBirthdayBonus(tenantId, membershipId) {
  const program = await getProgram(tenantId);
  if (!program || !Number(program.birthday_bonus_points || 0)) {
    return { skipped: "NO_BIRTHDAY_BONUS" };
  }
  const member = await getMembership(tenantId, membershipId);
  if (!member.birth_date) return { skipped: "NO_BIRTHDAY" };

  const result = await grantPoints(tenantId, membershipId, {
    points: Number(program.birthday_bonus_points),
    type: "birthday",
    description: "Birthday bonus",
  });

  events.emit("loyalty.birthday_bonus", {
    tenant_id: tenantId,
    membership_id: Number(membershipId),
    points: Number(program.birthday_bonus_points),
  });

  return result;
}

/* -------------------------------------------------------------------------- */
/* Subscriber                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Subscribe the loyalty engine to `order.paid`.
 * @param {{engine?:object}} [options]
 * @returns {Function} the unsubscribe function
 */
function registerLoyaltySubscriber(options = {}) {
  const engine = options.engine || getDefaultEngine();
  return events.on(
    "order.paid",
    async (payload) => {
      try {
        await engine.earnOnPaidOrder(payload);
      } catch (error) {
        console.error("[loyalty] order.paid subscriber failed:", error.message);
      }
    },
    { name: "loyalty.earn" }
  );
}

// Register the subscriber as soon as the module is loaded.
registerLoyaltySubscriber();

/* -------------------------------------------------------------------------- */
/* FEA-06: feedback -> auto-join loyalty + earn backfill                      */
/* -------------------------------------------------------------------------- */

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

/**
 * DB-backed auto-join on guest feedback save.
 * @param {number} tenantId
 * @param {{phone:string, name?:string, email?:string, order_id?:number, invoice_id?:number, amount_minor?:number, amount?:number, total?:number}} feedback
 * @param {{joiner?:Function, engine?:object}} [opts]
 */
async function autoJoinLoyaltyOnFeedbackDB(tenantId, feedback = {}, opts = {}) {
  const engine = opts.engine || getDefaultEngine();
  const handler = opts.joiner || createFeedbackLoyaltyJoiner({
    find: async (tid, phone) => {
      try {
        return await findMembership(tid, { phone });
      } catch (e) {
        return null;
      }
    },
    join: (tid, payload) => joinProgram(tid, payload),
    earn: (payload) => engine.earnOnPaidOrder(payload),
  });
  const result = await handler({ ...feedback, tenant_id: tenantId });
  if (result.joined) {
    events.emit("loyalty.member_joined", { tenant_id: Number(tenantId), phone: feedback.phone || null });
  }
  return result;
}

/**
 * Subscribe to `feedback.saved` (emitted by the feedback write path). The
 * listener only auto-joins + backfills — feedback storage itself is unchanged.
 * @param {{engine?:object}} [options]
 * @returns {Function} unsubscribe function
 */
function registerFeedbackLoyaltySubscriber(options = {}) {
  return events.on(
    "feedback.saved",
    async (payload) => {
      try {
        const tenantId = Number(payload.tenant_id ?? payload.tenantId ?? 0);
        if (!tenantId) return;
        await autoJoinLoyaltyOnFeedbackDB(tenantId, payload, { engine: options.engine });
      } catch (error) {
        console.error("[loyalty] feedback.saved subscriber failed:", error && error.message ? error.message : error);
      }
    },
    { name: "loyalty.feedback_join" }
  );
}

try {
  registerFeedbackLoyaltySubscriber();
} catch (e) {
  /* events unavailable — auto-join still callable directly */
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
  createLoyaltyEngine,
  createDbStore,
  getDefaultEngine,
  getProgram,
  saveProgram,
  listTiers,
  createTier,
  updateTier,
  deleteTier,
  reassignTiers,
  joinProgram,
  findMembership,
  getMembership,
  listMemberships,
  updateMembership,
  deleteMembership,
  listTransactions,
  grantPoints,
  redeemPoints,
  grantBirthdayBonus,
  registerLoyaltySubscriber,
  createFeedbackLoyaltyJoiner,
  autoJoinLoyaltyOnFeedbackDB,
  registerFeedbackLoyaltySubscriber,
};
