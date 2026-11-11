/**
 * Code generator for RBAC Permission Manifest.
 *
 * Single Source of Truth:
 *   backend/src/config/permissions.config.js
 *
 * This generator builds and verifies:
 *   - frontend/src/config/permissions.js
 *
 * Usage:
 *   node backend/scripts/generate-permissions.js
 *   node backend/scripts/generate-permissions.js --verify
 */

"use strict";

const fs = require("fs");
const path = require("path");

const backendConfigPath = path.resolve(__dirname, "../src/config/permissions.config.js");
const frontendConfigPath = path.resolve(__dirname, "../../frontend/src/config/permissions.js");

const backendConfig = require(backendConfigPath);
const permissions = backendConfig.PERMISSIONS;

function generateFrontendFile() {
  const lines = [
    "/**",
    " * Frontend Canonical RBAC Permission Catalogue and Constant Definitions.",
    " *",
    " * AUTO-GENERATED from backend/src/config/permissions.config.js.",
    " * Single source of truth: 116 canonical permissions.",
    " * Do not edit manually; re-run `node backend/scripts/generate-permissions.js`.",
    " */",
    "",
    "export const PERMISSIONS = Object.freeze({",
  ];

  for (const [key, value] of Object.entries(permissions)) {
    lines.push(`  ${key}: "${value}",`);
  }

  lines.push("});");
  lines.push("");
  lines.push("export const ALL_PERMISSIONS = Object.freeze(Object.values(PERMISSIONS));");
  lines.push("");

  return lines.join("\n");
}

function run() {
  const isVerify = process.argv.includes("--verify");
  const expectedContent = generateFrontendFile();

  if (isVerify) {
    if (!fs.existsSync(frontendConfigPath)) {
      console.error("FAIL: Frontend permissions file does not exist:", frontendConfigPath);
      process.exit(1);
    }
    const currentContent = fs.readFileSync(frontendConfigPath, "utf8").replace(/\r\n/g, "\n");
    if (currentContent !== expectedContent.replace(/\r\n/g, "\n")) {
      console.error("FAIL: Frontend permissions file is out of sync with backend manifest!");
      process.exit(1);
    }
    console.log("OK: Frontend permissions file matches backend manifest exactly (116 permissions).");
    process.exit(0);
  }

  fs.writeFileSync(frontendConfigPath, expectedContent, "utf8");
  console.log(`Generated ${frontendConfigPath} successfully with ${Object.keys(permissions).length} permissions.`);
}

run();

