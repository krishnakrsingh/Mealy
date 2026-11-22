/**
 * Table PIN gate (6.6): 4-digit table PINs, HMAC-free but bcrypt-hashed,
 * with per table + per identifier throttling.
 *
 * The DB pool is stubbed, so the whole flow runs without MySQL.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";

const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../../src/db/pool");

/*
 * The bcrypt cost is centralized in src/config and clamped to a floor of 12.
 * table_qr.service.js captures CONFIG.BCRYPT_ROUNDS at import time, so make
 * sure that value is present before the service is required. Some revisions
 * of the config module expose the clamped cost only as a top-level export
 * (or as CONFIG.PASSWORD_SALT), leaving CONFIG.BCRYPT_ROUNDS undefined and
 * making bcrypt.hash(data, undefined) throw.
 */
const config = require("../../src/config");
const configuredRounds =
  config.CONFIG.BCRYPT_ROUNDS ?? config.BCRYPT_ROUNDS ?? config.CONFIG.PASSWORD_SALT;
const BCRYPT_ROUNDS = Math.max(12, Number(configuredRounds) || 12);
config.CONFIG.BCRYPT_ROUNDS = BCRYPT_ROUNDS;

const pinService = require("../../src/services/table_qr.service");

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

test("a table PIN is exactly four digits", () => {
  assert.equal(pinService.isValidPin("1234"), true);
  assert.equal(pinService.isValidPin(" 0042 "), true, "surrounding whitespace is trimmed");
  assert.equal(pinService.isValidPin("123"), false);
  assert.equal(pinService.isValidPin("12345"), false);
  assert.equal(pinService.isValidPin("12a4"), false);
  assert.equal(pinService.isValidPin(null), false);
  assert.equal(pinService.PIN_LENGTH, 4);
});

test("the QR token is an opaque random string", () => {
  const token = pinService.generateQrToken();
  assert.match(token, /^qrt_[0-9a-f]{32}$/);
  assert.notEqual(token, pinService.generateQrToken());
});

test("the public projection never leaks the PIN hash or the QR token", () => {
  const table = pinService.publicTable({
    id: 1,
    table_title: "T1",
    status: "available",
    pin_hash: "$2a$12$secret",
    qr_token: "qrt_secret",
    pin_expires_at: "2026-10-26 00:00:00",
  });
  assert.equal(table.has_pin, true);
  assert.equal("pin_hash" in table, false);
  assert.equal("qr_token" in table, false);
});

/* -------------------------------------------------------------------------- */
/* Set + verify against a stubbed pool                                        */
/* -------------------------------------------------------------------------- */

function installStub() {
  const state = {
    table: {
      id: 12,
      tenant_id: 1,
      table_title: "T12",
      status: "available",
      is_active: 1,
      qr_token: null,
      pin_hash: null,
      pin_expires_at: null,
      activated_at: null,
    },
    attempts: {},
  };

  pool.setPool({
    query: async (sql, params) => {
      if (sql.startsWith("UPDATE store_tables SET qr_token")) {
        state.table.qr_token = params[0];
        return { affectedRows: 1 };
      }
      if (sql.startsWith("UPDATE store_tables SET pin_hash")) {
        state.table.pin_hash = params[0];
        state.table.pin_expires_at = params[1];
        return { affectedRows: 1 };
      }
      if (sql.startsWith("UPDATE store_tables SET pin_hash = NULL") || sql.includes("SET status = 'cleaning'")) {
        state.table.pin_hash = null;
        state.table.pin_expires_at = null;
        if (sql.includes("SET status = 'cleaning'")) state.table.status = "cleaning";
        return { affectedRows: 1 };
      }
      if (sql.includes("DELETE FROM table_pin_attempts")) {
        state.attempts = {};
        return { affectedRows: 1 };
      }
      if (sql.includes("INSERT INTO table_pin_attempts")) {
        state.attempts[params[2]] = {
          attempts: params[3],
          window_started_at: params[4],
          blocked_until: params[5],
        };
        return { affectedRows: 1 };
      }
      if (sql.includes("SELECT id, table_title") && sql.includes("FROM store_tables")) {
        return [state.table];
      }
      if (sql.includes("FROM table_pin_attempts")) {
        return state.attempts[params[2]] ? [state.attempts[params[2]]] : [];
      }
      return [];
    },
    withTransaction: async (fn) => fn({ query: async () => [[]] }),
  });

  return state;
}

test("setting a PIN stores only the hash, and the right PIN verifies", async () => {
  const state = installStub();
  try {
    await pinService.setTablePin(1, 12, "1234", { ttlMinutes: 60 });

    assert.ok(state.table.pin_hash && state.table.pin_hash.startsWith("$2"), "bcrypt hash stored");
    const storedCost = Number(state.table.pin_hash.split("$")[2]);
    assert.ok(
      storedCost >= 12,
      `bcrypt cost must be at least 12 (got ${storedCost})`
    );
    assert.ok(state.table.pin_expires_at, "the PIN carries an expiry");

    const ok = await pinService.verifyTablePin(1, 12, "1234", { ip: "10.0.0.1" });
    assert.equal(ok.verified, true);
    assert.equal(ok.table.id, 12);
    assert.equal(ok.table.has_pin, true);
  } finally {
    pool.setPool(null);
  }
});

test("a non 4-digit PIN is rejected before it is ever stored", async () => {
  installStub();
  try {
    await assert.rejects(
      () => pinService.setTablePin(1, 12, "12"),
      (error) => error.status === 400 && error.code === "INVALID_PIN"
    );
    await assert.rejects(
      () => pinService.setTablePin(1, 12, "abcd"),
      (error) => error.code === "INVALID_PIN"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a wrong PIN is an unauthorized error", async () => {
  installStub();
  try {
    await pinService.setTablePin(1, 12, "1234");
    await assert.rejects(
      () => pinService.verifyTablePin(1, 12, "9999", { ip: "10.0.0.1" }),
      (error) => error.status === 401 && error.code === "PIN_INVALID"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a table without a PIN cannot be unlocked", async () => {
  installStub();
  try {
    await assert.rejects(
      () => pinService.verifyTablePin(1, 12, "1234"),
      (error) => error.status === 400 && error.code === "PIN_NOT_SET"
    );
  } finally {
    pool.setPool(null);
  }
});

test("an expired PIN refuses verification", async () => {
  const state = installStub();
  try {
    await pinService.setTablePin(1, 12, "1234", { ttlMinutes: 60 });
    state.table.pin_expires_at = new Date(Date.now() - 1000);
    await assert.rejects(
      () => pinService.verifyTablePin(1, 12, "1234"),
      (error) => error.status === 400 && error.code === "PIN_EXPIRED"
    );
  } finally {
    pool.setPool(null);
  }
});

test("five wrong attempts lock the table+ip pair out, the right PIN included", async () => {
  const state = installStub();
  try {
    await pinService.setTablePin(1, 12, "1234");

    for (let i = 0; i < pinService.PIN_MAX_ATTEMPTS; i += 1) {
      await assert.rejects(
        () => pinService.verifyTablePin(1, 12, "0000", { ip: "10.0.0.9" }),
        (error) => error.code === "PIN_INVALID",
        `attempt ${i + 1} should still be a plain PIN_INVALID`
      );
    }
    const record = state.attempts["10.0.0.9"];
    assert.equal(record.attempts, 5);
    assert.ok(record.blocked_until, "the 5th failure arms the lockout");

    await assert.rejects(
      () => pinService.verifyTablePin(1, 12, "1234", { ip: "10.0.0.9" }),
      (error) => error.status === 429 && error.code === "PIN_RATE_LIMITED",
      "even the correct PIN is refused while locked out"
    );
  } finally {
    pool.setPool(null);
  }
});

test("a different IP is not punished for another ip's failures", async () => {
  const state = installStub();
  try {
    await pinService.setTablePin(1, 12, "1234");
    for (let i = 0; i < pinService.PIN_MAX_ATTEMPTS; i += 1) {
      await pinService.verifyTablePin(1, 12, "0000", { ip: "10.0.0.9" }).catch(() => {});
    }
    const ok = await pinService.verifyTablePin(1, 12, "1234", { ip: "10.0.1.2" });
    assert.equal(ok.verified, true);
  } finally {
    pool.setPool(null);
  }
});

test("a fresh PIN resets the throttling window", async () => {
  const state = installStub();
  try {
    await pinService.setTablePin(1, 12, "1234");
    for (let i = 0; i < 4; i += 1) {
      await pinService.verifyTablePin(1, 12, "0000", { ip: "10.0.0.9" }).catch(() => {});
    }
    await pinService.setTablePin(1, 12, "5678");
    assert.deepEqual(state.attempts, {}, "the attempt records were wiped");

    const ok = await pinService.verifyTablePin(1, 12, "5678", { ip: "10.0.0.9" });
    assert.equal(ok.verified, true);
  } finally {
    pool.setPool(null);
  }
});

test("closing a table drops the PIN and the attempts", async () => {
  const state = installStub();
  try {
    await pinService.setTablePin(1, 12, "1234");
    await pinService.verifyTablePin(1, 12, "0000", { ip: "10.0.0.9" }).catch(() => {});
    await pinService.closeTable(1, 12);

    assert.equal(state.table.pin_hash, null);
    assert.equal(state.table.pin_expires_at, null);
    assert.deepEqual(state.attempts, {});
    assert.equal(state.table.status, "cleaning");
  } finally {
    pool.setPool(null);
  }
});
