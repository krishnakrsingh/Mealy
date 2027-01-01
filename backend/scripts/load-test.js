/**
 * Dependency-free load harness.
 *
 *   node scripts/load-test.js --url http://localhost:3000 --path /api/v1/pos/init
 *   node scripts/load-test.js --duration 30 --concurrency 25 --p95-ms 500
 *
 * The default target is the authenticated POS bootstrap because it exercises
 * the database, the auth middleware and the JSON serialiser in one request.
 * Credentials come from --username/--password or STUB_USERNAME/STUB_PASSWORD.
 * Pass --no-login for a public endpoint such as /health.
 *
 * CI (see .github/workflows/ci.yml, "POS load smoke"): the gate runs against
 * the in-memory stub server (scripts/dev-stub-server.js) with
 * --duration 5 --concurrency 5 --p95-ms 2500 --max-error-rate 0.02. That 2500ms
 * ceiling is a stub-smoke budget only: it proves the app boots and answers
 * under a light concurrent load, nothing more. Do not tighten it without
 * re-baselining, or the stub gate goes flaky.
 *
 * Real-MySQL load plan (manual / staging, not CI):
 *   1. Point at a real MySQL instance (migrations applied, production-like
 *      menu + station data seeded). The stub hides query cost, index misses
 *      and pool contention, so stub numbers never predict real latency.
 *   2. Warm up first (a few dozen requests), then measure:
 *        node scripts/load-test.js --duration 30 --concurrency 25 \
 *          --p95-ms 500 --max-error-rate 0.01
 *      500ms is a deliberate headroom gate for GET /api/v1/pos/init under
 *      real MySQL: the product budget in ops.service.js (PERF_BUDGETS) allows
 *      1000ms for pos/init and 500ms for checkout / create-order-and-invoice.
 *      The stricter 500ms line leaves room for slow queries before the
 *      customer-facing budget is breached. Run the same shape against
 *      /api/v1/pos/checkout and the KDS board (/api/v1/kot) as separate
 *      invocations with the same budget unless baselined otherwise.
 *   3. Watch the pool while loading: connection-pool exhaustion and p99
 *      spread matter more than the mean. The harness spoofs a distinct
 *      X-Forwarded-For per virtual user so the per-IP rate limiter does not
 *      turn the run into a 429 benchmark; on a real deployment that also
 *      means limiter behaviour is NOT exercised here (use --no-spoof-ip to
 *      measure it deliberately).
 *   4. Limits to know: plain http only (no TLS), one endpoint per run,
 *      signed in once and shared across workers (per-user auth cost is not
 *      modelled), closed-loop (workers loop as fast as the server answers).
 *      It is a smoke/ceiling tool, not a capacity model. For a full profile
 *      use a mixed-workload tool (k6 / autocannon) against the same budgets.
 *      Keep the script default (--p95-ms 0 = advisory, no failure) so local
 *      stub runs stay green; the budget is always passed explicitly by the
 *      caller that enforces it.
 */

"use strict";

const http = require("http");
const { URL } = require("url");
const { performance } = require("perf_hooks");

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const next = process.argv[index + 1];
  return next && !next.startsWith("--") ? next : true;
}

function has(name) {
  return process.argv.includes(`--${name}`);
}

const baseUrl = new URL(String(arg("url", process.env.LOAD_URL || "http://localhost:3000")));
const targetPath = String(arg("path", process.env.LOAD_PATH || "/api/v1/pos/init"));
const durationSeconds = Number(arg("duration", process.env.LOAD_DURATION || 10));
const concurrency = Number(arg("concurrency", process.env.LOAD_CONCURRENCY || 10));
const p95Budget = Number(arg("p95-ms", process.env.LOAD_P95_MS || 0)) || 0;
const maxErrorRate = Number(arg("max-error-rate", process.env.LOAD_MAX_ERROR_RATE || 0.01));
const login = !has("no-login");
const username = String(arg("username", process.env.STUB_USERNAME || "admin@demo.test"));
const password = String(arg("password", process.env.STUB_PASSWORD || "Admin@123"));

const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });

function request(method, path, body = null, cookie = "", clientIp = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const payload = body ? Buffer.from(JSON.stringify(body)) : null;
    const started = performance.now();

    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        method,
        agent,
        headers: {
          Accept: "application/json",
          ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          // Each virtual user is a distinct client, so it gets its own source
          // address. Without this the API's per-IP rate limiter (correctly)
          // turns the harness into a 429 benchmark.
          ...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
            ms: performance.now() - started,
          });
        });
      }
    );

    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function signIn() {
  const res = await request("POST", "/api/v1/auth/signin", { username, password });
  if (res.status !== 200) {
    throw new Error(`sign-in failed with HTTP ${res.status}: ${res.body.slice(0, 200)}`);
  }
  const cookies = res.headers["set-cookie"] || [];
  return cookies.map((value) => value.split(";")[0]).join("; ");
}

function percentile(sorted, fraction) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index];
}

async function main() {
  let cookie = "";
  if (login) {
    cookie = await signIn();
    console.log(`signed in as ${username}`);
  }

  const latencies = [];
  const statuses = new Map();
  let errors = 0;
  const deadline = performance.now() + durationSeconds * 1000;

  async function worker(clientIndex) {
    let counter = 0;
    while (performance.now() < deadline) {
      try {
        const clientIp = has("no-spoof-ip")
          ? null
          : `10.${Math.floor(clientIndex / 250)}.${clientIndex % 250}.${(counter++ % 250) + 1}`;
        const res = await request("GET", targetPath, null, cookie, clientIp);
        latencies.push(res.ms);
        statuses.set(res.status, (statuses.get(res.status) || 0) + 1);
        if (res.status < 200 || res.status >= 300) errors += 1;
      } catch (error) {
        errors += 1;
        statuses.set("network", (statuses.get("network") || 0) + 1);
      }
    }
  }

  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, (_, index) => worker(index + 1)));
  const elapsedSeconds = (performance.now() - started) / 1000;

  latencies.sort((a, b) => a - b);
  const total = latencies.length + errors;
  const errorRate = total ? errors / total : 1;
  const rps = total / elapsedSeconds;

  console.log("");
  console.log(`target        ${baseUrl.origin}${targetPath}`);
  console.log(`duration      ${elapsedSeconds.toFixed(2)}s, concurrency ${concurrency}`);
  console.log(`requests      ${total} (${rps.toFixed(1)} req/s)`);
  console.log(`errors        ${errors} (${(errorRate * 100).toFixed(2)}%)`);
  console.log(`latency p50   ${percentile(latencies, 0.5).toFixed(1)} ms`);
  console.log(`latency p95   ${percentile(latencies, 0.95).toFixed(1)} ms`);
  console.log(`latency p99   ${percentile(latencies, 0.99).toFixed(1)} ms`);
  console.log(`status codes  ${[...statuses.entries()].map(([code, count]) => `${code}:${count}`).join(" ")}`);

  agent.destroy();

  let failed = false;
  if (errorRate > maxErrorRate) {
    console.error(`\nFAIL: error rate ${(errorRate * 100).toFixed(2)}% > ${(maxErrorRate * 100).toFixed(2)}%`);
    failed = true;
  }
  if (p95Budget && percentile(latencies, 0.95) > p95Budget) {
    console.error(`\nFAIL: p95 ${percentile(latencies, 0.95).toFixed(1)}ms > ${p95Budget}ms`);
    failed = true;
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error.message || error);
  agent.destroy();
  process.exit(1);
});
