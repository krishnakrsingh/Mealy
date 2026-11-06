/**
 * Gift cards (11.4): issue, activate, reload, redeem (with PIN), breakage.
 *
 * The DB pool is stubbed with an in-memory card store and ledger, so the
 * whole lifecycle runs without MySQL.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");
const gift = require("../../src/services/gift_card.service");
const { toMinor } = require("../../src/utils/money");

/* -------------------------------------------------------------------------- */
/* In-memory store                                                            */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = { cards: [], ledger: [], nextId: 1 };

  const find = (id) => state.cards.find((c) => c.id === Number(id));

  const run = async (sql, params = []) => {
    if (sql.startsWith("INSERT INTO gift_cards")) {
      const card = {
        id: state.nextId++,
        tenant_id: params[0],
        card_number: params[1],
        pin_hash: params[2],
        initial_balance: params[5],
        balance: params[6],
        currency: params[7],
        status: "inactive",
        expires_at: params[8],
        broken_at: null,
      };
      state.cards.push(card);
      return { insertId: card.id };
    }
    if (sql.startsWith("INSERT INTO gift_card_transactions")) {
      /* the movement type is inlined in the statement, not bound */
      const type = (sql.match(/'(issued|reloaded|redeemed|breakage)'/) || [])[1];
      /* the breakage entry inlines the zero balance_after */
      state.ledger.push({ card_id: params[0], type, amount: params[2], balance_after: type === "breakage" ? 0 : params[3] });
      return { insertId: state.nextId++ };
    }
    if (sql.startsWith("UPDATE gift_cards SET status = 'active'")) {
      const card = find(params[1]);
      if (card) {
        card.status = "active";
        card.pin_hash = params[0];
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE gift_cards SET pin_hash")) {
      const card = find(params[1]);
      if (card) card.pin_hash = params[0];
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE gift_cards") && sql.includes("SET balance = 0")) {
      const card = find(params[1]);
      if (card) {
        card.balance = 0;
        card.status = "expired";
        card.broken_at = new Date();
      }
      return { affectedRows: 1 };
    }
    if (sql.startsWith("UPDATE gift_cards") && sql.includes("SET balance")) {
      const card = find(params[1]);
      if (card) card.balance = params[0];
      return { affectedRows: 1 };
    }
    if (sql.includes("FROM gift_card_transactions")) return state.ledger;
    if (sql.includes("card_number = ?")) {
      const card = state.cards.find(
        (c) => c.tenant_id === params[0] && c.card_number === params[1]
      );
      return card ? [card] : [];
    }
    if (sql.includes("FROM gift_cards")) {
      const card = find(params[0]);
      return card && card.tenant_id === params[1] ? [card] : [];
    }
    return [];
  };

  pool.setPool({
    query: async (sql, params) => run(sql, params),
    withTransaction: async (fn) =>
      fn({ query: async (sql, params) => [await run(sql, params)] }),
  });

  return state;
}

/* -------------------------------------------------------------------------- */
/* Issue + activate                                                           */
/* -------------------------------------------------------------------------- */

test("a card number is unique, printable and follows the GC format", () => {
  const first = gift.generateCardNumber();
  const second = gift.generateCardNumber();
  assert.notEqual(first, second);
  assert.match(first, /^GC-[0-9A-F]{6}-[0-9A-F]{6}$/);
});

test("a card is issued inactive with its initial balance and a ledger entry", async () => {
  const state = installStub();
  try {
    const card = await gift.issueGiftCard(1, {
      customer_name: "Asha",
      amount: 5000,
      issued_by: "owner",
    });

    assert.equal(card.status, "inactive");
    assert.equal(toMinor(card.balance), 500000);
    assert.equal(card.initial_balance_minor, 500000);
    assert.equal(card.has_pin, false);

    assert.equal(state.ledger.length, 1);
    assert.equal(state.ledger[0].type, "issued");
    assert.equal(state.ledger[0].balance_after, 5000);
  } finally {
    pool.setPool(null);
  }
});

test("a card cannot be issued for zero or a negative value", async () => {
  installStub();
  try {
    await assert.rejects(
      () => gift.issueGiftCard(1, { amount: 0 }),
      (error) => error.status === 400 && error.code === "INVALID_AMOUNT"
    );
    await assert.rejects(
      () => gift.issueGiftCard(1, { amount_minor: -5 }),
      (error) => error.code === "INVALID_AMOUNT"
    );
  } finally {
    pool.setPool(null);
  }
});

test("activating arms the card (and can set its PIN)", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    const active = await gift.activateGiftCard(1, issued.id, { pin: "4821" });

    assert.equal(active.status, "active");
    assert.equal(active.has_pin, true);

    await assert.rejects(
      () => gift.activateGiftCard(1, issued.id, {}),
      (error) => error.status === 409 && error.code === "GIFT_CARD_ALREADY_ACTIVE"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* PIN                                                                        */
/* -------------------------------------------------------------------------- */

test("the PIN must be 4 to 8 digits", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    await gift.activateGiftCard(1, issued.id, {});
    await assert.rejects(
      () => gift.setGiftCardPin(1, issued.id, "12"),
      (error) => error.status === 400 && error.code === "INVALID_PIN"
    );
    await gift.setGiftCardPin(1, issued.id, "123456");
  } finally {
    pool.setPool(null);
  }
});

test("verifying the PIN accepts the right one and refuses the wrong one", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    await gift.activateGiftCard(1, issued.id, { pin: "4821" });

    const ok = await gift.verifyGiftCardPin(1, issued.id, "4821");
    assert.equal(ok.verified, true);

    await assert.rejects(
      () => gift.verifyGiftCardPin(1, issued.id, "0000"),
      (error) => error.status === 401 && error.code === "PIN_INVALID"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a card without a PIN has nothing to verify", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    await assert.rejects(
      () => gift.verifyGiftCardPin(1, issued.id, "1234"),
      (error) => error.status === 400 && error.code === "PIN_NOT_SET"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Reload                                                                     */
/* -------------------------------------------------------------------------- */

test("reloading adds value and writes a ledger entry", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    await gift.activateGiftCard(1, issued.id, {});
    const reloaded = await gift.reloadGiftCard(1, issued.id, { amount_minor: 25000 });

    assert.equal(toMinor(reloaded.balance), 125000);
    const last = state.ledger[state.ledger.length - 1];
    assert.equal(last.type, "reloaded");
    assert.equal(last.balance_after, 1250);
  } finally {
    pool.setPool(null);
  }
});

test("an expired or blocked card cannot be reloaded", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    state.cards.find((c) => c.id === issued.id).status = "blocked";
    await assert.rejects(
      () => gift.reloadGiftCard(1, issued.id, { amount_minor: 100 }),
      (error) => error.status === 409 && error.code === "GIFT_CARD_CLOSED"
    );
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Redeem                                                                     */
/* -------------------------------------------------------------------------- */

test("redeeming decrements the balance and returns both amounts", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 1000 });
    await gift.activateGiftCard(1, issued.id, {});

    const result = await gift.redeemGiftCard(1, {
      gift_card_id: issued.id,
      amount_minor: 40000,
      order_id: 9,
    });

    assert.equal(result.amount_minor, 40000);
    assert.equal(result.balance_minor, 60000);
    const last = state.ledger[state.ledger.length - 1];
    assert.equal(last.type, "redeemed");
    assert.equal(last.balance_after, 600);
  } finally {
    pool.setPool(null);
  }
});

test("a redemption larger than the balance is clamped to the balance", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 300 });
    await gift.activateGiftCard(1, issued.id, {});
    const result = await gift.redeemGiftCard(1, { gift_card_id: issued.id, amount_minor: 999999 });
    assert.equal(result.amount_minor, 30000);
    assert.equal(result.balance_minor, 0);
  } finally {
    pool.setPool(null);
  }
});

test("a redemption without an amount sweeps the whole balance", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 250 });
    await gift.activateGiftCard(1, issued.id, {});
    const result = await gift.redeemGiftCard(1, { gift_card_id: issued.id });
    assert.equal(result.amount_minor, 25000);
    assert.equal(result.balance_minor, 0);
  } finally {
    pool.setPool(null);
  }
});

test("a card can be redeemed by its number", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 500 });
    await gift.activateGiftCard(1, issued.id, {});
    const result = await gift.redeemGiftCard(1, { card_number: issued.card_number, amount_minor: 10000 });
    assert.equal(result.gift_card_id, issued.id);
    assert.equal(result.balance_minor, 40000);
  } finally {
    pool.setPool(null);
  }
});

test("an inactive or empty card cannot be redeemed", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 500 });
    await assert.rejects(
      () => gift.redeemGiftCard(1, { gift_card_id: issued.id }),
      (error) => error.status === 409 && error.code === "GIFT_CARD_NOT_USABLE"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a card with a PIN requires it at redemption", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 500 });
    await gift.activateGiftCard(1, issued.id, { pin: "1357" });

    await assert.rejects(
      () => gift.redeemGiftCard(1, { gift_card_id: issued.id, amount_minor: 10000 }),
      (error) => error.status === 400 && error.code === "PIN_REQUIRED"
    );
    await assert.rejects(
      () => gift.redeemGiftCard(1, { gift_card_id: issued.id, amount_minor: 10000, pin: "9999" }),
      (error) => error.status === 401 && error.code === "PIN_INVALID"
    );
    const ok = await gift.redeemGiftCard(1, { gift_card_id: issued.id, amount_minor: 10000, pin: "1357" });
    assert.equal(ok.amount_minor, 10000);
  } finally {
    pool.setPool(null);
  }
});

/* -------------------------------------------------------------------------- */
/* Breakage                                                                   */
/* -------------------------------------------------------------------------- */

test("writing off breakage zeroes the card, expires it and records the ledger", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 750 });
    await gift.activateGiftCard(1, issued.id, {});
    const broken = await gift.writeOffBreakage(1, issued.id, { reason: "Expired unused" });

    assert.equal(broken.status, "expired");
    assert.equal(toMinor(broken.balance), 0);
    const last = state.ledger[state.ledger.length - 1];
    assert.equal(last.type, "breakage");
    assert.equal(last.balance_after, 0);
  } finally {
    pool.setPool(null);
  }
});

test("a card with no balance has nothing to break", async () => {
  const state = installStub();
  try {
    const issued = await gift.issueGiftCard(1, { amount: 750 });
    await gift.activateGiftCard(1, issued.id, {});
    await gift.redeemGiftCard(1, { gift_card_id: issued.id });
    await assert.rejects(
      () => gift.writeOffBreakage(1, issued.id, {}),
      (error) => error.status === 400 && error.code === "NOTHING_TO_BREAK"
    );
  } finally {
    pool.setPool(null);
  }
});

test("an expired card is detected by date, not by status alone", () => {
  assert.equal(gift.isCardExpired({ expires_at: "2020-01-01" }), true);
  assert.equal(gift.isCardExpired({ expires_at: "2099-01-01" }), false);
  assert.equal(gift.isCardExpired({ expires_at: null }), false);
});
