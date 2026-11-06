const test = require("node:test");
const assert = require("node:assert/strict");

const printJobService = require("../../src/services/print_job.service");

const { nextJobState, generateAgentToken, hashAgentToken } = printJobService;

test("print queue: a successful print completes the job", () => {
  const state = nextJobState({ attempts: 0, max_attempts: 3 }, { ok: true });
  assert.equal(state.status, "completed");
  assert.equal(state.attempts, 1);
  assert.equal(state.last_error, null);
  assert.ok(state.printed_at);
});

test("print queue: a failed print is retried and the error is recorded", () => {
  const state = nextJobState(
    { attempts: 0, max_attempts: 3 },
    { ok: false, error: "ECONNREFUSED 192.168.1.50:9100", now: new Date("2026-10-22T10:00:00.000Z") }
  );

  assert.equal(state.status, "queued", "the job goes back into the queue");
  assert.equal(state.attempts, 1, "the attempt is counted");
  assert.equal(state.last_error, "ECONNREFUSED 192.168.1.50:9100");
  assert.equal(state.printed_at, null);
  assert.ok(state.next_retry_at);
});

test("print queue: the job fails permanently after the attempt budget", () => {
  let state = nextJobState({ attempts: 0, max_attempts: 3 }, { ok: false, error: "boom" });
  assert.equal(state.status, "queued");
  assert.equal(state.attempts, 1);

  state = nextJobState({ attempts: 1, max_attempts: 3 }, { ok: false, error: "boom" });
  assert.equal(state.status, "queued");
  assert.equal(state.attempts, 2);

  state = nextJobState({ attempts: 2, max_attempts: 3 }, { ok: false, error: "boom" });
  assert.equal(state.status, "failed");
  assert.equal(state.attempts, 3);
  assert.equal(state.last_error, "boom");
  assert.equal(state.next_retry_at, null);
});

test("print queue: a recovered print completes the job again", () => {
  const failed = nextJobState({ attempts: 1, max_attempts: 3 }, { ok: false, error: "boom" });
  const recovered = nextJobState({ attempts: failed.attempts, max_attempts: 3 }, { ok: true });
  assert.equal(recovered.status, "completed");
  assert.equal(recovered.attempts, failed.attempts + 1);
  assert.equal(recovered.last_error, null);
});

test("print queue: the error message is truncated to the column width", () => {
  const state = nextJobState({ attempts: 0 }, { ok: false, error: "x".repeat(2000) });
  assert.equal(state.last_error.length, 1000);
});

test("print queue: an attempt counted at claim time is not counted twice", () => {
  const state = nextJobState(
    { attempts: 3, max_attempts: 3 },
    { ok: false, error: "boom", countAttempt: false }
  );
  assert.equal(state.attempts, 3);
  assert.equal(state.status, "failed");
});

test("print agent: tokens are hashed, never stored in clear text", () => {
  const secret = generateAgentToken();
  assert.match(secret.token, /^rpa_[0-9a-f]{48}$/);
  assert.equal(secret.tokenHash.length, 64);
  assert.equal(secret.tokenHash, hashAgentToken(secret.token));
  assert.notEqual(secret.token, secret.tokenHash);
  assert.equal(secret.tokenPrefix, secret.token.slice(0, 12));
});

test("print agent: two tokens never collide", () => {
  const first = generateAgentToken();
  const second = generateAgentToken();
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.tokenHash, second.tokenHash);
});
