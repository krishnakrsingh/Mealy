// Polyfill: Node.js v25 removed SlowBuffer, which breaks buffer-equal-constant-time (jsonwebtoken dep)
const _bufModule = require('buffer');
if (!_bufModule.SlowBuffer) {
  _bufModule.SlowBuffer = Buffer;
}

require("dotenv").config({});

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
const { getTenantIdFromQRCode } = require("./src/services/settings.service");
const { verifyToken } = require("./src/utils/jwt");
const events = require("./src/services/events.service");
const scheduler = require("./src/jobs/scheduler");

const PORT = process.env.PORT || 3000;

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    credentials: true,
    origin: CONFIG.FRONTEND_DOMAIN,
    methods: ["GET", "POST"],
  },
});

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
    socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, "") ||
    socket.handshake.query?.token;

  if (!token) return null;

  try {
    const decoded = verifyToken(token);
    if (!decoded?.tenant_id) return null;
    return String(decoded.tenant_id);
  } catch (error) {
    return null;
  }
}

io.on("connection", (socket) => {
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

httpServer.listen(PORT, () => {
  console.log(`RestroPro API listening on port ${PORT}`);
});

// Background jobs (guest session expiry, report digests, reservation reminders,
// order-number sequence resets, low-stock alerts).
scheduler.start();

process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});
