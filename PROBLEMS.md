# RestroPro POS â€” Master Problem List (audit 2026-11-06)

> Source: full-repo audit. Status key: `[ ]` todo Â· `[x]` fixed Â· `[-]` won't-fix / docs-only.
> Owner assignment is per-area so subagents can work in parallel without file conflicts.
> Rule: every fix must be verified with the checks named in its row. No secret values in this file.

---

## A. Deleted / Repo Hygiene â€” owner: Infra Agent

- [x] A1 `tools/` + `docs/` + `archive/` deleted on disk (tracked files `D` in git status: `tools/backup.sh`, `tools/offsite-sync.sh`, `tools/offsite-sync-live-check.sh`, `docs/planning/DEPLOYMENT.md`, 20+ docs, `archive/*.sql|zip`). Compose ops profile + preflight error links broken.
  Fix: `git restore tools docs archive`. Verify: `git status --short` shows zero deletions; `test -f tools/backup.sh docs/planning/DEPLOYMENT.md`.

- [x] A2 No root README. Fix: add root `README.md` (setup, ports, env, backup restore drill, `DEPLOYMENT.md` pointer, agent area map). Verify: file exists, links resolve.

- [x] A3 `.gitignore` has duplicate `db_data/` entry (harmless). Fix: dedupe. Verify: `grep -n db_data .gitignore`.

## B. Docker / Ports / Secrets Defaults â€” owner: Infra Agent

- [x] B1 DB password fallbacks `MYSQL_PASSWORD:-restropro`, `MYSQL_ROOT_PASSWORD:-restropro-root` â€” deploy that sets only `JWT_SECRET` gets known DB passwords. Fix: make them `:?`-required like `JWT_SECRET`. Update `.env.example`, `docker-compose.dev.yml`, backup service env. Verify: `docker compose config` fails without them, passes with them.

- [x] B2 All ports bound `0.0.0.0` (`mysql:3306`, `backend:3000`, `frontend:8080`). Fix: bind `127.0.0.1:` prefix in prod compose (keep dev override documented). Verify: `docker compose config`.

- [x] B3 Healthcheck password on argv (`mysqladmin ping -p$ROOT`) visible via `docker inspect`/`ps`. Fix: use env-based `MYSQL_PWD` or `healthcheck.sh`. Verify: compose renders.

- [x] B4 `rclone/rclone:latest` unpinned (supply-chain). Fix: pin `rclone/rclone:v1.68.2` (or latest stable at fix time). Verify: compose renders.

- [x] B5 Backup GPG trap: `tools/backup.sh` exits 1 if `BACKUP_GPG_RECIPIENT` set but `gpg` absent; `mysql:8.4` image has no gpg â†’ documented encrypted path fails. Fix: custom backup image with gnupg (or apt-install step) + compose points at it. Verify: `docker compose config`; container image builds only if docker available, else static check.

- [x] B6 `CREDENTIAL_ENCRYPTION_KEY` falls back to empty in compose but is required at app boot. Fix: align compose + `.env.example` (empty = boot fails with clear message is OK, but document). Verify: compose + example consistency.

- [x] B7 Frontend `Dockerfile` bakes prod defaults (`apirestroprosaas.uiflow.in`) â€” CI/CapRover build without args silently points at prod API. Fix: remove prod host defaults, require ARGs or default to empty + fail build. Verify: grep no `uiflow.in` in Dockerfile.

- [x] B8 CapRover `backend/captain-definition` is `node/22` but Dockerfile is `node:20-alpine`. Fix: align to Node 20 (both + CI matrix comment + `engines`). Verify: grep consistency.

- [x] B9 Frontend image runs as root (nginx default). Fix: document if kept (nginx requirement) or add non-root config. Verify: comment/config present.

## C. CI / CD â€” owner: Infra Agent

- [x] C1 No `permissions:` block (GITHUB_TOKEN gets default write). Fix: `permissions: contents: read` at workflow top. Verify: yaml parses.

- [x] C2 Actions pinned to majors (`@v4`), not SHAs. Fix: SHA-pin actions (keep readable comment with tag). Verify: grep no `@v`.

- [x] C3 No Dependabot / secret-scanning (CI only checks filenames). Fix: add `.github/dependabot.yml` + gitleaks step OR document why not. Verify: file exists.

## D. Nginx / Frontend Transport â€” owner: Frontend Agent

- [x] D1 No CSP / HSTS in `frontend/default.conf`. Fix: add `Content-Security-Policy` (tight: default-src 'self'; img https/data; connect-src self + backend + wss) + `Strict-Transport-Security` (only if TLS upstream documented) if not, add comment. Verify: nginx block has both headers.

- [x] D2 `socket.js: rejectUnauthorized:false` (TLS bypass). Fix: remove / set true. Verify: grep.

- [x] D3 `i18next` `debug:true` in `src/i18n.js`. Fix: false / env-gated. Verify: grep.

## E. Backend Auth / Cookies / CORS / Headers â€” owner: Backend Agent

- [x] E1 CORS always allows localhost:5173/3000 even in production (`app.js`). Fix: only allow in non-prod (`NODE_ENV !== production`). Verify: `npm run scan:routes` + grep.

- [x] E2 `trust proxy: 1` blindly (X-Forwarded-For spoofable without proxy). Fix: comment + env-gate (`TRUST_PROXY`) or set trust only if env set. Verify: grep.

- [x] E3 No CSP handling in backend either (only manual headers). Fix: add CSP header consistent with D1 (or document reverse-proxy ownership). Verify: header present in app.js.

## F. Backend Encryption â€” owner: Backend Security Agent (breaking allowed)

- [x] F1 AES-256-CBC **unauthenticated** (`src/utils/encryption.js` + `encryptCredentials.js`). Fix: migrate to AES-256-GCM with `iv:tag:cipher` format + fallback decrypt for legacy CBC (or fail-closed option). Must preserve existing data or provide re-encrypt path. Verify: `npm run test:security` + round-trip script test.

- [x] F2 `decrypt()` silently returns input on failure â€” masks tampering. Fix: throw on auth failure for GCM payloads (keep plaintext-compat only with explicit log + flag). Verify: test.

- [x] F3 `resolveKey()` accepts any 32-byte UTF-8, not just 64-hex. Fix: enforce 64-hex at runtime (preflight already does at boot; runtime should match). Verify: preflight + unit test.

## G. Backend Errors / Logging â€” owner: Backend Agent

- [x] G1 5xx `message` passes `err.message` verbatim to clients (`errors.js`) â€” SQL/driver leaks. Fix: sanitize (generic message for 500s, keep `code` + request-id). Verify: `scan:errors` + security test.

- [x] G2 Stray `console.log(tokenLastUpdated, today)` in `pos.service.js`. Fix: replace with `logger`. Verify: grep `console.log` in `src/`.

- [x] G3 `src/modules/` empty dir, `src/migrations/printer_configs.sql` orphan (never applied by runner). Fix: remove orphan OR move to `migrations/` with correct ordering; remove/document empty dir. Verify: `grep printer_configs` + migration status.

- [x] G4 3 TODOs in `auth.controller.js` (L1009 `isTrialPlan`, L1050 initial-creation event, L1097 downgrade case). Fix: resolve or document with issue link. Verify: grep TODO = 0 in `src/`.

- [x] G5 `mailTransport.js` ignores `secure`/TLS, no retries/queue. Fix: honor `secure`/TLS from config, add basic retry (1 retry + log). Verify: code review + grep.

- [x] G6 Raw-body webhook parse: malformed JSON silently becomes `{}` (`stripe/paystack` prefix handler). Fix: return 400 on parse error, don't silently swallow. Verify: test.

- [x] G7 In-memory rate limiters (global/tenant) not shared across instances. Fix: document + add Redis-ready interface comment (Redis dep itself optional â€” document path). Verify: comment present.

- [x] G8 Tenant rate limiter bucket: check for race / clock skew handling. Verify: code review.

## H. Backend Duplication / God Files â€” owner: Backend Agent (breaking allowed)

- [x] H1 Duplicate export `getPOSInitDataDB` defined twice in `pos.service.js` (L672 + L1424) â€” second silently wins. Fix: keep one, verify identical behavior, delete other. Verify: `npm test` + golden bills test.

- [x] H2 God files: `ai_tools (67KB)`, `sync (64KB)`, `guest_order (58KB)`, `gst (53KB)`, `auth.controller (45KB)`. Fix: extract sub-modules (e.g. `ai_tools/reports`, `sync/policies`) keeping public exports stable. Breaking changes OK but golden tests must pass. Verify: `npm test` + `lint`.

- [x] H3 `SlowBuffer` polyfill in `index.js` (Node 25 + `jsonwebtoken`). Fix: document Node support matrix + keep polyfill until dep upgrade (or upgrade `jsonwebtoken` dep chain). Verify: comment + version note.

- [x] H4 Missing migration number 026 (025â†’027 jump). Fix: document as intentional (don't renumber applied migrations) + fix `check-migration-order` if it assumes contiguity. Verify: `migrate:check`.

## I. Backend Validation Uniformity â€” owner: Backend Agent

- [x] I1 Legacy core routes mounted in `app.js` (auth/settings/customers/pos/kitchen/orders/invoices/dashboard/reports/qrmenu/feedback/superadmin/inventory/plans) lack `validate([...])` chains. Fix: add validation for top-5 riskiest (auth, pos checkout, orders, inventory, payments). Verify: grep `validate(` count increases; `npm test`.

## J. Frontend Dead Code / Typos / Hygiene â€” owner: Frontend Agent

- [x] J1 Typo `SuperAdminDashboadLayout` (filename + imports). Fix: rename file â†’ `SuperAdminDashboardLayout`, update imports. Verify: grep zero old name.

- [x] J2 Typo `planFeautures` â†’ `planFeatures` (keep backward alias if needed). Verify: grep.

- [x] J3 CSS var `--restro-bg-yellow:#a23ca6` (purple, misnamed). Fix: rename var + all usages. Verify: grep zero old name.

- [x] J4 `console.log` noise ~30 hits (POSPage, OrdersPage, CustomersPage, usePosQrOrders, SettingDetailsPage, MenuItemViewPage, FeedbackPage, ReservationPage, SuperAdmin*). Fix: remove / route through logger or delete. Verify: grep `console.log` in `src/`.

- [x] J5 `FIXME` in `SuperAdminTenantsPage.jsx:98` (â€œconvert to regular api call instead of swrâ€). Fix: convert or document. Verify: grep FIXME = 0.

- [x] J6 `appVersion` mismatch (`package.json 2.0.0` vs `config.jsx 2.1.0`), `subscriptionAmount=5` hardcoded. Fix: single source (`import.meta.env` or version file). Verify: grep.

- [x] J7 `js-cookie`, `jwt-decode`, `clsx` low-use â€” confirm needed; if unused remove from `package.json`. Verify: grep imports.

- [x] J8 `index.js` barrel in `src/` unused. Fix: delete or document. Verify: grep importers.

- [x] J9 `new String(user.scope).split(",")` crash-prone if scope missing (ScopeProtectedRoute). Fix: defensive parse with fallback. Verify: grep.

## K. Frontend Marketing / Pricing Dead Code â€” owner: Frontend Agent

- [x] K1 Marketing pages (`views/marketing/*`, `components/marketing/*`) never imported in `App.jsx`. Fix: either wire `/` to MarketingRouter or remove. (Repo is POS-first; recommend **remove** to shrink bundle â€” breaking allowed.) Must update sitemap/robots if removing. Verify: `npm run build` + grep.

- [x] K2 `SubscriptionDetails` + `PriceToggle/PriceCard/PricingPlans` not reachable from `App.jsx`. Fix: wire or remove. Verify: grep.

- [x] K3 `SubscriptionDetails` also in components â€” duplicate pricing vs `PricingPlans`. Fix: dedupe per K2. Verify: build.

## L. Frontend Deps / Build â€” owner: Frontend Agent (breaking allowed)

- [x] L1 `xlsx` from SheetJS CDN tarball (non-registry). Fix: `xlsx` from npm + update 2 dynamic-import sites. Verify: `npm run build` + `npm ls xlsx`.

- [x] L2 `moment@2.30.1` deprecated. Fix: migrate to `dayjs` (or `date-fns`), update imports. Verify: grep moment = 0 + build.

- [x] L3 Eager imports dilute lazy-area benefit (legacy pages eager in App.jsx). Fix: `React.lazy` top legacy pages (Dashboard/POS/Orders/Kitchen) behind Suspense. Verify: build chunk report.

- [x] L4 `react-router-dom@7` with `react@18` â€” confirm peer compat (currently works, document or pin). Verify: `npm ls`.

## M. Frontend API / Auth â€” owner: Frontend Agent

- [x] M1 Response interceptor in `ApiClient.js` commented out (401 refresh + 402 redirect dead). Fix: restore interceptor with queue + single-flight refresh OR delete dead code and keep `useAuth` poll (recommend restore â€” it was clearly intended). Verify: `api:check` + grep.

- [x] M2 PWA cache persists after logout (Workbox caches dashboard JSON 12â€“24h). Fix: evict `restropro-*` CacheStorage on logout + socket disconnect. Verify: grep `caches.delete` wired to logout.

- [x] M3 4 `dangerouslySetInnerHTML` sites (all i18n strings today). Fix: audit â€” if any tenant-editable, escape/sanitize or replace. Verify: list + code.

- [x] M4 `SubscriptionDetails` prop assumptions / `planFeatures` (J2) edge. Verify with J2.

## N. PWA / Static â€” owner: Frontend Agent

- [x] N1 Workbox `cacheableResponse [0,200]` caches opaque API GETs broadly. Fix: narrow to safe GETs (master data only), writes remain NetworkOnly. Verify: vite config review.

- [x] N2 No root `README` in frontend either (covered by A2).

---

## O. Wave 1–3 hardening — owner: Fix Agent (Wave 3 docs/CI) · status 2026-11-09

> Waves 1–2 fixes are implemented in the working tree (src changes by the
> Wave 1/2 agents). This section records them as `[x]` with the exact check
> that proves each one. Wave 3 (this agent) adds the two CI gates in
> `.github/workflows/ci.yml` (quality job) + this documentation. Sections
> A–N above are unchanged. `FEATURES.md` add-on counts (53) are unchanged.

- [x] O1 SSRF fail-closed (marketplace `httpRequest` rejects private/reserved
  addresses). Verify:
  `cd backend; node --test test/security/ssrf_tokenboard.test.js`.
- [x] O2 Token-board requires a display token (no `outletId`-only read).
  Verify: `node --test test/security/ssrf_tokenboard.test.js`
  (`token board requires a display token`).
- [x] O3 Legacy limiters replaced/swept (auth, 2FA, display reads rate-limited;
  two-factor mounted behind the auth limiter). Verify:
  `node --test test/security/auth_hardening.test.js` (`registry mounts
  two-factor behind the auth limiter`) + `node --test
  test/security/wave2_security_hardening.test.js` (`display reads carry
  Cache-Control no-store and are rate limited`).
- [x] O4 Refresh rotation strict (tombstones; replay of a superseded token
  revokes all sessions; stale `token_version` rejected; hashed halves).
  Needs migration `2026_11_07_001_auth_hardening.sql`
  (`refresh_token_tombstones`). Verify: `node --test
  test/security/auth_hardening.test.js` (`refresh rotates…`, `a superseded
  token replay revokes all sessions`, `a stale token_version cannot refresh`).
- [x] O5 2FA single-use challenges + 5-attempt lock + recovery-code
  `expires_at` enforcement. Needs `2026_11_07_001` (`two_factor_challenges`,
  recovery `expires_at` column). Verify: `node --test
  test/security/auth_hardening.test.js` (`a consumed 2FA challenge cannot be
  verified again`, `five failed second-factor attempts lock the principal`).
- [x] O6 Password-reset scoping (shared username needs a tenant hint; hinted
  reset joins `users` and scopes by tenant; token scrubbed from logs). Needs
  `2026_11_07_001` (`reset_password_tokens.tenant_id`). Verify:
  `node --test test/security/auth_hardening.test.js` (`password reset
  requires a tenant hint…`, `reset with a tenant hint…`, `logger scrubs the
  reset-password token`).
- [x] O7 Fail-closed auth (sign-in fails closed when the 2FA status lookup
  errors; 2FA enroll throws instead of storing a plaintext secret).
  Verify: `node --test test/security/auth_hardening.test.js` (`sign-in fails
  closed…`) + `node --test
  test/security/wave2_security_hardening.test.js` (`two-factor enroll
  throws…`).
- [x] O8 Add-on pricing from the server (addon prices not trusted from the
  client). Verify: `node --test test/security/money_invariants.test.js` +
  `npm test`.
- [x] O9 Coupon / deposit / cover wiring (checkout applies server-resolved
  coupon, deposits and covers). Verify: `node --test
  test/security/money_invariants.test.js` + `npm test`.
- [x] O10 Refund restores stock for partial refunds. Verify: `node --test
  test/security/money_invariants.test.js`.
- [x] O11 Tip validation (bounds + shape enforced server-side). Verify:
  `node --test test/security/money_invariants.test.js`.
- [x] O12 Variant binding (variant must belong to the item being ordered).
  Verify: `node --test test/security/money_invariants.test.js`.
- [x] O13 Offline wipe guard (client wipes offline outbox only after a
  successful acknowledgement). Verify: `cd frontend; npm run offline:check`
  + `npm run api:check`.
- [x] O14 IndexedDB eviction on logout (PWA/admin caches evicted with the
  session). Verify: `cd frontend; npm run api:check` + grep
  `logoutEviction` in `frontend/src/utils/logoutEviction.js`.
- [x] O15 Cash-only enforced server-side (payment method allowlist on the
  server, not the client). Verify: `node --test
  test/security/money_invariants.test.js`.
- [x] O16 MySQL pool default 20 (`DB_POOL_SIZE` default 20, bounded queue).
  Verify: `grep -n "connectionLimit" backend/src/config/mysql.db.js` (default
  20) + `docker compose config`.
- [x] O17 Tenant limiter sweep (legacy in-memory tenant limiter removed /
  replaced across mounted routes). Verify: `cd backend; npm run scan:tenant`
  + `npm run lint`.
- [x] O18 Encryption key domain separation (preflight rejects reusing the same
  key for `ENCRYPTION_KEY` and `CREDENTIAL_ENCRYPTION_KEY`, case-insensitive;
  `crypto.js` enforces 64-hex; GCM decrypt throws instead of echoing
  plaintext / AAD supported). Verify: `node --test
  test/security/wave2_security_hardening.test.js` (`preflight passes with two
  distinct keys`, `preflight rejects reusing the same key…`,
  `encryption decrypt throws on unrecognized formats…`) +
  `node --test test/security/deployment_secrets.test.js`.
- [x] O19 Gift-card PIN lockout (5 failures / 15 min, in-memory first; durable
  mirror columns via `2026_11_07_002_giftcard_attempts.sql`). Verify:
  `node --test test/security/wave2_security_hardening.test.js` (`gift-card
  PIN lockout engages after 5 failures`).
- [x] O20 Upload MIME sniffing (magic-byte check rejects spoofed images;
  preview renders only sniffed images inline). Verify: `node --test
  test/security/wave2_security_hardening.test.js` (`magic-byte sniff
  recognises PNG/JPEG/GIF/WebP/PDF`, `a mismatched declared MIME is
  rejected`, `uploadFile rejects a spoofed image upload…`).
- [x] O21 Display board `Cache-Control: no-store` on reads. Verify:
  `node --test test/security/wave2_security_hardening.test.js`
  (`display reads carry Cache-Control no-store and are rate limited`).
- [x] O22 B1/B2 single-source routes (accounting + payments read from
  `FEATURE_ROUTES`, no hardcoded shadow registrations). Verify: `cd
  frontend; node scripts/route-parity-check.cjs` — also wired into the CI
  quality job (Wave 3).
- [x] O23 XSS removal (`dangerouslySetInnerHTML` gone / tenant-editable
  strings escaped). Verify: `grep -rn "dangerouslySetInnerHTML"
  frontend/src` returns zero hits + `cd frontend; npm run build`.
- [x] O24 Delivery pick list (courier pick list served only to authorised
  couriers, scoped by tenant). Verify: `node --test
  test/security/authz.test.js` + `npm run scan:tenant`.
- [x] O25 Payout validation (aggregator payout amounts validated against
  expected-vs-actual, no negative/over payouts). Verify: `node --test
  test/security/authz.test.js` + `node --test
  test/security/money_invariants.test.js`.
- [x] O26 Job registry integrity (every `scheduler.register(` site listed in
  `backend/src/jobs/index.js`). Verify: `cd backend; node
  scripts/check-job-registry.js` + `node --test
  test/ops/job_registry.test.js` — script wired into the CI quality job
  (Wave 3).

### O27 — Wave 1–3 verification commands (run from the repo root)

```powershell
# backend
cd backend
npm run lint
npm run test:security
node --test test/security/auth_hardening.test.js
node --test test/security/ssrf_tokenboard.test.js
node --test test/security/wave2_security_hardening.test.js
node scripts/check-job-registry.js
npm test
npm run scan:tenant; npm run scan:sql; npm run scan:errors; npm run scan:inventory
npm run scan:routes
npm run migrate:check

# frontend
cd frontend
node scripts/route-parity-check.cjs
npm run api:check; npm run offline:check; npm run i18n:check
npm run cart:check; npm run guest:check
npm run build
npm run test:e2e   # playwright, chromium project; stub backend + vite dev server auto-start

# infra
docker compose config
git status --short
```

#### Final verification (Fix Agent AB Wave7, 2026-11-09, repo root battery)

| Check | Result |
| --- | --- |
| backend `npm run lint` (767 files) | PASS |
| backend `npm test` | PASS — 2146 pass / 0 fail / 1 skipped (2147 tests) |
| backend `npm run test:security` | PASS — 119/119 |
| backend `scan:tenant` (304 tables) | PASS — clean, no stale allowlist entries (17/17 authz+tenant+sql tests) |
| backend `scan:sql` (614 interpolations) | PASS — clean |
| backend `scan:errors` / `scan:inventory` / `scan:routes` | PASS — clean |
| backend `migrate:check` (43 migrations) | PASS |
| backend `check-job-registry` (14 jobs) | PASS |
| frontend `route:check` (117/117, 209 paths) | PASS |
| frontend `api:check` (423 files) | PASS |
| frontend `i18n:check` (7 locales, 0 missing) | PASS |
| frontend `cart:check` (10 groups) | PASS |
| frontend `offline:check` (8 groups) | PASS |
| frontend `guest:check` | PASS |
| frontend `npm run build` | PASS — 188 precache entries, 5244.36 KiB; dist total 5,500,400 B; largest chunks index-DO0i2D 565 kB, charts-BMVaO5N0 529.7 kB, sheets-CQn-L59z 438.9 kB |
| frontend `test:e2e` (playwright 1.64.1, chromium) | PASS — 5/5 (25.2s) |
| `docker compose config` (no env) | EXPECTED FAIL — `MYSQL_PASSWORD`/`MYSQL_ROOT_PASSWORD` are `:?`-required (B1); passes with env set |

> Stale-allowlist audit (Wave7): `_tenant_scan` stale check, `_sql_allowlist` gate,
> and `authz.test.js` stale-exception check all pass with no stale entries — no
> line-number fixes needed. No src-service files touched; nothing committed.

> Required migrations before refresh rotation / 2FA single-use / gift-card
> lockout take full effect: `backend/migrations/2026_11_07_001_auth_hardening.sql`
> and `2026_11_07_002_giftcard_attempts.sql` (see `README.md` § *Security
> hardening (Wave 1–3)* and `docs/planning/DEPLOYMENT.md` § 7).

---

## P. Wave 4–6 hardening — owner: Fix Agent Z Wave7 · status 2026-11-09

> Waves 4–6 are implemented in the working tree (src changes by the Wave 4–6
> agents). This section records them as `[x]` with the exact check that proves
> each one. Wave 7 (this agent) adds this documentation + the README breaking-
> change note, the DEPLOYMENT Redis/e2e steps, and verifies the CI gates in
> `.github/workflows/ci.yml` (quality job) are still wired. Sections A–O above
> are unchanged. `FEATURES.md` add-on counts (53) are unchanged.

- [x] P1 Redis multi-instance (opt-in). `REDIS_URL` enables three shared
  paths: tenant rate limiter (`INCR` + `PEXPIRE`, shared quota),
  `events.service` Redis pub/sub bridge, and the Socket.IO Redis adapter
  (`io.to(tenantId)` broadcast across replicas). The `redis` service is
  behind the `ops` compose profile (`redis:7-alpine`, loopback-only,
  healthchecked). When `REDIS_URL` is empty, the packages are missing, or
  Redis is unreachable, the API logs a warning and falls back to
  per-process behaviour (5 s connect timeout, never crashes boot).
  Verify: `grep -n "REDIS_URL" backend/.env.example docker-compose.yml`
  + `docker compose config`.
- [x] P2 Single-responsibility splits. `pos.service.js` now delegates to
  `backend/src/services/pos/pricing.js` (discount approval, payment-method
  resolution, id lists) and `backend/src/services/pos/init.js` (POS channels
  + till init payload); the frontend `index` bundle keeps vendor chunks
  (`charts`, `sheets`, `react`) split out instead of inline. Public exports
  are unchanged. Verify: `cd backend && npm test` (golden/parity suites
  pass) + `cd frontend && npm run build`.
- [x] P3 E2E suite 5/5 (Playwright, chromium). `frontend/e2e/smoke.spec.ts`
  (3 tests: sign-in, POS cash checkout + token print, one more flow) +
  `frontend/e2e/guest-offline.spec.ts` (2 tests: guest QR + offline) run
  against the stub backend + Vite dev server; PRs run them in the CI `e2e`
  job. Verify: `cd frontend && npm run test:e2e` (5 passed).
- [x] P4 Bundle main chunk 577 kB. After the chunk split the largest JS
  chunk (`assets/index-DO0i2D-K.js`) is 578,546 B (≈ 577 kB); `charts`
  (542,416 B) and `sheets` (449,410 B) ship as separate lazy chunks, so the
  initial POS page load no longer pays for reporting/exports code. Verify:
  `cd frontend && npm run build` + `Get-ChildItem dist/assets/*.js | Sort-Object
  Length -Descending` .
- [x] P5 Refresh single-flight (frontend). `refreshAccessToken()` in
  `frontend/src/controllers/auth.controller.js` (and the `ApiClient`
  interceptor via lazy import) funnels every caller through one shared
  promise: only one refresh `POST` is ever in flight globally, so concurrent
  401s (mount/focus/route-change triggers) cannot rotate the strict
  single-use refresh token twice and trigger the tombstone replay-revokes-
  all-sessions path. Verify: `cd frontend && npm run api:check` + grep
  `refreshInFlight` in `frontend/src/controllers/auth.controller.js`.
- [x] P6 POS `recipeItems` fix. Stock deduction no longer trusts client-
  supplied `recipeItems`: the server resolves recipes itself, so a cart that
  omits `recipeItems` still deducts stock, and client-supplied recipe data
  is ignored. The till init payload also strips `recipeItems`/`net_price`.
  Verify: `cd backend && node --test test/inventory/recipe_deduction.test.js`
  (3 pass) + `node --test test/platform/init_payload.test.js` + `npm test`.
- [x] P7 Contract MIME sniffing. Signed contract uploads decode the base64
  and sniff magic bytes via `file_manager.service` (`sniffMime` /
  `assertMimeMatchesSniff`): only real PDFs (`%PDF-`) are accepted, and the
  canonical sniffed type — not the client-declared claim — is stored, so a
  script/HTML blob declared as a PDF is rejected before it is ever served
  inline. Verify: `cd backend && npm run test:security` + grep
  `sniffMime` in `backend/src/services/contract.service.js`.
- [x] P8 Delivery validators. The public delivery write route
  (`POST /public/orders`) now has a dedicated `publicWriteLimiter` (and the
  public read route a `publicReadLimiter`) plus `validate([...])` chains for
  the address fields (`address_line1/2`, `city`, `pincode`, `notes`) that the
  guest pick-list forwards, matching the staff route's validators. Verify:
  `cd backend && npm run lint` + `node --test test/security/authz.test.js`
  (delivery pick-list scoping).
- [x] P9 Payout gross recompute is warn-only. `aggregator_payout.service`
  recomputes gross from `delivery_orders`/`invoices`/`order_items`
  (`computeGrossFromDeliveryOrders` / `compareGrossToDelivered`) and only
  logs a warning on mismatch — it does not throw — because refunds,
  cancellations and aggregator-baked fees can legitimately move the gross
  after delivery. The hard validation (expected-vs-actual, no negative/over
  payouts, `PAYOUT_INCONSISTENT`) is unchanged and still throws. Verify:
  `cd backend && node --test test/security/money_invariants.test.js` +
  `node --test test/security/authz.test.js`.

### P-series verification commands (run from the repo root)

```powershell
# backend
cd backend
npm run lint
npm run test:security
node --test test/inventory/recipe_deduction.test.js
node --test test/platform/init_payload.test.js
node scripts/check-job-registry.js
npm test
npm run scan:tenant; npm run scan:sql; npm run scan:errors; npm run scan:inventory
npm run migrate:check

# frontend
cd frontend
npm run route:check            # FEATURE_ROUTES vs App.jsx parity (CI gate)
npm run api:check; npm run offline:check; npm run i18n:check
npm run build                  # main chunk ≈ 577 kB (charts/sheets split out)
npm run test:e2e               # 5/5

# infra
docker compose config
docker compose --profile ops up -d redis
docker compose exec redis redis-cli ping   # PONG
git status --short
```

> No new migrations in Waves 4–6. The two Wave 1–3 migrations
> (`2026_11_07_001_auth_hardening.sql`,
> `2026_11_07_002_giftcard_attempts.sql`) remain required — see
> `README.md` § *Security hardening (Wave 1–3)* and
> `docs/planning/DEPLOYMENT.md` § 7 and § 8.

---

## Q. Wave 7–8 hardening — owner: Fix Agent AI Wave9 · status 2026-11-09

> Waves 7–8 are implemented in the working tree (kitchen/print hardening +
> remaining pure splits + inventory dialog extractions by the Wave 7–8
> agents). This section records them as `[x]` with the exact check that proves
> each one. Wave 9 (this agent) adds this documentation, the README final
> counts, the DEPLOYMENT final upgrade steps, and `CHANGELOG.md`. Sections
> A–P above are unchanged. `FEATURES.md` add-on counts (53) are unchanged.
> No new migrations ship in Waves 7–8: the two Wave 1–3 migrations
> (`2026_11_07_001_auth_hardening.sql`,
> `2026_11_07_002_giftcard_attempts.sql`) remain required — see
> `docs/planning/DEPLOYMENT.md` § 9.

- [x] Q1 KOT fire idempotency. `fireOrderToKitchen` locks the order row
  (`SELECT ... FOR UPDATE`) inside the transaction and treats every
  `(order_item, station)` pair that already has a live batch (status not
  `cancelled`/`recalled`) as `already_fired`: a fully-already-fired fire
  replays the existing tickets with `replayed: true` (`200`, no audit
  write, no new batches, no new print jobs), a partially-fired fire only
  creates the fresh pairs. Recalled tickets are intentionally re-fireable.
  The controller accepts the key via `Idempotency-Key` header (wins) or
  `client_request_id` / `idempotency_key` body fallback (`readIdempotencyKey`,
  truncated to 191 chars) and echoes it as `client_request_id`. Recall is
  atomic: `recalled_by` / `recall_reason` are written in the same
  transaction as the status flip (no post-commit pooled query).
  Verify: `cd backend && node --test test/kitchen/kot_fire_idempotency.test.js`
  (`double-fire replays the existing ticket`, `idempotency key is accepted
  and echoed`, `recalled_by / recall_reason are written in the same
  transaction`).
- [x] Q2 Print idempotency + claim races. `pickBrowserJobs` runs the
  `SELECT ... FOR UPDATE` and the claiming `UPDATE` (guarded on
  `status = 'queued'`) in one transaction so two polling browsers cannot
  claim the same job. `completePrintJob` / `completeBrowserJob` lock the
  row with `SELECT ... FOR UPDATE` and never flip a `completed` job back
  to `queued`/`failed` (terminal no-op; the `UPDATE` is additionally
  guarded with `status <> 'completed'`). `retryPrintJob` now requires a
  reason (`RETRY_REASON_REQUIRED`, max 500 chars), is permission-gated in
  the controller (`orders.reprint` or `kitchen.print.manage`, admin
  bypass), locks the row with `FOR UPDATE`, cannot resurrect a
  `completed`/`cancelled` job (`PRINT_JOB_NOT_RETRYABLE`), and caps the
  lifetime budget at `MAX_TOTAL_ATTEMPTS = 10` (`PRINT_JOB_RETRY_LIMIT`).
  Verify: `cd backend && node --test test/kitchen/print_security.test.js`
  (`pickBrowserJobs claims rows under FOR UPDATE`,
  `completePrintJob never flips a completed job back to queued`,
  `retryPrintJob requires a reason / caps the attempt budget /
  cannot resurrect a completed job`).
- [x] Q3 ESC-POS injection stripped end to end. `escpos.service` sanitises
  every user string before it reaches the printer (`sanitizePrintText`:
  CRLF/CR → LF, TAB → space, ESC/GS/FS/NUL/CAN/FF/DEL + C1 controls
  removed; `encodeText`, `EscposBuilder.text/row` and `Divider` all go
  through it, and the divider char falls back to `-`). The formatter
  (`print_formatter.service`) sanitises titles, variants, add-ons, notes,
  tax lines, store/payment/QR fields, customer/table/cashier/outlet names
  via `sanitizePrintText` / `sanitizePrintTextMultiline`, cleans every
  receipt/KOT line/row/divider, and sanitises `resolveTemplate` output.
  Printable (including non-ASCII code-page) glyphs survive. Verify:
  `cd backend && node --test test/kitchen/print_security.test.js`
  (`escpos text() strips ESC and GS`, `formatter strips controls from
  titles/notes/customer/table`, `formatter keeps clean printable output
  unchanged`) + `node --test test/kitchen/print_formatter.test.js
  test/kitchen/print-template.test.js test/kitchen/escpos.test.js`.
- [x] Q4 Prep-stage idempotent seed. `seedBatchStages` checks
  `kot_item_stages` for an existing row per `batch_item_id` before
  inserting, so a retried fire or a duplicate seed call never creates a
  second stage-row set for the same ticket item. Verify:
  `cd backend && node --test test/kitchen/prep_stages.test.js` +
  `node --test test/kitchen/kot_fire_idempotency.test.js` + grep
  `Idempotency: a retried fire` in `backend/src/services/prep_stage.service.js`.
- [x] Q5 Print-template allowlist. `template_format` is allowlisted to
  `["text", "html", "json"]` (anything else falls back to `"text"`) in
  both `createTemplate` and `updateTemplate`; `document_type` was already
  allowlisted (`INVALID_DOCUMENT_TYPE`). Verify:
  `cd backend && node --test test/kitchen/print-template.test.js` + grep
  `template_format.*text.*html.*json` in
  `backend/src/services/print_template.service.js`.
- [x] Q6 Kitchen in-flight guard (frontend). `KitchenPage.jsx` tracks
  in-flight ticket/bulk actions in `pendingRef` (`${ticket.id}:${status}`,
  `${ticket.id}:recall`, `bulk:${action}`): a second click for the same
  ticket+status (or the same bulk action) returns immediately, action
  buttons are `disabled` while in flight, and the ref is always cleared
  in `finally`. Verify: `cd frontend && npm run build` + grep `pendingRef`
  in `frontend/src/views/KitchenPage.jsx`.
- [x] Q7 Remaining splits (facade pattern). Pure helpers moved to
  `backend/src/services/kot/pure.js`, `print_job/pure.js` and
  `prep_stage/pure.js`, completing the Wave 8 facade set alongside
  `central_kitchen`, `chart_of_accounts`, `reservation_v2`, `integration`,
  `aggregator`, `ai_provider` and `security_anomaly` (each facade re-exports
  the pure module and keeps an identical export surface). Verify:
  `cd backend && node --test test/platform/wave8_pure.test.js`
  (`every Wave 8 facade keeps its export surface`, `pure helpers preserve
  their behaviour after the split`) + `npm test` + `npm run lint`.
- [x] Q8 Inventory dialogs (presentational extracts). `InventoryPage.jsx`
  (699 lines) now renders five extracted dialog components that keep the
  original imperative `document.getElementById(...).showModal()` ids and
  leave all state/handlers in the parent: the Wave 7–8 additions
  `frontend/src/views/features/inventory/BulkInventoryDialog.jsx`
  (`modal-bulk-inventory`, price/stock modes, preview + apply via props)
  and `DeleteInventoryDialog.jsx` (`modal-delete-inventory-item`,
  confirmation via props), plus `AddInventoryItemDialog`,
  `UpdateInventoryItemDialog` and `AddStockMovementDialog` — 5/5 dialogs
  extracted. Verify: `cd frontend && npm run build` + grep
  `BulkInventoryDialog|DeleteInventoryDialog` in
  `frontend/src/views/InventoryPage.jsx`.

### Q-series verification commands (run from the repo root)

```powershell
# backend
cd backend
npm run lint
npm run test:security
node --test test/kitchen/kot_fire_idempotency.test.js
node --test test/kitchen/print_security.test.js
node --test test/platform/wave8_pure.test.js
node --test test/kitchen/prep_stages.test.js
node --test test/kitchen/print-template.test.js
node --test test/kitchen/print_formatter.test.js
node --test test/kitchen/escpos.test.js
npm test
npm run scan:tenant; npm run scan:sql; npm run scan:errors; npm run scan:inventory
npm run migrate:check

# frontend
cd frontend
npm run route:check
npm run build
npm run test:e2e               # 5/5

# infra
docker compose config
docker compose --profile ops up -d redis
docker compose exec redis redis-cli ping   # PONG
git status --short
```

#### Final verification (Fix Agent AI Wave9, 2026-11-09)

| Check | Result |
| --- | --- |
| backend `npm run lint` (786 files) | PASS |
| backend `npm test` | PASS — 2205 pass / 0 fail / 1 skipped (2206 tests) |
| backend `npm run test:security` | PASS — 119/119 |
| Wave 7–8 kitchen/print/pure (`kot_fire_idempotency` 3 + `print_security` 15 + `wave8_pure` 8) | PASS — 26/26 |
| frontend `route:check` (117/117, 209 paths) | PASS |
| frontend `test:e2e` (playwright, chromium) | PASS — 5/5 |
| `docker compose config` (no env) | EXPECTED FAIL — `MYSQL_PASSWORD`/`MYSQL_ROOT_PASSWORD` are `:?`-required (B1); passes with env set |

> No new migrations in Waves 7–8. The two Wave 1–3 migrations
> (`2026_11_07_001_auth_hardening.sql`,
> `2026_11_07_002_giftcard_attempts.sql`) remain required, and `REDIS_URL`
> stays opt-in (empty = single-process fallback) — see
> `docs/planning/DEPLOYMENT.md` § 9. Nothing committed by Wave 9.

---

## Suggested verification commands (per area)

```powershell
# backend
npm run lint
npm run test:security
npm run test          # node --test "test/**/*.test.js"
npm run scan:tenant; npm run scan:sql; npm run scan:errors; npm run scan:inventory
npm run migrate:check

# frontend
npm run api:check
npm run i18n:check
npm run cart:check; npm run offline:check; npm run guest:check
npm run build

# infra
docker compose config
git status --short
```

## Commit plan (per-area)

1. `infra: restore tools/docs, harden compose, pin rclone, CI permissions + README`
2. `backend: GCM encryption, sanitize 500s, CORS prod, remove duplicate export + logs, validation`
3. `frontend: typo/dead-code/deps bundle (xlsx, dayjs), lazy routes, auth interceptor, PWA evict, CSP`
4. `docs: PROBLEMS.md status update + report`
