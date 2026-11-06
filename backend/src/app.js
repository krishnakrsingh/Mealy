require("dotenv").config({});

const express = require("express");
const i18n = require("i18n");
const { rateLimit } = require("express-rate-limit");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const userAgent = require("express-useragent");
const { CONFIG, LANGUAGES } = require("./config");
const fileUpload = require("express-fileupload");
const path = require("path");
const crypto = require("crypto");

const { errorHandler } = require("./utils/errors");
const { requestContext } = require("./utils/requestContext");
const { requestLogger } = require("./middlewares/request_logger.middleware");
const { metricsMiddleware } = require("./services/ops.service");
const { issueCsrfToken, csrfProtection } = require("./middlewares/csrf.middleware");

// routes import
const authRoutes = require("./routes/auth.routes");
const settingsRoutes = require("./routes/settings.routes");
const customerRoutes = require("./routes/customer.routes");
const reservationRoutes = require("./routes/reservation.routes");
const userRoutes = require("./routes/user.routes");
const menuItemRoutes = require("./routes/menu_item.routes");
const posRoutes = require("./routes/pos.routes");
const kitchenRoutes = require("./routes/kitchen.routes");
const ordersRoutes = require("./routes/orders.routes");
const invoiceRoutes = require("./routes/invoice.routes");
const dashboardRoutes = require("./routes/dashboard.routes");
const reportsRoutes = require("./routes/reports.routes");
const qrMenuRoutes = require("./routes/qrmenu.routes");
const feedbackRoutes = require("./routes/feedback.routes");
const superAdminRoutes = require("./routes/superadmin.routes");
const inventoryRoutes = require("./routes/inventory.routes");
const planRoutes = require("./routes/plans.routes");

// --- Feature routers -------------------------------------------------------
// Registered through the lazy registry so a router that has not been written
// yet never prevents the API from booting. See src/routes/registry.js.
const featureRoutes = require("./routes/registry");
// routes import

const app = express();

/**
 * Middlewares
 * */

// Global limiter. Previously `express-rate-limit` was imported but never applied
// (`app.use(limiter)` was commented out), leaving auth and public guest
// endpoints completely unthrottled.
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === "/" || req.path === "/health",
  message: { success: false, code: "RATE_LIMITED", message: "Too many requests, please slow down" },
});

// Stricter limiter for unauthenticated / credential-bearing endpoints.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    success: false,
    code: "AUTH_RATE_LIMITED",
    message: "Too many attempts, please try again later",
  },
});

// Stricter limiter for public guest-facing endpoints (QR menu, order placement).
const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "PUBLIC_RATE_LIMITED",
    message: "Too many requests, please slow down",
  },
});

// Localhost origins are only trusted in non-production. In production the
// API sits behind the frontend nginx, so localhost CORS entries would be
// dead weight and a confusion risk.
const isProduction = process.env.NODE_ENV === "production";
const corsWhitelist = [
  CONFIG.FRONTEND_DOMAIN,
  ...(isProduction
    ? []
    : [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
      ]),
].filter(Boolean);

const corsOptions = {
  credentials: true,
  origin: function (origin, callback) {
    if (corsWhitelist.indexOf(origin) !== -1 || !origin) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
};

i18n.configure({
  locales: LANGUAGES,
  directory: path.join(__dirname, "../translations", "locales"),
  defaultLocale: "en",
  cookie: "lang",
  queryParameter: "lang",
});

/**
 * Resolve Express `trust proxy` from TRUST_PROXY.
 * X-Forwarded-For is only trustworthy when the API sits behind a reverse
 * proxy, so the default trusts exactly one hop. Set TRUST_PROXY=false (or
 * 0) to disable, a number for N hops, or an IP/CIDR allowlist when the
 * proxy topology requires it.
 */
function parseTrustProxy(value) {
  if (value === undefined || value === null || value === "") return 1;
  const v = String(value).trim().toLowerCase();
  if (v === "false" || v === "0" || v === "no" || v === "off") return false;
  if (v === "true") return 1;
  if (/^\d+$/.test(v)) return Number(v);
  return value;
}

app.set("trust proxy", parseTrustProxy(process.env.TRUST_PROXY));
app.disable("x-powered-by");

app.use(cors(corsOptions));
app.use(cookieParser());
app.use(i18n.init);
app.use(userAgent.express());
app.use(requestContext);

// Security headers.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  // Content-Security-Policy: the API is JSON-only; the SPA is served by the
  // frontend nginx (which owns its own CSP). This pins the API origin to
  // nothing renderable so a reflected/stored XSS payload can never execute
  // here. It does not affect fetch/XHR clients.
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; navigate-to 'none'"
  );
  if (process.env.NODE_ENV === "production") {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains; preload"
    );
  }
  next();
});

// Stripe and Paystack webhooks need the raw body — mounted before express.json().
// The raw bytes are kept on `req.rawBody` and the parsed body is still available
// as `req.body` so the controllers can read both.
const rawBodyParser = (req, res, next) => {
  express.raw({ type: "*/*" })(req, res, (err) => {
    if (err) return next(err);
    req.rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    try {
      req.body = req.rawBody.length ? JSON.parse(req.rawBody.toString("utf8")) : {};
    } catch (e) {
      // Malformed JSON on the raw-body webhook paths must be a 400, not a
      // silent {} that would let signature checks run over garbage.
      return res.status(400).json({
        success: false,
        code: "INVALID_JSON",
        message: "Request body is not valid JSON",
      });
    }
    return next();
  });
};

app.use("/api/v1/auth/stripe-webhook", rawBodyParser);
app.use("/api/v1/auth/paystack-webhook", rawBodyParser);
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));

app.use(
  fileUpload({
    preserveExtension: true,
    safeFileNames: true,
    useTempFiles: true,
    tempFileDir: path.join(__dirname, "../tmp"),
  })
);
app.use("/public", express.static(path.join(__dirname, "../public")));
app.use(requestLogger);
app.use(metricsMiddleware);
app.use(globalLimiter);

/* CSRF double-submit. Mounted before every API route: any request that
   rides on an ambient staff cookie must prove it read the matching token. */
app.use("/api/v1", csrfProtection);

/* Hands the SPA its CSRF token. Anonymous callers may fetch one; issuing a
   token confers no authority. */
app.get("/api/v1/auth/csrf", issueCsrfToken);

/**
 * Middlewares
 * */

// Health / readiness — used by the container orchestrator and the ops page.
const { queryOne } = require("./db/pool");
const migrate = require("./db/migrate");
const scheduler = require("./jobs/scheduler");

app.get("/health", (req, res) => {
  res.json({
    success: true,
    service: "restropro-api",
    uptime_seconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Readiness — the orchestrator must not route traffic before dependencies are
 * green. Fails with 503 when the DB is unreachable or a migration is pending.
 */
app.get("/ready", async (req, res) => {
  const checks = {};

  /* --- database ----------------------------------------------------------- */
  const start = Date.now();
  try {
    await queryOne("SELECT 1 AS ok");
    checks.database = { ok: true, latencyMs: Date.now() - start };
  } catch {
    checks.database = { ok: false, latencyMs: Date.now() - start };
  }

  /* --- migrations ---------------------------------------------------------- */
  try {
    const status = await migrate.status();
    checks.migrations = {
      ok: status.pending.length === 0,
      appliedCount: status.applied.length,
      pendingCount: status.pending.length,
      pending: status.pending,
    };
  } catch {
    checks.migrations = {
      ok: false,
      appliedCount: null,
      pendingCount: null,
      pending: [],
      error: "status unavailable",
    };
  }

  /* --- scheduler (warning level) ------------------------------------------ */
  try {
    checks.scheduler = {
      ok: true,
      watchdogAlerts:
        typeof scheduler.getWatchdogAlerts === "function" ? scheduler.getWatchdogAlerts() : [],
    };
  } catch {
    checks.scheduler = { ok: true, watchdogAlerts: [] };
  }

  const ready = checks.database.ok && checks.migrations.ok;
  return res.status(ready ? 200 : 503).json({
    success: ready,
    code: ready ? "READY" : "NOT_READY",
    checks,
    timestamp: new Date().toISOString(),
  });
});

// routes
app.use("/api/v1/auth", authLimiter, authRoutes);
app.use("/api/v1/settings", settingsRoutes);
app.use("/api/v1/customers", customerRoutes);
app.use("/api/v1/reservations", reservationRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/menu-items", menuItemRoutes);
app.use("/api/v1/pos", posRoutes);
app.use("/api/v1/kitchen", kitchenRoutes);
app.use("/api/v1/orders", ordersRoutes);
app.use("/api/v1/invoices", invoiceRoutes);
app.use("/api/v1/dashboard", dashboardRoutes);
app.use("/api/v1/reports", reportsRoutes);
app.use("/api/v1/qrmenu", publicLimiter, qrMenuRoutes);
app.use("/api/v1/feedback", feedbackRoutes);
app.use("/api/v1/superadmin", superAdminRoutes);
app.use("/api/v1/inventory", inventoryRoutes);
app.use("/api/v1/plans", planRoutes);

// Feature routers (core platform, guest, billing, kitchen, inventory,
// workforce, dining, notifications, ops). Routers that are not implemented
// yet are skipped instead of breaking the boot.
featureRoutes.mountFeatureRoutes(app, { publicLimiter, authLimiter, logger: console });
// routes

app.get("/", (req, res) => {
  res.json({
    service: "RestroPro API",
    version: "2.0.0",
    docs: "/api/v1",
    health: "/health",
    ready: "/ready",
  });
});

// 404 for unmatched API routes (must come after all routes, before the error handler).
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    code: "NOT_FOUND",
    message: `Route ${req.method} ${req.originalUrl} not found`,
  });
});

// Centralised error handler — must be last.
app.use(errorHandler());

// Express 4 does not catch rejected promises from async route handlers, so a
// single `throw new AppError(...)` inside an async handler would crash the
// process instead of producing a 4xx response. Wrap every handler so every
// rejection is forwarded to the error handler above.
// MUST run after all routes are mounted.
const { makeAsyncSafe } = require("./utils/asyncSafe");
makeAsyncSafe(app);

module.exports = app;
