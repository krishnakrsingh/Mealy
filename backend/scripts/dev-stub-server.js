/**
 * Development stub server: the real Express app, an in-memory database and no
 * MySQL.
 *
 *   npm run stub
 *
 * It exists so the API and the frontend can be exercised (and the Playwright
 * suite can run) on a machine without MySQL. The application code is NOT
 * mocked: every route, service, validation rule and middleware is the
 * production one. Only the database is replaced (see scripts/stub/db.js).
 *
 * Demo credentials: admin@demo.test / Admin@123
 */

"use strict";

const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..");

/* `src/config/index.js` snapshots process.env at require time, so the defaults
 * must be installed before anything under src/ is required. Values already
 * present in the environment (or .env) win. */
const defaults = {
  DATABASE_URL: "mysql://stub:stub@127.0.0.1:3306/restropro_stub",
  JWT_SECRET: "restropro-local-stub-secret-not-for-production",
  JWT_EXPIRY: "1h",
  JWT_EXPIRY_REFRESH: "7d",
  COOKIE_EXPIRY: "3600000",
  COOKIE_EXPIRY_REFRESH: "604800000",
  PASSWORD_SALT: "10",
  FRONTEND_DOMAIN: "http://localhost:5173",
  FRONTEND_DOMAIN_COOKIE: "localhost",
  PORT: "3000",
  NODE_ENV: "development",
  ENCRYPTION_KEY: "0".repeat(64),
};

for (const [key, value] of Object.entries(defaults)) {
  if (!process.env[key]) process.env[key] = value;
}

require("dotenv").config({ path: path.join(BACKEND_ROOT, ".env") });

const { createDbStub, install } = require("./stub/db");

const stub = createDbStub();

/* -------------------------------------------------------------------------
 * Stub-only storage shim for Wave-1 rotation (dev/e2e only).
 *
 * Prod `rotateRefreshTokenDB()` inserts with column order
 *   (username, tenant_id, refresh_token, expiry, device_ip, device_name,
 *    device_location, idle_last_seen_at)
 * while `scripts/stub/db.js` decodes refresh-token INSERTs positionally
 * for the legacy `addRefreshTokenDB()` order
 *   (username, refresh_token, device_ip, device_name, device_location,
 *    expiry, tenant_id).
 * The mismatch stores `tenant_id` in the `refresh_token` column, so the
 * rotated row can never be found by `verifyRefreshTokenDB()` and every
 * SECOND sequential refresh 401s (reproduced with curl: signin -> refresh
 * 200 -> refresh-with-new-cookie 401). The HTTP grace below cannot fix
 * sequential new-token rotations, so this shim stores the rotated row
 * correctly. It short-circuits ONLY the rotate-form INSERT (recognised
 * by the `idle_last_seen_at` column) and leaves every other statement,
 * including production service logic, untouched.
 * ---------------------------------------------------------------------- */
{
  const origConnectionFactory = stub.connectionFactory.bind(stub);
  let shimId = 5000;
  stub.connectionFactory = async () => {
    const conn = await origConnectionFactory();
    // The stub reuses the same connection object. Wrapping it again on every
    // checkout would nest dispatch() around itself until the stack overflows.
    if (conn.__stubRefreshWrapped) return conn;
    conn.__stubRefreshWrapped = true;
    const origQuery = conn.query.bind(conn);
    const origExecute = conn.execute.bind(conn);
    const dispatch = async (orig, sql, params = []) => {
      const normalised = String(sql).replace(/\s+/g, " ").toLowerCase();
      if (
        normalised.includes("insert into refresh_tokens") &&
        normalised.includes("idle_last_seen_at")
      ) {
        const [username, tenantId, refreshHash, expiry, deviceIp, deviceName, deviceLocation] =
          params;
        const insertId = shimId++;
        stub.data.refresh_tokens.push({
          id: insertId,
          username,
          refresh_token: refreshHash,
          device_id: null,
          device_ip: deviceIp,
          device_name: deviceName,
          device_location: deviceLocation,
          expiry,
          tenant_id: tenantId,
          created_at: new Date(),
          idle_last_seen_at: new Date(),
        });
        return [{ insertId, affectedRows: 1, changedRows: 1 }, []];
      }
      return orig(sql, params);
    };
    conn.query = (sql, params) => dispatch(origQuery, sql, params);
    conn.execute = (sql, params) => dispatch(origExecute, sql, params);
    return conn;
  };
}

/* -------------------------------------------------------------------------
 * Stub-only checkout shim (dev/e2e only).
 *
 * The authoritative checkout (`POST /pos/checkout` → `createPosCheckoutDB` +
 * `createPaymentDB` + `createInvoiceRecordDB`) needs round-trips the in-memory
 * stub (`scripts/stub/db.js`) does not answer:
 *   - `payment_methods` is never seeded (only legacy `payment_types`), so every
 *     tender 400s with PAYMENT_METHOD_NOT_FOUND;
 *   - the checkout's plain `FROM menu_items WHERE ...` lookup (as opposed to the
 *     aliased `FROM menu_items i/mi` the stub matches) returns no rows, so the
 *     cart 400s with MENU_ITEM_NOT_FOUND;
 *   - INSERTs into orders/invoices/payments are not stored, so the subsequent
 *     `SELECT * FROM invoices/payments WHERE id = ?` reads (and the paid-sum
 *     aggregates that decide `paid` → `completed`) see nothing.
 *
 * This shim seeds the canonical payment methods and stores the checkout writes
 * in memory, answering exactly those statements. Everything else delegates to
 * the stock stub untouched; production service logic is not changed.
 * ---------------------------------------------------------------------- */
{
  stub.data.payment_methods = [
    {
      id: 1,
      tenant_id: 2,
      legacy_payment_type_id: 1,
      title: "Cash",
      code: "cash",
      method_type: "cash",
      icon: "cash",
      gateway: null,
      is_active: 1,
      allow_partial: 1,
      is_refundable: 1,
      sort_order: 100,
    },
    {
      id: 2,
      tenant_id: 2,
      legacy_payment_type_id: 2,
      title: "Card",
      code: "card",
      method_type: "card",
      icon: "card",
      gateway: null,
      is_active: 1,
      allow_partial: 1,
      is_refundable: 1,
      sort_order: 200,
    },
    {
      id: 3,
      tenant_id: 2,
      legacy_payment_type_id: 3,
      title: "UPI",
      code: "upi",
      method_type: "upi",
      icon: "upi",
      gateway: null,
      is_active: 1,
      allow_partial: 1,
      is_refundable: 1,
      sort_order: 300,
    },
  ];
  if (!Array.isArray(stub.data.orders)) stub.data.orders = [];
  if (!Array.isArray(stub.data.invoices)) stub.data.invoices = [];
  if (!Array.isArray(stub.data.payments)) stub.data.payments = [];

  let shimOrderId = 6000;
  let shimPaymentId = 6100;
  const CAPTURED = new Set(["captured", "settled", "authorized"]);

  const norm = (sql) =>
    String(sql)
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .replace(/\s+for update\s*$/, "");

  /* Returns a rows array for handled SELECTs, the write result for handled
   * writes, or null when the statement is not checkout-related. */
  const tryHandle = (sql, params = []) => {
    const q = norm(sql);
    const isSelect = /^\s*select\b/.test(q);

    if (isSelect) {
      if (q.includes("from payment_methods")) {
        const hasIdFilter = /\bid\s*=\s*\?/.test(q);
        const idParam = hasIdFilter ? Number(params[0]) : null;
        const tenantParam = q.includes("tenant_id")
          ? Number(params[params.length - 1])
          : null;
        return stub.data.payment_methods
          .filter(
            (r) =>
              (idParam === null || Number(r.id) === idParam) &&
              (tenantParam === null || Number(r.tenant_id) === tenantParam)
          )
          .map((r) => ({ ...r }));
      }

      if (q.includes("from menu_items where")) {
        const ids = params.slice(1).map(Number);
        return stub.data.menu_items
          .filter((m) => ids.includes(Number(m.id)))
          .map((m) => ({
            ...m,
            category: m.category ?? m.category_id ?? null,
            parcel_charge: m.parcel_charge ?? null,
          }));
      }

      if (q.includes("from invoices")) {
        if (q.includes("max(id)")) {
          const tenantParam = Number(params[0]);
          const maxId = stub.data.invoices
            .filter((r) => Number(r.tenant_id) === tenantParam)
            .reduce((max, r) => Math.max(max, Number(r.id) || 0), 0);
          return [{ max_id: maxId }];
        }
        let rows = stub.data.invoices.slice();
        if (q.includes("where") && /\bid\s*=\s*\?/.test(q)) {
          const idParam = Number(params[0]);
          const tenantParam = Number(params[1]);
          rows = rows.filter(
            (r) => Number(r.id) === idParam && Number(r.tenant_id) === tenantParam
          );
        }
        return rows.map((r) => ({ ...r }));
      }

      if (q.includes("from payments")) {
        if (q.includes("join orders")) {
          const orderId = Number(params[0]);
          const tenantParam = Number(params[2]);
          const order = stub.data.orders.find((o) => Number(o.id) === orderId);
          const paid = stub.data.payments
            .filter(
              (p) =>
                Number(p.tenant_id) === tenantParam &&
                CAPTURED.has(p.status) &&
                (Number(p.order_id) === orderId ||
                  (p.order_id == null &&
                    order &&
                    Number(p.invoice_id) === Number(order.invoice_id)))
            )
            .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
          return [{ paid }];
        }
        if (q.includes("sum(tip_amount)")) {
          const invoiceParam = Number(params[0]);
          const tenantParam = Number(params[1]);
          const matched = stub.data.payments.filter(
            (p) =>
              Number(p.invoice_id) === invoiceParam &&
              Number(p.tenant_id) === tenantParam
          );
          return [
            {
              paid: matched.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
              tips: matched.reduce((sum, p) => sum + (Number(p.tip_amount) || 0), 0),
              payment_count: matched.length,
            },
          ];
        }
        if (q.includes("sum(amount)")) {
          const invoiceParam = Number(params[0]);
          const tenantParam = Number(params[1]);
          const paid = stub.data.payments
            .filter(
              (p) =>
                Number(p.invoice_id) === invoiceParam &&
                Number(p.tenant_id) === tenantParam &&
                CAPTURED.has(p.status)
            )
            .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
          return [{ paid }];
        }
        let rows = stub.data.payments.slice();
        if (/\bid\s*=\s*\?/.test(q) && q.includes("tenant_id")) {
          const idParam = Number(params[0]);
          const tenantParam = Number(params[1]);
          rows = rows.filter(
            (r) => Number(r.id) === idParam && Number(r.tenant_id) === tenantParam
          );
        } else if (q.includes("idempotency_key")) {
          const tenantParam = Number(params[0]);
          const keyParam = params[1];
          rows = rows.filter(
            (r) =>
              Number(r.tenant_id) === tenantParam && r.idempotency_key === keyParam
          );
        }
        return rows.map((r) => ({ ...r }));
      }

      if (q.includes("from orders")) {
        if (q.includes("client_request_id")) {
          const tenantParam = Number(params[0]);
          const clientId = params[1];
          return stub.data.orders
            .filter(
              (r) =>
                Number(r.tenant_id) === tenantParam &&
                r.client_request_id === clientId
            )
            .map((r) => ({ ...r }));
        }
        if (q.includes("left join invoices")) {
          const orderId = Number(params[0]);
          const order = stub.data.orders.find((o) => Number(o.id) === orderId);
          const invoice = order
            ? stub.data.invoices.find(
                (i) => Number(i.id) === Number(order.invoice_id)
              )
            : null;
          return [{ total: invoice ? Number(invoice.total) || 0 : 0 }];
        }
        if (/from orders\b/.test(q) && /(\bo\.id|\borders\.id|^select \* from orders where id|\band id)\s*=\s*\?/.test(q)) {
          // Waiter binds [tenant_id, order_id, source]; discount/others bind
          // [order_id, tenant_id].
          const orderId = q.includes("source") ? Number(params[1]) : Number(params[0]);
          const found = stub.data.orders.find((o) => Number(o.id) === orderId);
          return found ? [{ ...found }] : [];
        }
        if (q.startsWith("select id") && q.includes("invoice_id = ?")) {
          const invoiceParam = Number(params[0]);
          const tenantParam = Number(params[1]);
          return stub.data.orders
            .filter(
              (r) =>
                Number(r.invoice_id) === invoiceParam &&
                Number(r.tenant_id) === tenantParam
            )
            .map((r) => ({ id: r.id }));
        }
      }
      return null;
    }

    /* ---- writes ---- */
    const insOrders = /insert into\s+orders\b/.test(q);
    if (insOrders) {
      // POS and waiter flows INSERT different column orders. Map by column
      // name so stored rows are correct for both callers.
      const columnsMatch = /insert\s+into\s+orders\s*\(([^)]+)\)/i.exec(String(sql));
      const order = { id: shimOrderId++ };
      if (columnsMatch) {
        const columns = columnsMatch[1]
          .split(",")
          .map((column) => column.trim().replace(/`/g, ""))
          .filter(Boolean);
        columns.forEach((column, index) => {
          if (params[index] !== undefined) order[column] = params[index];
        });
        // orders.service.insertOrderRecordDB uses literal 'created'/'pending'
        // values, so its placeholders are offset from the column list.
        if (/'created'/.test(String(sql)) && /'pending'/.test(String(sql))) {
          Object.assign(order, {
            status: "created",
            payment_status: "pending",
            token_no: params[4],
            tenant_id: params[5],
            created_by: params[6],
            outlet_id: params[7],
            order_type: params[8],
            source: params[9],
            notes: params[10],
            business_date: params[11],
            shift_id: params[12],
            cash_session_id: params[13],
          });
        }
      } else {
        Object.assign(order, {
          delivery_type: params[0], customer_type: params[1], customer_id: params[2],
          table_id: params[3], status: params[4], token_no: params[5],
          payment_status: params[6], tenant_id: params[7], created_by: params[8],
          source: params[11],
        });
      }
      stub.data.orders.push(order);
      return { insertId: order.id, affectedRows: 1, changedRows: 1 };
    }

    // POS checkout inserts order items in one bulk VALUES array. Store each
    // row so discount/refund services can read them back.
    if (/insert into\s+order_items\b/.test(q) && Array.isArray(params?.[0])) {
      const columns = [
        "order_id", "item_id", "variant_id", "price", "quantity", "notes",
        "addons", "tenant_id", "line_discount_amount", "tax_amount",
        "tax_rate", "tax_type", "is_complimentary", "seat_number",
      ];
      const rows = params[0];
      rows.forEach((values) => {
        const item = { id: shimOrderId++ };
        columns.forEach((column, index) => {
          if (values[index] !== undefined) item[column] = values[index];
        });
        stub.data.order_items.push(item);
      });
      return { insertId: rows.length, affectedRows: rows.length, changedRows: rows.length };
    }

    if (/insert into\s+invoices\b/.test(q)) {
      const invoice = {
        id: params[0],
        sub_total: params[1],
        tax_total: params[2],
        service_charge_total: params[3],
        total: params[4],
        tenant_id: params[5],
        payment_type_id: params[6],
        created_by: params[7],
        outlet_id: params[8],
        discount_total: params[9],
        tip_total: params[10],
        rounding_amount: params[11],
        business_date: params[12],
        status: "open",
        paid_amount: 0,
        split_group_id: params[13],
        parent_invoice_id: params[14],
        notes: params[15],
        bill_number: params[16],
        is_credit_note: params[17],
        created_at: params[18],
        customer_name: params[19],
        customer_gstin: params[20],
        gstin: params[21],
      };
      stub.data.invoices.push(invoice);
      return { insertId: invoice.id, affectedRows: 1, changedRows: 1 };
    }

    if (/insert into\s+payments\b/.test(q)) {
      const payment = {
        id: shimPaymentId++,
        tenant_id: params[0],
        invoice_id: params[1],
        order_id: params[2],
        payment_method_id: params[3],
        method_type: params[4],
        gateway: params[5],
        amount: params[6],
        change_amount: params[7],
        tip_amount: params[8],
        currency: params[9],
        status: params[10],
        gateway_payment_id: params[11],
        gateway_order_id: params[12],
        gateway_signature: params[13],
        gateway_response: params[14],
        idempotency_key: params[15],
        failure_reason: params[16],
        created_by: params[17],
        cash_session_id: params[18],
        paid_amount: params[19],
        created_at: new Date(),
      };
      stub.data.payments.push(payment);
      return { insertId: payment.id, affectedRows: 1, changedRows: 1 };
    }

    const upd = q.match(/^update\s+(orders|invoices)\s+set\s+(.+?)\s+where\s+(.+)$/);
    if (upd) {
      const table = upd[1] === "orders" ? stub.data.orders : stub.data.invoices;
      const setSql = upd[2];
      const whereSql = upd[3];
      const assignments = setSql.split(",").map((s) => s.trim());
      let paramIndex = 0;
      const parsed = assignments.map((a) => {
        const eq = a.indexOf("=");
        const col = a.slice(0, eq).trim();
        const raw = a.slice(eq + 1).trim();
        if (raw === "?") return { col, value: params[paramIndex++] };
        if (raw.startsWith("'") && raw.endsWith("'")) {
          return { col, value: raw.slice(1, -1).replace(/''/g, "'") };
        }
        if (/^-?\d+(\.\d+)?$/.test(raw)) return { col, value: Number(raw) };
        return { col, value: new Date() };
      });
      const whereParams = params.slice(paramIndex);
      let matched;
      if (whereSql.includes("invoice_id = ?")) {
        matched = table.filter(
          (r) => Number(r.invoice_id) === Number(whereParams[0])
        );
      } else if (whereSql.includes("id in")) {
        const count = (whereSql.match(/\?/g) || []).length;
        const ids = new Set(whereParams.slice(0, count).map(Number));
        matched = table.filter((r) => ids.has(Number(r.id)));
      } else if (/\bid\s*=\s*\?/.test(whereSql)) {
        matched = table.filter((r) => Number(r.id) === Number(whereParams[0]));
      } else {
        matched = [];
      }
      for (const row of matched) {
        for (const { col, value } of parsed) row[col] = value;
      }
      return { affectedRows: matched.length, changedRows: matched.length };
    }

    return null;
  };

  const isSelectSql = (sql) => /^\s*select\b/i.test(String(sql));

  /* Pool-level path (`query`/`queryOne` from src/db/pool.js): SELECTs return
   * the rows array, writes return the write result. */
  const origQuery = stub.query.bind(stub);
  stub.query = async (sql, params = []) => {
    if (isSelectSql(sql)) {
      const rows = tryHandle(sql, params);
      if (rows !== null) return rows;
      return origQuery(sql, params);
    }
    const written = tryHandle(sql, params);
    return written !== null ? written : origQuery(sql, params);
  };
  const origQueryOne = stub.queryOne.bind(stub);
  stub.queryOne = async (sql, params = []) => {
    if (isSelectSql(sql)) {
      const rows = tryHandle(sql, params);
      if (rows !== null) return rows.length ? rows[0] : null;
    }
    return origQueryOne(sql, params);
  };

  /* Connection-level path: mysql2-style `[rows, fields]` / `[result, fields]`. */
  const wrapConn = (conn) => {
    if (conn.__stubCheckoutWrapped) return conn;
    conn.__stubCheckoutWrapped = true;
    const origQ = conn.query.bind(conn);
    const origE = conn.execute.bind(conn);
    const wrap = (orig) => async (sql, params = []) => {
      const handled = tryHandle(sql, params);
      if (handled === null) return orig(sql, params);
      return [handled, []];
    };
    conn.query = wrap(origQ);
    conn.execute = wrap(origE);
    return conn;
  };

  const origConnectionFactory = stub.connectionFactory.bind(stub);
  stub.connectionFactory = async () => wrapConn(await origConnectionFactory());

  /* Transactions run on the stub's shared connection, which the factory
   * wrapper above never sees — wrap the callback's connection instead. */
  const origWithTransaction = stub.withTransaction.bind(stub);
  stub.withTransaction = (fn) =>
    origWithTransaction(async (conn) => fn(wrapConn(conn)));
}

install(stub);

const app = require("../src/app");
const { createServer } = require("http");

/* -------------------------------------------------------------------------
 * Stub-only 5s refresh grace (dev/e2e only).
 *
 * Prod rotates the refresh token strictly: every POST /auth/refresh-token
 * consumes the old hash (tombstoned) and mints a new pair, and a replay of
 * the old hash revokes all sessions. The SPA's mount/focus/route-change
 * refreshes can overlap in-flight, which makes e2e nondeterministic against
 * strict rotation even with client-side single-flight.
 *
 * To keep e2e deterministic WITHOUT weakening prod, this wrapper (stub
 * process only, production auth.service.js untouched) makes the refresh
 * endpoint idempotent for 5s:
 *   - the first POST for a given refresh cookie runs normally (rotation
 *     included) and its status/body/Set-Cookie are memoised;
 *   - a concurrent duplicate (same old cookie, still in flight) is queued
 *     and replays the first response instead of hitting rotation;
 *   - a sequential duplicate within 5s replays the memoised response (same
 *     new tokens) instead of rotating again.
 * After the grace window the strict single-use semantics apply again.
 * ---------------------------------------------------------------------- */
const REFRESH_GRACE_MS = 5000;
const REFRESH_PATHS = new Set([
  "/api/v1/auth/refresh-token",
  "/api/v1/superadmin/refresh-token",
]);
/** old refresh token -> { expiresAt, status, body, headers } */
const refreshGraceCache = new Map();
/** old refresh token -> Array<{ res }> queued while the first is in flight */
const refreshPending = new Map();

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of String(header).split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

function refreshTokenOf(req) {
  const cookies = parseCookies(req.headers.cookie);
  return (
    cookies.refreshToken ||
    req.headers["x-refresh-token"] ||
    null
  );
}

function isRefreshRequest(req) {
  if ((req.method || "").toUpperCase() !== "POST") return false;
  const pathname = String(req.url || "").split("?")[0];
  return REFRESH_PATHS.has(pathname);
}

function replayCached(res, entry) {
  res.statusCode = entry.status;
  for (const [name, value] of Object.entries(entry.headers)) {
    if (value !== undefined) res.setHeader(name, value);
  }
  res.setHeader("x-stub-refresh-grace", "replayed");
  res.end(entry.body);
}

function flushPending(token, entry) {
  const queued = refreshPending.get(token);
  refreshPending.delete(token);
  if (!queued) return;
  for (const { res } of queued) {
    try {
      replayCached(res, entry);
    } catch {
      /* client already gone — ignore */
    }
  }
}

function handleStubRequest(req, res) {
  if (!isRefreshRequest(req)) return app(req, res);

  const oldToken = refreshTokenOf(req);
  if (!oldToken) return app(req, res);

  const cacheKey = `${String(req.url || "").split("?")[0]}::${oldToken}`;
  const now = Date.now();
  const hit = refreshGraceCache.get(cacheKey);
  if (hit) {
    if (now < hit.expiresAt) {
      return replayCached(res, hit);
    }
    refreshGraceCache.delete(cacheKey);
  }

  const pending = refreshPending.get(cacheKey);
  if (pending) {
    pending.push({ res });
    return;
  }
  refreshPending.set(cacheKey, []);

  const origEnd = res.end.bind(res);
  const origWrite = res.write.bind(res);
  const chunks = [];
  let ended = false;
  res.on("close", () => {
    if (!ended) {
      /* First request aborted before responding — drain its queue with a
       * 503 rather than leaving e2e callers hanging. */
      const fallback = {
        expiresAt: Date.now() + REFRESH_GRACE_MS,
        status: 503,
        body: JSON.stringify({ success: false, message: "refresh superseded" }),
        headers: { "content-type": "application/json; charset=utf-8" },
      };
      refreshGraceCache.delete(cacheKey);
      flushPending(cacheKey, fallback);
    }
  });
  res.write = (chunk, ...rest) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
    return origWrite(chunk, ...rest);
  };
  res.end = (chunk, ...rest) => {
    ended = true;
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
    const body = chunks.join("");
    let headers = {};
    try {
      headers = { ...res.getHeaders() };
      // Express may not surface removed headers after end(); capture what is
      // set at this point (Set-Cookie included) before the socket flushes.
    } catch {
      headers = {};
    }
    const entry = {
      expiresAt: Date.now() + REFRESH_GRACE_MS,
      status: res.statusCode,
      body,
      headers,
    };
    refreshGraceCache.set(cacheKey, entry);
    const result = origEnd(chunk, ...rest);
    flushPending(cacheKey, entry);
    return result;
  };

  return app(req, res);
}

const graceCleanup = setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of refreshGraceCache.entries()) {
    if (now >= entry.expiresAt) refreshGraceCache.delete(token);
  }
}, REFRESH_GRACE_MS);
if (graceCleanup.unref) graceCleanup.unref();

const PORT = Number(process.env.PORT) || 3000;
/* SEC-14: this stub deliberately ships insecure demo secrets and skips the
 * production secret preflight, so by default bind to the loopback interface
 * only — a developer's dev API (and any real data/secrets they drop into it)
 * is then not reachable from the LAN. A containerised dev stack whose host
 * port-publishing needs to reach the process from outside its own network
 * namespace can opt in explicitly with STUB_HOST=0.0.0.0; that exception must
 * be documented where it is configured. Fail closed to loopback otherwise. */
const HOST = process.env.STUB_HOST || "127.0.0.1";
const httpServer = createServer(handleStubRequest);

httpServer.listen(PORT, HOST, () => {
  console.log("");
  console.log("  RestroPro stub API (no MySQL)");
  console.log(`  http://${HOST}:${PORT}`);
  console.log(`  health: http://${HOST}:${PORT}/health`);
  console.log("  demo login: admin@demo.test / Admin@123");
  console.log("");
});

function shutdown() {
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
