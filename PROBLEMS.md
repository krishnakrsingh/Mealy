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
