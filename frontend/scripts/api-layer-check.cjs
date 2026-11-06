/**
 * API-layer gate (node, no deps).
 *
 * Fails when:
 *   1. a view/component/helper/context file (outside the allowed API modules)
 *      mentions ApiClient / axios / fetch( outside comments,
 *   2. any file other than helpers/ApiClient.js imports axios or calls
 *      axios.create (a second HTTP client),
 *   3. any src file calls fetch( directly.
 *
 * Allowed to import the shared client:
 *   - src/helpers/ApiClient.js (the sole axios.create)
 *   - src/controllers/*.js
 *   - src/views/features api modules (api.js, guestApi.js, kitchenApi.js)
 *   - src/infrastructure/offline/syncClient.js
 *
 * Run: node scripts/api-layer-check.cjs
 */
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");

function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1 ");
}

function isAllowedApiModule(rel) {
  if (rel === "helpers/ApiClient.js") return true;
  if (/^controllers\/[^/]+\.js$/.test(rel)) return true;
  if (/^views\/features\/[^/]+\/(api|guestApi|kitchenApi)\.js$/.test(rel)) return true;
  if (/^infrastructure\/offline\/syncClient\.js$/.test(rel)) return true;
  return false;
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = walk(SRC, []);
const violations = [];

for (const file of files) {
  const rel = path.relative(SRC, file).replace(/\\/g, "/");
  const raw = fs.readFileSync(file, "utf8");
  const code = stripComments(raw);
  const lineOf = (needleIdx) => raw.slice(0, needleIdx).split("\n").length;

  // axios import / second client anywhere except the shared client module
  if (rel !== "helpers/ApiClient.js") {
    const axiosImport = code.search(/from\s+["']axios["']|require\(["']axios["']\)/);
    if (axiosImport >= 0) violations.push(`${rel}:${lineOf(axiosImport)} raw axios import (single client is helpers/ApiClient.js)`);
    const createIdx = code.search(/axios\.create\s*\(/);
    if (createIdx >= 0) violations.push(`${rel}:${lineOf(createIdx)} second axios client (axios.create)`);
  } else {
    const createIdx = code.search(/axios\.create\s*\(/);
    if (createIdx < 0) violations.push(`${rel} shared client must create the sole axios instance`);
  }

  // raw fetch anywhere in src
  const fetchIdx = code.search(/\bfetch\s*\(/);
  if (fetchIdx >= 0) violations.push(`${rel}:${lineOf(fetchIdx)} direct fetch() (use helpers/ApiClient)`);

  // ApiClient/axios usage outside allowed API modules
  if (!isAllowedApiModule(rel)) {
    const usage = code.search(/\bApiClient\b|\bapiClient\b|\baxios\b/);
    if (usage >= 0) violations.push(`${rel}:${lineOf(usage)} ApiClient/axios outside an API module (route through controllers/ or feature api.js)`);
  }
}

if (violations.length) {
  console.error("API layer check FAILED:\n" + violations.map((v) => "  - " + v).join("\n"));
  process.exit(1);
}
console.log(`API layer check passed (${files.length} src files scanned, single client: helpers/ApiClient.js).`);
