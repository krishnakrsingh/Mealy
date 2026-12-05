"use strict";

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env") });

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  resolveAuthorizationMode,
} = require("../../src/middlewares/auth.middleware");

/*
 * Route call sites pass multi-code arrays as ALTERNATIVES (e.g.
 * [pos.access, orders.view, order_status.view]). The rbac-merge commit
 * changed the default for multi-code lists to ALL without migrating any
 * route, which locked cashiers, waiters, chefs and read-only managers out of
 * their own screens. Lock the contract here: ANY by default, ALL by explicit
 * opt-in only.
 */
test("authorize mode: multi-code lists default to ANY (alternatives)", () => {
  assert.equal(resolveAuthorizationMode(["pos.access", "orders.view"]), "ANY");
  assert.equal(resolveAuthorizationMode(["a", "b", "c"], {}), "ANY");
  assert.equal(resolveAuthorizationMode("pos.access"), "ANY");
});

test("authorize mode: ALL is only applied when explicitly requested", () => {
  assert.equal(
    resolveAuthorizationMode(["settings.roles", "staff.permissions.manage"], { mode: "ALL" }),
    "ALL"
  );
  assert.equal(resolveAuthorizationMode(["a", "b"], { mode: "ANY" }), "ANY");
});
