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
      // AUTH-16: the reset token is now consumed by a single conditional
      // DELETE that reports how many live rows it removed. The controller
      // fails closed unless exactly one row was deleted, so a successful
      // reset needs an affectedRows=1 result here. pool.query unwraps the
      // first element of the conn.query tuple, hence [result, fields].
      if (/DELETE FROM reset_password_tokens/.test(sql)) {
        return [{ affectedRows: 1 }, []];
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

  // AUTH-16: the token is consumed by ONE conditional DELETE that also
  // checks the token is still live (expires_at > now). That atomic guard is
  // what makes the link single-use; a plain DELETE is no longer enough.
  const deletion = stub.calls.find((c) => /DELETE FROM reset_password_tokens/.test(c.sql));
  assert.ok(deletion, "the reset token row must be consumed");
  assert.match(
    deletion.sql,
    /expires_at\s*>\s*\?/,
    "the consume must be guarded by the token expiry check"
  );

  const expected = crypto.createHash("sha256").update(token).digest("hex");
  assert.equal(deletion.params[0], expected, "the consume must use the reset token hash");
  assert.ok(
    deletion.params[1] instanceof Date,
    "the consume must bound the token expiry with a date"
  );

  // Guard against the original bug: a bcrypt hash is 60 chars and starts with $2.
  assert.equal(String(deletion.params[0]).startsWith("$2"), false);

  // A consumed token must actually result in the password hash being written
  // for the identified user/tenant — consuming alone is not a successful reset.
  const passwordUpdate = stub.calls.find((c) =>
    /UPDATE users[\s\S]*password\s*=/.test(c.sql)
  );
  assert.ok(passwordUpdate, "the password hash must be updated");
  assert.ok(
    /^\$2[aby]\$/.test(String(passwordUpdate.params[0])),
    "the password column must be set to a bcrypt hash"
  );
  assert.equal(passwordUpdate.params[1], "alice");
  assert.equal(passwordUpdate.params[2], 7);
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
