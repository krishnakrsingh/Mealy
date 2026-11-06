/**
 * The cursor arithmetic of the sync protocol.
 *
 * A cursor is the only thing that keeps a terminal and the server in step,
 * so it has to be monotonic, comparable and survive a round trip through a
 * JSON body.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  encodeToken,
  decodeToken,
  isCursorAhead,
  mergeCursor,
  normalizeCursor,
} = require("../../src/services/sync_cursor.service");

test("a resume token survives a round trip", () => {
  const token = encodeToken({ table: 2, after_id: 17, since: 99 });
  const decoded = decodeToken(token);

  assert.equal(decoded.table, 2);
  assert.equal(decoded.after_id, 17);
  assert.equal(decoded.since, 99);
});

test("a broken resume token is null, never an exception", () => {
  assert.equal(decodeToken("not-a-token"), null);
  assert.equal(decodeToken(""), null);
  assert.equal(decodeToken(null), null);
  assert.equal(decodeToken(undefined), null);
});

test("a cursor only moves forward", () => {
  assert.equal(isCursorAhead(10, 11), true);
  assert.equal(isCursorAhead(10, 10), false);
  assert.equal(isCursorAhead(10, 9), false);
  assert.equal(isCursorAhead(10, undefined), false);
});

test("merging two cursors keeps the newer one", () => {
  assert.equal(mergeCursor(10, 40), 40);
  assert.equal(mergeCursor(40, 10), 40);
  assert.equal(mergeCursor(undefined, 7), 7);
});

test("a hostile cursor is normalised", () => {
  assert.equal(normalizeCursor(12), 12);
  assert.equal(normalizeCursor("12"), 12);
  assert.equal(normalizeCursor(-1), 0);
  assert.equal(normalizeCursor("abc"), 0);
  assert.equal(normalizeCursor("abc", 5), 5);
  assert.equal(normalizeCursor(12.9), 12);
});
