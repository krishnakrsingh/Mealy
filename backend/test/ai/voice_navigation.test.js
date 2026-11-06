/**
 * Talk-to-POS voice navigation.
 *
 * The matcher is a pure function that lives in the frontend (it uses the Web
 * Speech API, no language model). It is imported here so the intent mapping
 * is covered by the same test run as the rest of the AI work.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const FRONTEND_ROOT = path.resolve(__dirname, "..", "..", "..", "frontend");
const MODULE = path.join(FRONTEND_ROOT, "src", "views", "features", "ai", "voiceNavigation.js");

/** The matcher module (ESM). */
let voice = null;

test.before(async () => {
  voice = await import(pathToFileURL(MODULE).href);
});

test("the matcher module exposes the intents", () => {
  assert.ok(voice);
  assert.ok(Array.isArray(voice.VOICE_INTENTS));
  assert.ok(voice.VOICE_INTENTS.length >= 6);
  for (const entry of voice.VOICE_INTENTS) {
    assert.equal(typeof entry.intent, "string");
    assert.equal(typeof entry.route, "string");
    assert.ok(entry.route.startsWith("/dashboard/"));
    assert.ok(Array.isArray(entry.phrases));
    assert.ok(entry.phrases.length > 0);
  }
});

test("'open kitchen' navigates to the kitchen", () => {
  const match = voice.matchVoiceIntent("open kitchen");
  assert.ok(match);
  assert.equal(match.intent, "kitchen");
  assert.equal(match.route, "/dashboard/kitchen");
  assert.ok(match.confidence >= voice.VOICE_CONFIDENCE_THRESHOLD);
});

test("'go to tables' navigates to the tables", () => {
  const match = voice.matchVoiceIntent("go to tables");
  assert.ok(match);
  assert.equal(match.intent, "tables");
});

test("'my shift' navigates to the shifts", () => {
  const match = voice.matchVoiceIntent("my shift");
  assert.ok(match);
  assert.equal(match.intent, "shift");
});

test("'orders' navigates to the orders", () => {
  const match = voice.matchVoiceIntent("show me the orders");
  assert.ok(match);
  assert.equal(match.intent, "orders");
});

test("'reports' navigates to the reports", () => {
  const match = voice.matchVoiceIntent("open the reports");
  assert.ok(match);
  assert.equal(match.intent, "reports");
});

test("'POS' navigates to the POS", () => {
  const match = voice.matchVoiceIntent("open the pos");
  assert.ok(match);
  assert.equal(match.intent, "pos");
});

test("an unknown phrase does nothing", () => {
  assert.equal(voice.matchVoiceIntent("what is the weather in mumbai"), null);
  assert.equal(voice.matchVoiceIntent(""), null);
  assert.equal(voice.matchVoiceIntent("   "), null);
  assert.equal(voice.matchVoiceIntent(null), null);
});

test("the matcher is deterministic", () => {
  const first = voice.matchVoiceIntent("open the kitchen please");
  const second = voice.matchVoiceIntent("open the kitchen please");
  assert.deepEqual(first, second);
});

test("the phrase is normalised before the match", () => {
  assert.equal(voice.normalisePhrase("Open, THE Kitchen!"), "open the kitchen");
  assert.equal(voice.scorePhrase("open the kitchen", "kitchen"), 0.9);
  assert.equal(voice.scorePhrase("kitchen", "kitchen"), 1);
  assert.equal(voice.scorePhrase("nothing", "kitchen"), 0);
});
