/**
 * Gift cards: issue, activate, reload, redeem, expire and write off.
 *
 * The PIN is stored as a bcrypt hash and every movement is written to the
 * `gift_card_transactions` ledger.
 */

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { CONFIG } = require("../config");
const { query, queryOne, withTransaction } = require("../db/pool");
const { AppError } = require("../utils/errors");
const money = require("../utils/money");
const audit = require("./audit.service");
const events = require("./events.service");

/** The statuses a gift card may hold. */
const GIFT_CARD_STATUSES = ["inactive", "active", "used", "expired", "blocked"];

/** The ledger entries. */
const GIFT_CARD_TRANSACTION_TYPES = [
  "issued",
  "reloaded",
  "redeemed",
  "refunded",
  "expired",
  "breakage",
];

const PIN_BCRYPT_ROUNDS = CONFIG.BCRYPT_ROUNDS;

/** Failed PIN attempts that lock the card, mirroring customer_account. */
const GIFT_CARD_MAX_PIN_ATTEMPTS = 5;

/** How long a card stays locked after the limit is hit. */
const GIFT_CARD_PIN_LOCK_MS = 15 * 60 * 1000;

/**
 * Per-card PIN failure counters: key -> { count, lockedUntil }.
 *
 * In-memory so the lock works before the migration below is applied.
 * It is per-process (a restart clears it) like the two_factor service;
 * `backend/migrations/2026_11_07_002_giftcard_attempts.sql` adds durable
 * columns (`failed_pin_attempts`, `pin_locked_until`) and the service
 * best-effort mirrors failures there so the lock survives restarts
 * once migrated.
 */
const giftCardPinAttempts = new Map();

function giftCardPinAttemptKey(tenantId, cardId) {
  return `${String(tenantId)}:${String(cardId)}`;
}

function isGiftCardPinLocked(tenantId, cardId, now = Date.now()) {
  return isGiftCardPinLockedKey(giftCardPinAttemptKey(tenantId, cardId), now);
}

function isGiftCardPinLockedKey(key, now = Date.now()) {
  const entry = giftCardPinAttempts.get(key);
  if (!entry) return false;
  if (entry.lockedUntil && Number(now) < entry.lockedUntil) return true;
  if (entry.lockedUntil && Number(now) >= entry.lockedUntil) {
    giftCardPinAttempts.delete(key);
  }
  return false;
}

function recordGiftCardPinFailure(tenantId, cardId, now = Date.now()) {
  return recordGiftCardPinFailureKey(giftCardPinAttemptKey(tenantId, cardId), now);
}

function recordGiftCardPinFailureKey(key, now = Date.now()) {
  const entry = giftCardPinAttempts.get(key) || { count: 0, lockedUntil: null };
  /* An expired lock starts a fresh window. */
  if (entry.lockedUntil && Number(now) >= entry.lockedUntil) {
    entry.count = 0;
    entry.lockedUntil = null;
  }
  entry.count += 1;
  if (entry.count >= GIFT_CARD_MAX_PIN_ATTEMPTS) {
    entry.lockedUntil = Number(now) + GIFT_CARD_PIN_LOCK_MS;
  }
  giftCardPinAttempts.set(key, entry);
  return entry;
}

function clearGiftCardPinFailures(tenantId, cardId) {
  return clearGiftCardPinFailuresKey(giftCardPinAttemptKey(tenantId, cardId));
}

function clearGiftCardPinFailuresKey(key) {
  giftCardPinAttempts.delete(key);
}

function getGiftCardPinAttemptState(tenantId, cardId) {
  const entry = giftCardPinAttempts.get(giftCardPinAttemptKey(tenantId, cardId));
  return entry ? { ...entry } : { count: 0, lockedUntil: null };
}

/**
 * Best-effort durable mirror of a failure. No-op when the migration has
 * not been applied yet (missing column/table errors are ignored so the
 * in-memory lock above stays authoritative pre-migration).
 */
function mirrorPinFailureToDb(tenantId, cardId) {
  query(
    `UPDATE gift_cards
        SET failed_pin_attempts = COALESCE(failed_pin_attempts, 0) + 1,
            pin_locked_until = CASE
              WHEN COALESCE(failed_pin_attempts, 0) + 1 >= ? THEN DATE_ADD(NOW(), INTERVAL 15 MINUTE)
              ELSE pin_locked_until
            END
      WHERE id = ? AND tenant_id = ?`,
    [GIFT_CARD_MAX_PIN_ATTEMPTS, cardId, tenantId]
  ).catch(() => {});
}

function mirrorPinSuccessToDb(tenantId, cardId) {
  query(
    `UPDATE gift_cards SET failed_pin_attempts = 0, pin_locked_until = NULL
      WHERE id = ? AND tenant_id = ?`,
    [cardId, tenantId]
  ).catch(() => {});
}

/**
 * Durable lock state when the migration is applied. Returns false when
 * the columns are absent so the in-memory lock rules.
 */
async function isGiftCardPinLockedFromDb(tenantId, cardId, now = new Date()) {
  try {
    const row = await queryOne(
      `SELECT pin_locked_until FROM gift_cards WHERE id = ? AND tenant_id = ? LIMIT 1`,
      [cardId, tenantId]
    );
    const lockedUntil = row && row.pin_locked_until ? new Date(row.pin_locked_until).getTime() : 0;
    return lockedUntil > now.getTime();
  } catch (error) {
    const missingColumn =
      error && (error.code === "ER_BAD_FIELD_ERROR" || /pin_locked_until/.test(String(error.message || "")));
    if (missingColumn) return false;
    throw error;
  }
}

/**
 * A unique, printable card number.
 * @param {string} [prefix="GC"]
 * @returns {string}
 */
function generateCardNumber(prefix = "GC") {
  const random = crypto.randomBytes(6).toString("hex").toUpperCase();
  return `${prefix}-${random.slice(0, 6)}-${random.slice(6)}`;
}

/**
 * Is the card past its expiry date?
 * @param {{expires_at?:string|null}} card
 * @param {Date} [now]
 * @returns {boolean}
 */
function isCardExpired(card, now = new Date()) {
  if (!card || !card.expires_at) return false;
  const expires = new Date(card.expires_at).getTime();
  if (Number.isNaN(expires)) return false;
  return expires < now.getTime();
}

/**
 * May the card be used right now?
 * @param {object} card
 * @param {Date} [now]
 * @returns {boolean}
 */
function isCardUsable(card, now = new Date()) {
  if (!card) return false;
  if (String(card.status || "").toLowerCase() !== "active") return false;
  if (isCardExpired(card, now)) return false;
  return Number(card.balance || 0) > 0;
}

/**
 * Read a money amount from a payload.
 *
 * `amount_minor` is already in minor units, `amount` is in major units.
 *
 * @param {{amount?:number, amount_minor?:number}} payload
 * @returns {number} minor units
 */
function readAmountMinor(payload = {}) {
  if (payload.amount_minor !== undefined && payload.amount_minor !== null) {
    return Math.max(0, Math.round(Number(payload.amount_minor) || 0));
  }
  return Math.max(0, money.toMinor(payload.amount || 0));
}

/**
 * Normalise a card row for the API.
 * @param {object} card
 */
function decorateCard(card) {
  if (!card) return card;
  const balanceMinor = money.toMinor(card.balance || 0);
  return {
    ...card,
    id: Number(card.id),
    balance_minor: balanceMinor,
    balance: money.format(balanceMinor, card.currency || "INR"),
    initial_balance_minor: money.toMinor(card.initial_balance || 0),
    has_pin: Boolean(card.pin_hash),
    is_expired: isCardExpired(card),
  };
}

/**
 * @param {number} tenantId
 * @param {number} cardId
 */
async function getGiftCard(tenantId, cardId) {
  const card = await queryOne(
    `SELECT id, tenant_id, card_number, pin_hash, customer_name, customer_phone,
            initial_balance, balance, currency, status, expires_at, activated_at,
            issued_by, broken_at, broken_reason, created_at, updated_at
       FROM gift_cards
      WHERE id = ? AND tenant_id = ?
      LIMIT 1`,
    [cardId, tenantId]
  );
  if (!card) throw AppError.notFound("GIFT_CARD_NOT_FOUND", "Gift card not found");
  return decorateCard(card);
}

/**
 * Look a card up by its number.
 * @param {number} tenantId
 * @param {string} cardNumber
 */
async function findGiftCard(tenantId, cardNumber) {
  const card = await queryOne(
    `SELECT id, tenant_id, card_number, pin_hash, customer_name, customer_phone,
            initial_balance, balance, currency, status, expires_at, activated_at,
            issued_by, broken_at, broken_reason, created_at, updated_at
       FROM gift_cards
      WHERE tenant_id = ? AND card_number = ?
      LIMIT 1`,
    [tenantId, String(cardNumber || "").trim()]
  );
  if (!card) throw AppError.notFound("GIFT_CARD_NOT_FOUND", "Gift card not found");
  return decorateCard(card);
}

/**
 * List the gift cards of a tenant.
 * @param {number} tenantId
 * @param {{search?:string, status?:string, page?:number, perPage?:number}} [filters]
 */
async function listGiftCards(tenantId, filters = {}) {
  const where = ["tenant_id = ?"];
  const params = [tenantId];

  if (filters.search) {
    const like = `%${String(filters.search).trim()}%`;
    where.push("(card_number LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)");
    params.push(like, like, like);
  }
  if (filters.status) {
    where.push("status = ?");
    params.push(String(filters.status).toLowerCase());
  }

  const page = Math.max(1, Number(filters.page || 1));
  const perPage = Math.min(200, Math.max(1, Number(filters.perPage || 50)));
  const offset = (page - 1) * perPage;

  const rows = await query(
    `SELECT id, card_number, customer_name, customer_phone, initial_balance, balance,
            currency, status, expires_at, activated_at, issued_by, broken_at, created_at
       FROM gift_cards
      WHERE ${where.join(" AND ")}
      ORDER BY id DESC
      LIMIT ${perPage} OFFSET ${offset}`,
    params
  );

  const total = await queryOne(
    `SELECT COUNT(*) AS total FROM gift_cards WHERE ${where.join(" AND ")}`,
    params
  );

  return {
    cards: rows.map(decorateCard),
    pagination: {
      page,
      perPage,
      total: Number(total?.total || 0),
      totalPages: Math.ceil(Number(total?.total || 0) / perPage),
    },
  };
}

/**
 * Issue a gift card.
 * @param {number} tenantId
 * @param {{customer_name?:string, customer_phone?:string, amount?:number, amount_minor?:number, currency?:string, expires_at?:string, pin?:string, issued_by?:string}} payload
 */
async function issueGiftCard(tenantId, payload = {}) {
  const amountMinor = readAmountMinor(payload);
  if (amountMinor <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The card value must be greater than zero");
  }

  const currency = payload.currency || "INR";
  const cardNumber = generateCardNumber();
  const pinHash = payload.pin ? await bcrypt.hash(String(payload.pin), PIN_BCRYPT_ROUNDS) : null;

  const cardId = await withTransaction(async (conn) => {
    const [result] = await conn.query(
      `INSERT INTO gift_cards
         (tenant_id, card_number, pin_hash, customer_name, customer_phone, initial_balance,
          balance, currency, status, expires_at, issued_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'inactive', ?, ?)`,
      [
        tenantId,
        cardNumber,
        pinHash,
        payload.customer_name ?? null,
        payload.customer_phone ?? null,
        money.toMajor(amountMinor, currency),
        money.toMajor(amountMinor, currency),
        currency,
        payload.expires_at ?? null,
        payload.issued_by ?? null,
      ]
    );
    const newId = Number(result.insertId);

    await conn.query(
      `INSERT INTO gift_card_transactions
         (gift_card_id, tenant_id, type, amount, balance_after, order_id, invoice_id, created_by)
       VALUES (?, ?, 'issued', ?, ?, NULL, NULL, ?)`,
      [newId, tenantId, money.toMajor(amountMinor, currency), money.toMajor(amountMinor, currency), payload.issued_by ?? null]
    );

    return newId;
  });

  events.emit("gift_card.issued", {
    tenant_id: tenantId,
    gift_card_id: cardId,
    card_number: cardNumber,
    amount_minor: amountMinor,
  });
  await audit.record(
    {
      action: audit.ACTIONS.CREATE,
      entity: "gift_card",
      entity_id: cardId,
      summary: `Gift card ${cardNumber} issued`,
      meta: { amount_minor: amountMinor },
    },
    { tenant_id: tenantId, username: payload.issued_by }
  );

  return getGiftCard(tenantId, cardId);
}

/**
 * Activate a gift card (and set its PIN).
 * @param {number} tenantId
 * @param {number} cardId
 * @param {{pin?:string, actor?:string}} [payload]
 */
async function activateGiftCard(tenantId, cardId, payload = {}) {
  const card = await getGiftCard(tenantId, cardId);
  if (card.status !== "inactive") {
    throw AppError.conflict("GIFT_CARD_ALREADY_ACTIVE", "This gift card is not inactive");
  }

  const pinHash = payload.pin
    ? await bcrypt.hash(String(payload.pin), PIN_BCRYPT_ROUNDS)
    : card.pin_hash;

  await query(
    `UPDATE gift_cards SET status = 'active', activated_at = NOW(), pin_hash = ?
      WHERE id = ? AND tenant_id = ?`,
    [pinHash, cardId, tenantId]
  );

  events.emit("gift_card.activated", { tenant_id: tenantId, gift_card_id: Number(cardId) });
  return getGiftCard(tenantId, cardId);
}

/**
 * Set (or change) the PIN of a gift card.
 * @param {number} tenantId
 * @param {number} cardId
 * @param {string} pin
 */
async function setGiftCardPin(tenantId, cardId, pin) {
  await getGiftCard(tenantId, cardId);
  if (!/^\d{4,8}$/.test(String(pin || "").trim())) {
    throw AppError.badRequest("INVALID_PIN", "The PIN must be 4 to 8 digits");
  }
  const hash = await bcrypt.hash(String(pin).trim(), PIN_BCRYPT_ROUNDS);
  await query("UPDATE gift_cards SET pin_hash = ? WHERE id = ? AND tenant_id = ?", [
    hash,
    cardId,
    tenantId,
  ]);
  /* A staff PIN reset also lifts a PIN lockout. */
  clearGiftCardPinFailures(tenantId, cardId);
  mirrorPinSuccessToDb(tenantId, cardId);
  return getGiftCard(tenantId, cardId);
}

/**
 * Verify the PIN of a gift card.
 * @param {number} tenantId
 * @param {number} cardId
 * @param {string} pin
 */
async function verifyGiftCardPin(tenantId, cardId, pin) {
  const card = await getGiftCard(tenantId, cardId);
  if (!card.pin_hash) {
    throw AppError.badRequest("PIN_NOT_SET", "This gift card has no PIN");
  }
  if (isGiftCardPinLocked(tenantId, cardId) || (await isGiftCardPinLockedFromDb(tenantId, cardId))) {
    throw AppError.tooManyRequests(
      "GIFT_CARD_PIN_LOCKED",
      "Too many incorrect PIN attempts. This gift card is temporarily locked, please try again later."
    );
  }
  const matches = await bcrypt.compare(String(pin || "").trim(), card.pin_hash);
  if (!matches) {
    recordGiftCardPinFailure(tenantId, cardId);
    mirrorPinFailureToDb(tenantId, cardId);
    throw AppError.unauthorized("PIN_INVALID", "Incorrect PIN");
  }
  clearGiftCardPinFailures(tenantId, cardId);
  mirrorPinSuccessToDb(tenantId, cardId);
  return { verified: true, card };
}

/**
 * Add value to a gift card.
 * @param {number} tenantId
 * @param {number} cardId
 * @param {{amount?:number, amount_minor?:number, actor?:string}} payload
 */
async function reloadGiftCard(tenantId, cardId, payload = {}) {
  const amountMinor = readAmountMinor(payload);
  if (amountMinor <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The reload amount must be greater than zero");
  }

  const card = await getGiftCard(tenantId, cardId);
  if (card.status === "expired" || card.status === "blocked") {
    throw AppError.conflict("GIFT_CARD_CLOSED", "This gift card cannot be reloaded");
  }

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT balance FROM gift_cards WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [cardId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("GIFT_CARD_NOT_FOUND", "Gift card not found");

    /* Recompute from the locked row so concurrent reloads do not clobber one another. */
    const balanceAfter = money.toMinor(rows[0].balance || 0) + amountMinor;

    await conn.query(
      "UPDATE gift_cards SET balance = ? WHERE id = ? AND tenant_id = ?",
      [money.toMajor(balanceAfter, card.currency || "INR"), cardId, tenantId]
    );
    await conn.query(
      `INSERT INTO gift_card_transactions
         (gift_card_id, tenant_id, type, amount, balance_after, order_id, invoice_id, created_by)
       VALUES (?, ?, 'reloaded', ?, ?, NULL, NULL, ?)`,
      [
        cardId,
        tenantId,
        money.toMajor(amountMinor, card.currency || "INR"),
        money.toMajor(balanceAfter, card.currency || "INR"),
        payload.actor ?? null,
      ]
    );
  });

  events.emit("gift_card.reloaded", {
    tenant_id: tenantId,
    gift_card_id: Number(cardId),
    amount_minor: amountMinor,
  });

  return getGiftCard(tenantId, cardId);
}

/**
 * Redeem value from a gift card.
 * @param {number} tenantId
 * @param {{card_number?:string, gift_card_id?:number, pin?:string, amount?:number, amount_minor?:number, order_id?:number, invoice_id?:number, actor?:string}} payload
 */
async function redeemGiftCard(tenantId, payload = {}) {
  const card = payload.gift_card_id
    ? await getGiftCard(tenantId, Number(payload.gift_card_id))
    : await findGiftCard(tenantId, payload.card_number);

  /* the decorated card carries `balance` as a formatted display string;
     the usability check needs the numeric value in minor units */
  if (!isCardUsable({ ...card, balance: card.balance_minor })) {
    throw AppError.conflict("GIFT_CARD_NOT_USABLE", "This gift card cannot be used");
  }

  if (card.has_pin) {
    if (!payload.pin) {
      throw AppError.badRequest("PIN_REQUIRED", "The PIN of this gift card is required");
    }
    if (isGiftCardPinLocked(tenantId, card.id) || (await isGiftCardPinLockedFromDb(tenantId, card.id))) {
      throw AppError.tooManyRequests(
        "GIFT_CARD_PIN_LOCKED",
        "Too many incorrect PIN attempts. This gift card is temporarily locked, please try again later."
      );
    }
    const matches = await bcrypt.compare(String(payload.pin).trim(), card.pin_hash);
    if (!matches) {
      recordGiftCardPinFailure(tenantId, card.id);
      mirrorPinFailureToDb(tenantId, card.id);
      throw AppError.unauthorized("PIN_INVALID", "Incorrect PIN");
    }
    clearGiftCardPinFailures(tenantId, card.id);
    mirrorPinSuccessToDb(tenantId, card.id);
  }

  const requested = readAmountMinor(payload);
  /* A caller that explicitly supplied an amount must not silently fall through
     to full-balance redemption. Without this guard a negative `amount` (now
     clamped to 0 by readAmountMinor) would drain the entire stored value. */
  const amountSupplied =
    (payload.amount !== undefined && payload.amount !== null) ||
    (payload.amount_minor !== undefined && payload.amount_minor !== null);
  if (amountSupplied && requested <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The redemption amount must be greater than zero");
  }
  const balanceMinor = money.toMinor(card.balance || 0);
  const amount = requested > 0 ? Math.min(requested, balanceMinor) : balanceMinor;

  if (amount <= 0) {
    throw AppError.badRequest("INVALID_AMOUNT", "The redemption amount must be greater than zero");
  }

  let balanceAfter = balanceMinor - amount;

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT balance FROM gift_cards WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [card.id, tenantId]
    );
    if (!rows.length) throw AppError.notFound("GIFT_CARD_NOT_FOUND", "Gift card not found");

    const currentMinor = money.toMinor(rows[0].balance || 0);
    if (currentMinor < amount) {
      throw AppError.conflict("GIFT_CARD_BALANCE", "The gift card does not hold that much value");
    }

    /* Use the locked balance so a concurrent debit cannot be overwritten. */
    balanceAfter = currentMinor - amount;

    await conn.query(
      "UPDATE gift_cards SET balance = ? WHERE id = ? AND tenant_id = ?",
      [money.toMajor(balanceAfter, card.currency || "INR"), card.id, tenantId]
    );
    await conn.query(
      `INSERT INTO gift_card_transactions
         (gift_card_id, tenant_id, type, amount, balance_after, order_id, invoice_id, created_by)
       VALUES (?, ?, 'redeemed', ?, ?, ?, ?, ?)`,
      [
        card.id,
        tenantId,
        money.toMajor(amount, card.currency || "INR"),
        money.toMajor(balanceAfter, card.currency || "INR"),
        payload.order_id ?? null,
        payload.invoice_id ?? null,
        payload.actor ?? null,
      ]
    );
  });

  events.emit("gift_card.redeemed", {
    tenant_id: tenantId,
    gift_card_id: Number(card.id),
    amount_minor: amount,
    balance_minor: balanceAfter,
  });
  await audit.record(
    {
      action: audit.ACTIONS.PAYMENT,
      entity: "gift_card",
      entity_id: Number(card.id),
      summary: `Gift card ${card.card_number} redeemed`,
      meta: { amount_minor: amount },
    },
    { tenant_id: tenantId, username: payload.actor }
  );

  return {
    gift_card_id: Number(card.id),
    card_number: card.card_number,
    amount_minor: amount,
    amount: money.format(amount, card.currency || "INR"),
    balance_minor: balanceAfter,
    balance: money.format(balanceAfter, card.currency || "INR"),
  };
}

/**
 * Write off the remaining balance of an expired card (breakage).
 * @param {number} tenantId
 * @param {number} cardId
 * @param {{reason?:string, actor?:string}} [payload]
 */
async function writeOffBreakage(tenantId, cardId, payload = {}) {
  const card = await getGiftCard(tenantId, cardId);
  const balanceMinor = money.toMinor(card.balance || 0);

  if (balanceMinor <= 0) {
    throw AppError.badRequest("NOTHING_TO_BREAK", "This gift card has no balance left");
  }

  await withTransaction(async (conn) => {
    const [rows] = await conn.query(
      "SELECT balance FROM gift_cards WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [cardId, tenantId]
    );
    if (!rows.length) throw AppError.notFound("GIFT_CARD_NOT_FOUND", "Gift card not found");

    await conn.query(
      `UPDATE gift_cards
          SET balance = 0, status = 'expired', broken_at = NOW(), broken_reason = ?
        WHERE id = ? AND tenant_id = ?`,
      [payload.reason || "Breakage write-off", cardId, tenantId]
    );
    await conn.query(
      `INSERT INTO gift_card_transactions
         (gift_card_id, tenant_id, type, amount, balance_after, order_id, invoice_id, created_by)
       VALUES (?, ?, 'breakage', ?, 0, NULL, NULL, ?)`,
      [
        cardId,
        tenantId,
        money.toMajor(balanceMinor, card.currency || "INR"),
        payload.actor ?? null,
      ]
    );
  });

  events.emit("gift_card.broken", {
    tenant_id: tenantId,
    gift_card_id: Number(cardId),
    amount_minor: balanceMinor,
  });
  await audit.record(
    {
      action: audit.ACTIONS.UPDATE,
      entity: "gift_card",
      entity_id: Number(cardId),
      summary: `Gift card ${card.card_number} written off`,
      meta: { amount_minor: balanceMinor, reason: payload.reason },
    },
    { tenant_id: tenantId, username: payload.actor }
  );

  return getGiftCard(tenantId, cardId);
}

/**
 * Expire the cards whose expiry date has passed.
 * @param {number} tenantId
 */
async function expireGiftCards(tenantId) {
  const cards = await query(
    `SELECT id, balance, currency FROM gift_cards
      WHERE tenant_id = ? AND expires_at IS NOT NULL AND expires_at < NOW()
        AND status <> 'expired' AND status <> 'blocked'`,
    [tenantId]
  );

  for (const card of cards) {
    await writeOffBreakage(tenantId, Number(card.id), {
      reason: "Expired gift card",
    }).catch(() => {});
  }

  return { expired: cards.length };
}

/**
 * The ledger of a gift card.
 * @param {number} tenantId
 * @param {number} cardId
 * @param {{limit?:number}} [filters]
 */
async function listTransactions(tenantId, cardId, filters = {}) {
  await getGiftCard(tenantId, cardId);
  const limit = Math.min(500, Math.max(1, Number(filters.limit || 100)));
  return query(
    `SELECT id, gift_card_id, type, amount, balance_after, order_id, invoice_id,
            created_by, created_at
       FROM gift_card_transactions
      WHERE tenant_id = ? AND gift_card_id = ?
      ORDER BY id DESC
      LIMIT ${limit}`,
    [tenantId, cardId]
  );
}

module.exports = {
  GIFT_CARD_STATUSES,
  GIFT_CARD_TRANSACTION_TYPES,
  GIFT_CARD_MAX_PIN_ATTEMPTS,
  GIFT_CARD_PIN_LOCK_MS,
  generateCardNumber,
  readAmountMinor,
  isCardExpired,
  isCardUsable,
  decorateCard,
  getGiftCard,
  findGiftCard,
  listGiftCards,
  issueGiftCard,
  activateGiftCard,
  setGiftCardPin,
  verifyGiftCardPin,
  reloadGiftCard,
  redeemGiftCard,
  writeOffBreakage,
  expireGiftCards,
  listTransactions,
  giftCardPinAttemptKey,
  isGiftCardPinLocked,
  isGiftCardPinLockedKey,
  recordGiftCardPinFailure,
  recordGiftCardPinFailureKey,
  clearGiftCardPinFailures,
  clearGiftCardPinFailuresKey,
  getGiftCardPinAttemptState,
};
