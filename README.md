# RestroPro POS

Multi-tenant QR restaurant POS: one Node/Express API (`backend/`), one Vite
React app (`frontend/`), MySQL 8.4. Run it either through Docker Compose
(whole stack) or the dev override (stub backend + HMR frontend, no database).

> This README covers local setup only. Production deployment, secret
> rotation, backups/PITR, and the restore drill live in
> [docs/planning/DEPLOYMENT.md](docs/planning/DEPLOYMENT.md).

## Quick start

```bash
cp .env.example .env   # then fill in every REQUIRED value (see below)
docker compose up --build
```

- Frontend: http://localhost:8080
- API: http://localhost:3000  (`/health` liveness, `/ready` DB + migrations)
- MySQL: `localhost:3306`

All three ports bind `127.0.0.1` only. To expose them beyond the host, put a
reverse proxy / firewall in front (and change the port specs in
`docker-compose.yml` deliberately — never by dropping the prefix
accidentally).

Dev override (no MySQL — in-memory stub backend + Vite HMR, UI on `:5173`):

```bash
docker compose -f docker-compose.dev.yml up --build
```

The dev file binds `0.0.0.0` on purpose so HMR works on the LAN; do not use
it on a shared or production host.

## Environment

Copy `.env.example` to `.env`. Every value marked REQUIRED has no fallback —
compose refuses to render the stack without it, and the API refuses to boot
without a real secret. Generate with `openssl rand -hex 32` (or
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).

| Variable | Required | Purpose |
| --- | --- | --- |
| `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD` | yes | Database passwords |
| `JWT_SECRET` | yes | Signs access / refresh / 2FA tokens |
| `ENCRYPTION_KEY` | yes | 64 hex chars; encrypts identifiers |
| `CREDENTIAL_ENCRYPTION_KEY` | yes (when gateway used) | 64 hex chars, must differ from `ENCRYPTION_KEY` |
| `FRONTEND_DOMAIN` | set to your origin | CORS + cookies |
| `VITE_BACKEND` | yes (build time) | Frontend build fails if empty — no prod defaults baked in |

Non-Docker runs read `backend/.env` (see `backend/.env.example`); check with
`cd backend && npm run preflight` before starting.

## Backup and restore drill

Nightly logical dumps (opt-in):

```bash
docker compose --profile ops up -d backup
```

Dumps land in `./backups/`. Set `BACKUP_GPG_RECIPIENT` + `backup-offsite.env`
to encrypt and push only `*.gpg` artefacts via `offsite-sync`
(see `docs/planning/DEPLOYMENT.md` §6). Run the restore drill at least
quarterly: load the newest dump into an empty database and reconcile the
money columns (`orders`/`invoices`/`payments` counts and sums) between
source and restore. The full drill script is in `DEPLOYMENT.md`.

## Repo area map

| Path | What |
| --- | --- |
| `backend/` | API (Node/Express), migrations, preflight checks |
| `frontend/` | Vite/React SPA, nginx image |
| `tools/` | `backup.sh`, `offsite-sync.sh`, backup Dockerfile |
| `docs/planning/DEPLOYMENT.md` | Deployment, secrets, backup/restore |
| `docker-compose.yml` | Production stack (loopback-only, required secrets) |
| `docker-compose.dev.yml` | Dev override (stub + HMR, no DB) |
| `PROBLEMS.md` | Master audit checklist — agent area ownership + status; the source of truth for what is fixed and what remains |
| `docs/TESTING_STRATEGY.md` | Gate suite, role matrix, manual/true-UI coverage map and honest gaps |
| `docs/RECOVERY_TRACKER.md` | Verified gate results and defect ledger pointer |
| `docs/BUG_TRACKER.md` | Every defect found during testing, its root cause and verification |
| `docs/UI_*_RESULTS.md` | Step-by-step click/typing walkthroughs with screenshots per role |
| `.github/workflows/ci.yml` | CI (read-only token, SHA-pinned actions) |

Active engineering tasks and agent ownership live in
[PROBLEMS.md](PROBLEMS.md) — start there before picking up a fix.

## Features (all enabled by default)

Every feature area beyond the always-mounted core spine **sell →
kitchen → bill → report** is an add-on gated by the `LAUNCH_FEATURES`
environment variable (`backend/src/config/features.js`). All 53 add-ons ship
**enabled by default**: when `LAUNCH_FEATURES` is unset or empty every add-on
mounts, exactly as with `LAUNCH_FEATURES=all`. The full catalogue — key,
registry path, frontend area, DB/migration, opt-out and attack-surface notes —
is in [FEATURES.md](FEATURES.md).

| `LAUNCH_FEATURES` value | Effect |
| --- | --- |
| unset / empty / `all` (default) | All 53 add-ons mounted |
| `guest,kiosk,…` | Only the named add-ons |
| `none` / `spine` | Core spine only (opt-out) |

Set it in `.env` (Docker Compose) or `backend/.env` (non-Docker). See
`.env.example` / `backend/.env.example` for the template entry.

## Security hardening (Wave 1–3)

Waves 1–3 close the remaining auth, money-path and upload holes found in the
audit (details in [PROBLEMS.md](PROBLEMS.md) § O). Some fixes are
**breaking** — read this before upgrading:

- **Encryption-key distinctness (breaking).** `ENCRYPTION_KEY` and
  `CREDENTIAL_ENCRYPTION_KEY` must now be **different** 64-hex values;
  preflight refuses reuse (case-insensitive). Rotate the reused one and
  re-encrypt (see [docs/planning/DEPLOYMENT.md](docs/planning/DEPLOYMENT.md) § 7).
- **Refresh rotation is strict (breaking).** Every refresh supersedes the
  old token (`refresh_token_tombstones`). Replaying a rotated token revokes
  **all** of that user's sessions. Clients that cached an old refresh token
  must sign in again. Requires migration
  `backend/migrations/2026_11_07_001_auth_hardening.sql` (tables
  `refresh_token_tombstones`, `two_factor_challenges`, plus
  `reset_password_tokens.tenant_id` and recovery-code `expires_at`).
- **2FA legacy fallback / fail-closed.** 2FA challenges are now single-use
  with a 5-attempt lock; a failing 2FA status lookup fails **closed** (sign-in
  is denied, not skipped). Legacy plaintext 2FA enroll now throws instead of
  storing an unencrypted secret — users whose enroll previously "succeeded"
  silently must re-enroll. Stale legacy tokens without the new challenge
  columns are rejected once `2026_11_07_001` is applied; until then the app
  still boots (the migration is idempotent and guarded).
- **Pool default 20.** The MySQL pool now defaults to `DB_POOL_SIZE=20` with
  a bounded queue (`DB_POOL_QUEUE_LIMIT`). Same-host dev stacks that used to
  run a smaller pool get more connections — check `max_connections` on a
  small managed MySQL before deploying.
- **Migrations `2026_11_07_001` / `2026_11_07_002` are required.** Together
  with the gift-card lockout columns in
  `backend/migrations/2026_11_07_002_giftcard_attempts.sql`
  (`failed_pin_attempts`, `pin_locked_until`), they must be applied by the
  `migrate` service before relying on single-use 2FA, reset scoping and the
  durable gift-card lockout. Apply with `cd backend && npm run migrate:status`
  then `npm run migrate` (see `docs/planning/DEPLOYMENT.md` § 7).
- Money-path server enforcement (no trusting client addon/coupon/deposit/
  tip/variant values) and upload MIME sniffing also ship; clients sending
  malformed tips, unknown variants or spoofed file types now get 4xx
  instead of a silent pass.

## Multi-instance Redis + Wave 4–6 notes (breaking)

Waves 4–6 add an opt-in Redis backend for running 2+ API replicas, plus
frontend single-flight refresh, the POS `recipeItems` fix, contract MIME
sniffing, delivery validators and the payout gross-recompute warning. Some
items are **breaking** — read this before upgrading:

- **`REDIS_URL` fallback (new, opt-in).** Empty (default) => the API runs
  single-process: in-memory tenant rate limiter, in-memory event bus and a
  single-process Socket.IO adapter — no Redis needed. Set the same
  `REDIS_URL=redis://redis:6379` on every replica AND start the ops
  profile to share quota (`INCR` + `PEXPIRE`), domain events (pub/sub)
  and Socket.IO broadcasts across instances:
  `docker compose --profile ops up -d redis` (see
  [docs/planning/DEPLOYMENT.md](docs/planning/DEPLOYMENT.md) § 8). If
  `REDIS_URL` is set but Redis is unreachable, the API logs a warning and
  falls back to per-process behaviour after a 5 s connect timeout — it
  never crashes boot. `redis` and `@socket.io/redis-adapter` are now
  backend dependencies (see `backend/package.json`).
- **Pool default 20 (unchanged from Wave 1–3, still enforced).** The MySQL
  pool defaults to `DB_POOL_SIZE=20` with a bounded queue
  (`DB_POOL_QUEUE_LIMIT=50`). With 2+ API replicas sharing one MySQL,
  keep `DB_POOL_SIZE × replicas` below `max_connections` (for example
  20 × 3 = 60 plus the `migrate`/`parity` connections) or override
  `DB_POOL_SIZE` per instance.
- **Migrations `2026_11_07_001` / `2026_11_07_002` remain required; no new
  migrations in Waves 4–6.** Refresh rotation, single-use 2FA,
  tenant-scoped resets and the durable gift-card lockout still depend on
  `backend/migrations/2026_11_07_001_auth_hardening.sql` and
  `backend/migrations/2026_11_07_002_giftcard_attempts.sql` — apply them
  with `cd backend && npm run migrate:status` then `npm run migrate`
  (see [docs/planning/DEPLOYMENT.md](docs/planning/DEPLOYMENT.md) § 7).
- Frontend single-flight refresh is internal (no config change), but note
  the e2e suite is now 5/5 (`smoke` 3 + `guest-offline` 2, `cd frontend &&
  npm run test:e2e`) and the production main chunk is ≈ 577 kB with
  `charts`/`sheets` split out — see
  [PROBLEMS.md](PROBLEMS.md) § P for the full Wave 4–6 checklist and
  verification commands.

## Kitchen / print / split hardening (Wave 7–8, breaking)

Waves 7–8 close the remaining kitchen/print double-fire, printer-injection
and claim-race holes and finish the pure-helper splits. Some items are
**breaking** — read this before upgrading:

- **KOT double-fire is now idempotent (behaviour change).** Firing an order
  that is already live replays the existing tickets (`200`, `replayed:
  true`, `already_fired` in `skipped`) instead of minting a second set of
  batches/print jobs; recall writes its actor/reason in the same
  transaction. Accept the `Idempotency-Key` header (or
  `client_request_id` body field) on `POST /api/v1/kot/fire` from clients
  whose retry can re-fire.
- **Print terminal states + ESC sanitisation.** A `completed` print job is
  terminal (late/duplicate outcomes no longer requeue it), browser picks
  are claimed under `FOR UPDATE`, retries require a reason (max 500 chars)
  plus the `orders.reprint` / `kitchen.print.manage` permission, and the
  lifetime budget is capped at 10 attempts. User strings (titles, notes,
  customer/table names, template output) are stripped of ESC/GS/C0–C1
  controls before they reach the printer, so a crafted dish name can no
  longer inject ESC-POS commands. `template_format` is allowlisted to
  `text`/`html`/`json`.
- **Migrations `2026_11_07_001` / `2026_11_07_002` remain required; no new
  migrations in Waves 7–8; `REDIS_URL` stays opt-in.** No new env vars are
  required. With `REDIS_URL` empty the API runs single-process exactly as
  before (in-memory limiter/bus/adapter); multi-instance deployments must
  set the same `REDIS_URL=redis://redis:6379` on every replica and start
  `docker compose --profile ops up -d redis` — see
  [docs/planning/DEPLOYMENT.md](docs/planning/DEPLOYMENT.md) § 9 for the
  final step-by-step upgrade. The e2e suite remains 5/5
  (`cd frontend && npm run test:e2e`).

### Final counts (2026-11-09, repo root battery)

| Area | Count |
| --- | --- |
| Add-ons (`LAUNCH_FEATURES=all`) | 53 |
| Backend tests (`cd backend && npm test`) | 2206 (2205 pass / 0 fail / 1 skipped) |
| Backend security (`npm run test:security`) | 119/119 |
| Wave 7–8 kitchen/print/pure (3 + 15 + 8) | 26/26 |
| Backend lint | 786 files, OK |
| Frontend routes (`route:check`) | 117/117 (209 paths) |
| E2E (playwright, chromium) | 5/5 |
| Migrations on record | 43 (001/002 still required) |

Frontend hygiene in the same waves: `InventoryPage.jsx` is now 699 lines
with all 5 dialogs extracted as presentational components (including the
Wave 7–8 `BulkInventoryDialog` + `DeleteInventoryDialog`), and
`KitchenPage.jsx` guards ticket/bulk actions with an in-flight
(`pendingRef`) set so a double-click cannot fire the same transition
twice. See [PROBLEMS.md](PROBLEMS.md) § Q for the full Wave 7–8
checklist and verification commands.
