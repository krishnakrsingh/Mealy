#!/usr/bin/env node
/**
 * Deployment secret preflight.
 *
 *   npm run preflight
 *
 * Exits non-zero when JWT_SECRET or ENCRYPTION_KEY is missing, a placeholder,
 * too short or the wrong shape. Run it in the deploy pipeline before `up`, and
 * let `index.js` enforce the same rule at boot.
 */

"use strict";

const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const { checkSecrets } = require("../src/config/preflight");

const result = checkSecrets(process.env);

if (!result.ok) {
  console.error("");
  console.error("Refusing to deploy: insecure secret configuration.");
  console.error("");
  for (const message of result.errors) console.error(`  - ${message}`);
  console.error("");
  console.error("See DEPLOYMENT.md for how to generate and set the secrets.");
  console.error("");
  process.exit(1);
}

console.log("Deployment secrets OK (JWT_SECRET and ENCRYPTION_KEY).");
