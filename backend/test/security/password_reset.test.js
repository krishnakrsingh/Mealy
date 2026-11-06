/**
 * Password reset — the token is consumed exactly once.
 *
 * The reset controller used to call `deleteForgotPasswordTokenDB(encryptedPassword)`:
 * it deleted the row whose `reset_token` equalled the bcrypt hash of the new
 * password, which can never match. The used reset link therefore stayed valid
 * for the rest of its 20-minute window and could be replayed to change the
 * password again.
 */

"use strict";

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "mysql://root:root@127.0.0.1:3306/restropro_test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { setConnectionFactory } = require("../../src/config/mysql.db");
const auth = require("../../src/controllers/auth.controller");

function installStub() {
  const calls = [];
  setConnectionFactory(async () => ({
    async query(sql, params) {
      calls.push({ sql: String(sql), params });
      if (/SELECT rt\.username/.test(sql)) {
        return [[{ username: "alice", tenant_id: 7 }], []];
      }
      return [[], []];
    },
    release() {},
  }));
  return { calls, restore: () => setConnectionFactory(null) };
}

function fakeResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("a successful reset deletes the token, not the password hash", async (t) => {
  const stub = installStub();
  t.after(stub.restore);

  const token = "the-single-use-reset-token";
  const req = {
    params: { token },
    body: { password: "new-password-123" },
    __: (key) => key,
  };
  const res = fakeResponse();

  await auth.resetPassword(req, res);

  assert.equal(res.statusCode, 200);

  const deletion = stub.calls.find((c) => /DELETE FROM reset_password_tokens/.test(c.sql));
  assert.ok(deletion, "the reset token row must be deleted");

  const expected = crypto.createHash("sha256").update(token).digest("hex");
  assert.equal(deletion.params[0], expected, "the delete must use the reset token hash");

  // Guard against the original bug: a bcrypt hash is 60 chars and starts with $2.
  assert.equal(String(deletion.params[0]).startsWith("$2"), false);
});

test("an expired or unknown token changes no password", async (t) => {
  const calls = [];
  setConnectionFactory(async () => ({
    async query(sql, params) {
      calls.push({ sql: String(sql), params });
      return [[], []];
    },
    release() {},
  }));
  t.after(() => setConnectionFactory(null));

  const req = {
    params: { token: "expired" },
    body: { password: "new-password-123" },
    __: (key) => key,
  };
  const res = fakeResponse();

  await auth.resetPassword(req, res);

  assert.equal(res.statusCode, 400);
  assert.equal(
    calls.some((c) => /UPDATE users[\s\S]*password\s*=/.test(c.sql)),
    false,
    "a rejected token must not update a password"
  );
});
