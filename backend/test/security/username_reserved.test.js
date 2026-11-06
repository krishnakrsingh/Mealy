/**
 * Q-05 (operator decision 2026-11-06): a tenant username matching a
 * superadmin email is never allowed. Creation is refused with
 * USERNAME_RESERVED; ordinary usernames still insert.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { setConnectionFactory } = require("../../src/config/mysql.db");
const userService = require("../../src/services/user.service");

function installFactory(queries) {
  const calls = [];
  setConnectionFactory(async () => ({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/FROM superadmins/i.test(sql)) return [queries.superadmins || []];
      if (/INSERT INTO users/i.test(sql)) return [{ affectedRows: 1 }];
      return [[]];
    },
    release() {},
  }));
  return calls;
}

test.afterEach(() => setConnectionFactory(null));

test("tenant username matching a superadmin email is refused", async () => {
  installFactory({ superadmins: [{ email: "boss@restropro.example" }] });
  await assert.rejects(
    () => userService.addUserDB(7, "boss@restropro.example", "hashed", "Boss", "admin", null, null, null, null, null),
    (error) => {
      assert.equal(error.code, "USERNAME_RESERVED");
      assert.equal(error.status, 409);
      return true;
    }
  );
});

test("ordinary tenant usernames still insert", async () => {
  const calls = installFactory({ superadmins: [] });
  await userService.addUserDB(7, "cashier-1", "hashed", "Cashier", "cashier", null, null, null, null, null);
  assert.ok(calls.some((c) => /INSERT INTO users/i.test(c.sql)), "insert ran");
});
