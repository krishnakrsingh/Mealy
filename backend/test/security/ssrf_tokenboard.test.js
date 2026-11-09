/**
 * BLOCKER batch: SSRF guard wiring + token-board access rule.
 * - marketplace httpRequest must fail closed on private/internal URLs.
 * - token board must require a display token (no outletId-only bypass).
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const SRC = path.join(__dirname, "..", "..", "src");

test("marketplace httpRequest fails closed on a private address", async () => {
  const marketplace = require(path.join(SRC, "services", "marketplace.service.js"));
  await assert.rejects(
    () => marketplace.httpRequest({ url: "http://169.254.169.254/latest/meta-data/", options: {} }),
    (err) => err && err.code === "BLOCKED_OUTBOUND_URL"
  );
  await assert.rejects(
    () => marketplace.httpRequest({ url: "http://127.0.0.1:8080/admin", options: {} }),
    (err) => err && err.code === "BLOCKED_OUTBOUND_URL"
  );
});

test("token board requires a display token (no outletId-only path)", async () => {
  const tokenBoard = require(path.join(SRC, "services", "token_board.service.js"));
  await assert.rejects(
    () => tokenBoard.requireOutletForBoard({ outletId: 42 }),
    (err) => err && err.code === "BOARD_ACCESS_REQUIRED"
  );
  await assert.rejects(
    () => tokenBoard.requireOutletForBoard({}),
    (err) => err && err.code === "BOARD_ACCESS_REQUIRED"
  );
});
