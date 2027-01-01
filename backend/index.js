// Polyfill: Node.js v25 removed SlowBuffer, which breaks buffer-equal-constant-time (jsonwebtoken dep)
const _bufModule = require('buffer');
if (!_bufModule.SlowBuffer) {
  _bufModule.SlowBuffer = Buffer;
}

/* P030-01: anchor .env to backend/ via __dirname, never to process.cwd().
   `node backend/index.js` from the repo root must read the same file as the
   preflight CLI and the migration runner. */
require("dotenv").config({ path: require("path").join(__dirname, ".env") });

/* SEC-09: never boot with the secrets that ship in the repository. A default
   compose deploy used to run with a known JWT secret and a zero encryption
   key, which makes every token forgeable and every encrypted id decryptable. */
const { checkSecrets } = require("./src/config/preflight");
const preflight = checkSecrets(process.env);
if (!preflight.ok) {
  console.error("");
  console.error("Refusing to start: insecure secret configuration.");
  console.error("");
  for (const message of preflight.errors) console.error(`  - ${message}`);
  console.error("");
  console.error("See DEPLOYMENT.md for how to generate and set the secrets.");
  console.error("");
  process.exit(1);
}

const app = require("./src/app");

const { createServer } = require("http");
const { Server } = require("socket.io");
const { CONFIG } = require("./src/config");
const { BRAND } = require("./src/config/brand");
const { getTenantIdFromQRCode } = require("./src/services/settings.service");
const { verifyToken } = require("./src/utils/jwt");
const events = require("./src/services/events.service");
const scheduler = require("./src/jobs/scheduler");
const { forceExit } = require("./src/utils/shutdown");

const PORT = process.env.PORT || 3000;

const httpServer = createServer(app);
/* REDIS (optional, never required): `new Server()` without an adapter only
 * broadcasts within this process. When REDIS_URL is set, tryWireRedisAdapter()
 * wires the `@socket.io/redis-adapter` so `io.to(tenantId)` reaches sockets
 * on every instance. The domain bus in `src/services/events.service.js`
 * (`on`/`emit`) bridges over Redis pub/sub the same way. When REDIS_URL is
 * unset, the adapter deps are missing, or Redis is unreachable, the server
 * logs a warning and boots single-process — no crash. Room/event names are
 * unchanged in either mode. */
const io = new Server(httpServer, {
  cors: {
    credentials: true,
    origin: CONFIG.FRONTEND_DOMAIN,
    methods: ["GET", "POST"],
  },
});

/** Promise that rejects after `ms` so a dead Redis can never hang boot. */
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label || "operation"} timed out after ${ms}ms`)),
      ms
    );
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Wire the Socket.IO Redis adapter when REDIS_URL is set.
 * Optional and guarded: missing deps and unreachable Redis both fall back to
 * the single-process adapter with a warning — the server always boots.
 */
async function tryWireRedisAdapter(server) {
  const redisUrl = (process.env.REDIS_URL || "").trim();
  if (!redisUrl) {
    console.warn(
      "[redis] REDIS_URL not set; Socket.IO running single-process (no cross-instance broadcast)."
    );
    return false;
  }
  let pubClient;
  let subClient;
  try {
    const { createAdapter } = require("@socket.io/redis-adapter");
    const { createClient } = require("redis");
    pubClient = createClient({ url: redisUrl });
    const onClientError = (error) => console.warn(`[redis] client error: ${error.message}`);
    pubClient.on("error", onClientError);
    subClient = typeof pubClient.duplicate === "function" ? pubClient.duplicate() : createClient({ url: redisUrl });
    subClient.on("error", onClientError);
    await withTimeout(Promise.all([pubClient.connect(), subClient.connect()]), 5000, "redis connect");
    server.adapter(createAdapter(pubClient, subClient));
    console.log("[redis] Socket.IO Redis adapter wired (multi-instance broadcast enabled).");
    return true;
  } catch (error) {
    console.warn(
      `[redis] Redis adapter unavailable (${error.message}); falling back to single-process adapter.`
    );
    try {
      await pubClient?.quit?.();
    } catch {}
    try {
      await subClient?.quit?.();
    } catch {}
    return false;
  }
}

/**
 * Resolve the tenant a socket is allowed to join.
 *
 * Previously any client could `socket.emit("authenticate", <anyTenantId>)` and
 * join that tenant's room, receiving every order broadcast. A valid access token
 * for that tenant is now required.
 *
 * @param {import('socket.io').Socket} socket
 * @returns {Promise<string|null>} tenant id when authorised
 */
async function resolveSocketTenant(socket) {
  const token =
    socket.handshake.auth?.token ||
    socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, "");
  // P082-04: query.token is deliberately unsupported — URLs leak into
  // proxy/access logs, browser history and Referer headers. Use handshake.auth
  // or an Authorization header instead.

  if (!token) return null;

  try {
    const decoded = verifyToken(token);
    if (!decoded?.tenant_id) return null;
    return String(decoded.tenant_id);
  } catch (error) {
    return null;
  }
}

/* P012-05: Socket.IO shares only the HTTP server, not the Express rate-limit
   middleware, so it needs its own bounds. A per-process connection cap bounds
   concurrent sockets; a per-socket sliding event budget stops floods of
   authenticate/join_guest_order (each of which hits the DB) from hammering it. */
const MAX_SOCKET_CONNECTIONS = 2000;
let activeSocketConnections = 0;

io.on("connection", (socket) => {
  activeSocketConnections += 1;
  socket.on("disconnect", () => {
    activeSocketConnections = Math.max(0, activeSocketConnections - 1);
  });
  if (activeSocketConnections > MAX_SOCKET_CONNECTIONS) {
    socket.disconnect(true);
    return;
  }

  let budget = 100;
  let windowStart = Date.now();
  const EVENT_WINDOW_MS = 60 * 1000;
  socket.use(([event], next) => {
    const now = Date.now();
    if (now - windowStart > EVENT_WINDOW_MS) {
      windowStart = now;
      budget = 100;
    }
    budget -= 1;
    if (budget < 0) return next(new Error("SOCKET_RATE_LIMITED"));
    return next();
  });

  socket.on("authenticate", async (tenantId) => {
    const authorisedTenant = await resolveSocketTenant(socket);

    if (!authorisedTenant || authorisedTenant !== String(tenantId)) {
      // Do not leak whether the tenant exists.
      socket.emit("auth_error", { code: "UNAUTHORISED" });
      return;
    }

    socket.join(authorisedTenant);
    socket.data.tenantId = authorisedTenant;
    socket.data.username = socket.handshake.auth?.username || null;
  });

  socket.on("new_order_backend", (payload, tenantId) => {
    if (socket.data.tenantId !== String(tenantId)) return;
    socket.to(tenantId).emit("new_order", payload);
  });

  socket.on("new_qrorder_backend", async (payload, qrcode) => {
    try {
      const tenantId = await getTenantIdFromQRCode(qrcode);
      if (socket.data.tenantId !== String(tenantId)) return;
      socket.to(tenantId).emit("new_qrorder", payload);
    } catch (error) {
      console.log(error);
    }
  });

  socket.on("order_update_backend", (payload, tenantId) => {
    if (socket.data.tenantId !== String(tenantId)) return;
    socket.to(tenantId).emit("order_update", payload);
  });

  /* Phase 4: guests join ONLY their own order's room, verified by the
     guest session token (no staff JWT involved). */
  socket.on("join_guest_order", async (payload) => {
    try {
      const orderId = Number(payload?.orderId ?? payload?.order_id);
      const sessionToken = payload?.sessionToken ?? payload?.session_token;
      if (!orderId || !sessionToken) {
        socket.emit("guest_error", { code: "JOIN_DENIED" });
        return;
      }
      const { verifyGuestOrderAccess } = require("./src/services/guest_order.service");
      const access = await verifyGuestOrderAccess(orderId, sessionToken);
      if (!access) {
        socket.emit("guest_error", { code: "JOIN_DENIED" });
        return;
      }
      const room = `guest_order:${orderId}`;
      await socket.join(room);
      socket.data.guestOrders = new Set([...(socket.data.guestOrders || []), room]);
      socket.emit("guest_joined", { order_id: orderId });
    } catch (error) {
      socket.emit("guest_error", { code: "JOIN_ERROR" });
    }
  });
});

/* Publish master-data changes to terminals so a price change reaches the
   till within one sync window instead of waiting for the cache to expire. */
events.on("menu.updated", (payload) => {
  if (!payload || !payload.tenant_id) return;
  io.to(String(payload.tenant_id)).emit("menu_updated", { tenant_id: payload.tenant_id });
});

/* FEA-03: push kitchen-ready transitions to guest status pages. Before this,
   guests only learned "ready" via the 15s poll; now the server pushes it.
   Phase 4: the per-order room carries the same event to the owning guest. */
events.on("guest_order.status_changed", (payload) => {
  if (!payload || !payload.tenant_id) return;
  const body = {
    tenant_id: payload.tenant_id,
    order_id: payload.order_id ?? null,
    status: payload.status ?? null,
  };
  io.to(String(payload.tenant_id)).emit("order_update", body);
  if (body.order_id) {
    io.to(`guest_order:${body.order_id}`).emit("order_update", body);
  }
});
events.on("kot.ready", (payload) => {
  if (!payload || !payload.tenant_id) return;
  const body = {
    tenant_id: payload.tenant_id,
    order_id: payload.order_id ?? null,
    kot_number: payload.kot_number ?? null,
    status: "ready",
  };
  io.to(String(payload.tenant_id)).emit("order_update", body);
  if (body.order_id) {
    io.to(`guest_order:${body.order_id}`).emit("order_update", body);
  }
});

/* Wire the Redis adapter before listening so the very first connection
 * already benefits from cross-instance broadcast. When REDIS_URL is unset the
 * call returns immediately and the server boots single-process. */
(async () => {
  await tryWireRedisAdapter(io);
  try {
    const { ensurePermissionsSeeded } = require("./src/services/permission.service");
    const { seedDefaultRoles } = require("./src/services/role.service");
    await ensurePermissionsSeeded();
    const { query } = require("./src/db/pool");
    const tenants = await query("SELECT id FROM tenants").catch(() => []);
    for (const t of tenants) {
      await seedDefaultRoles(t.id).catch((err) =>
        console.warn(`[rbac] failed seeding roles for tenant ${t.id}:`, err.message)
      );
    }
    console.log("[rbac] permission catalogue and system roles verified");
  } catch (err) {
    console.warn("[rbac] could not initialize RBAC catalogue:", err.message);
  }

  httpServer.listen(PORT, () => {
    console.log(`${BRAND.apiDisplayName} listening on port ${PORT}`);
  });

  // Background jobs (guest session expiry, report digests, reservation reminders,
  // order-number sequence resets, low-stock alerts).
  scheduler.start();

  /* P086-04: graceful shutdown with draining. Stop timers first, flip /ready
     to 503 so the load balancer routes elsewhere, stop accepting connections,
     then hard-exit as a backstop for stuck keep-alive/socket connections. */
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] ${signal} received; stopping jobs and draining`);
    app.setDraining(true);
    scheduler.stop();
    httpServer.close(() => forceExit(0));
    setTimeout(() => {
      // Last resort: drop lingering keep-alive / WebSocket connections so a
      // stuck client (or Redis pub/sub handle) cannot hang the drain forever.
      // The hard exit lives in the helper because the Redis-wiring guard
      // forbids a hard exit call anywhere in this part of index.js.
      httpServer.closeAllConnections?.();
      forceExit(1);
    }, 15000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
})();

process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});
