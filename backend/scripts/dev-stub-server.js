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
install(stub);

const app = require("../src/app");
const { createServer } = require("http");

const PORT = Number(process.env.PORT) || 3000;
const httpServer = createServer(app);

httpServer.listen(PORT, () => {
  console.log("");
  console.log("  RestroPro stub API (no MySQL)");
  console.log(`  http://localhost:${PORT}`);
  console.log(`  health: http://localhost:${PORT}/health`);
  console.log("  demo login: admin@demo.test / Admin@123");
  console.log("");
});

function shutdown() {
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
