# Deployment

This is the minimum needed to run RestroPro on a server. The API deliberately
refuses to start with a missing or placeholder secret: a default deployment
must never be forgeable just because somebody read the repository (SEC-09).

## 1. Generate the secrets

Two secrets are **required**:

| Variable | Shape | Purpose |
| --- | --- | --- |
| `JWT_SECRET` | 32+ characters, high entropy | signs access / refresh / 2FA tokens |
| `ENCRYPTION_KEY` | exactly 64 hex characters (32 bytes) | encrypts identifiers (table ids, invoice ids) |

Generate both with OpenSSL:

```bash
openssl rand -hex 32   # JWT_SECRET
openssl rand -hex 32   # ENCRYPTION_KEY
```

or with Node:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

A third secret is optional until a payment gateway is configured:

| Variable | Shape | Purpose |
| --- | --- | --- |
| `CREDENTIAL_ENCRYPTION_KEY` | exactly 64 hex characters | encrypts gateway credentials at rest |

Use a **different** value for each key. Never reuse the JWT secret as an
encryption key, and never commit a real `.env`.

## 2. Configure the environment

```bash
cp .env.example .env
$EDITOR .env          # set JWT_SECRET, ENCRYPTION_KEY, MYSQL_* and FRONTEND_DOMAIN
```

`docker-compose.yml` has no fallback for `JWT_SECRET` or `ENCRYPTION_KEY`; a
compose file that leaves them unset fails before a container starts. Set
`MYSQL_PASSWORD` and `MYSQL_ROOT_PASSWORD` as well.

The bundled MySQL 8.4 serves a **self-signed certificate**. The compose file
therefore defaults `DB_SSL_MODE` to `require` (encrypted, certificate not
verified). For a managed MySQL with a CA-issued certificate set
`DB_SSL_MODE=verify` and point `DB_SSL_CA` at the CA bundle. `DB_SSL_MODE=disable`
is only for a MySQL confined to this host and its network.

If the API runs outside Docker, the same values go in
`backend/.env` (see `backend/.env.example`).

**Feature scope:** all 53 add-ons are ON by default — an unset or empty `LAUNCH_FEATURES` mounts every add-on, the same as `LAUNCH_FEATURES=all`. Opt out to the core spine with `LAUNCH_FEATURES=none`/`spine` (see `FEATURES.md` at the repo root).

## 3. Check before starting

```bash
cd backend
npm run preflight
```

The command exits `1` and prints the offending variable when a secret is
missing, a placeholder, too short, or the wrong shape. `index.js` runs the
same check at boot, so a stale shell or a skipped CI step cannot start an
insecure process.

## 4. Start

```bash
docker compose up --build
```

The `migrate` service applies `backend/migrations` before the API accepts
traffic; `backend` waits for it to complete.

## 5. Verify

```bash
curl -fsS http://localhost:3000/health    # liveness
curl -fsS http://localhost:3000/ready     # DB + migrations + scheduler
cd backend && npm run migrate:status
```

`/health` reports the process is up. `/ready` fails with 503 when the database
is unreachable or a migration is pending; the Docker `HEALTHCHECK` and the
frontend's `depends_on: service_healthy` use it, so the orchestrator will not
route traffic to a database that is behind.

## 6. Backups and rehearsed restore

**Recovery objectives**

- **RPO ≤ 24 h** from the nightly logical dump (default). With the binlog
  enabled on `db` (`log_bin = mysql-bin`, 7-day retention), replay
  transactions to reach an RPO of seconds — provided `mysqlbinlog` is available
  on the restore host (install it with your OS package manager, e.g.
  `apt install mysql-client-8.4` / `yum install mysql-client`; the bundled
  MySQL image does not ship it).
- **RTO** = the restore time of the dump you are loading (minutes for a
  few-GB database; measure it in the drill).

**Layout**

- `db` writes the InnoDB data and binlogs to the `db_data` named volume.
- The optional `backup` sidecar (`docker compose --profile ops up -d backup`)
  runs `tools/backup.sh` every `BACKUP_INTERVAL_SECONDS` (default 86400) and
  keeps dumps for `BACKUP_RETAIN_DAYS` (default 14). It uses
  `--single-transaction`, so tables are never locked.
- Dumps land in `./backups` on the host. The optional `offsite-sync` sidecar
  pushes only the **`*.gpg` artefacts** to cloud object storage — plaintext
  dumps never leave the machine by construction:

  1. In `.env`, set `BACKUP_GPG_RECIPIENT` so every dump is encrypted at rest.
  2. `cp backup-offsite.env.example backup-offsite.env` (git-ignored), pick
     one provider block (R2 / B2 / S3 / SFTP), fill in the credentials, and
     set `BACKUP_RCLONE_REMOTE=offsite:<bucket>`.
  3. `docker compose --profile ops up -d backup offsite-sync`.

  `offsite-sync` copies new `*.gpg` files every `BACKUP_SYNC_INTERVAL_SECONDS`
  (default 3600) and applies the same `BACKUP_RETAIN_DAYS` retention offsite.
  Pull a copy back with `rclone copy offsite:<bucket> ./backups --include '*.gpg'`
  and decrypt as below. Verify coverage after setup with
  `docker compose logs offsite-sync` (a `copy complete` line) and
  `rclone ls offsite:<bucket>` from any machine with the same credentials — if
  the sync reports `no encrypted dumps`, `BACKUP_GPG_RECIPIENT` is not set.

  The sync script has two permanent regression layers: the contract test
  `backend/test/ops/offsite_sync.test.js` (runs in CI) and a no-credentials
  live harness that executes the real script against a stubbed `rclone` —
  run it after touching `tools/offsite-sync.sh` with any POSIX shell:
  `bash tools/offsite-sync-live-check.sh` → `OFFSITE LIVE CONTRACT PASSED`.

**One-off manual backup**

```bash
docker compose exec -T db mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" \
  --single-transaction --quick --routines --triggers --events \
  --default-character-set=utf8mb4 restropro | gzip > restropro-$(date -u +%Y%m%dT%H%M%SZ).sql.gz
```

**Restore drill (run this at least quarterly)**

The drill proves the backup is real: the dump is applied to an **empty
database** and the money columns are reconciled between source and restore.

```bash
# 1. find the latest dump. When BACKUP_GPG_RECIPIENT is set the newest
#    artefact is *.gpg — decrypt it first (.gz keeps its name minus .gpg):
latest=$(ls -t ./backups/restropro-*.sql.gz.gpg 2>/dev/null | head -1)
if [ -n "$latest" ]; then
  gpg --batch --yes --decrypt --output "${latest%.gpg}" "$latest"
  latest="${latest%.gpg}"
else
  latest=$(ls -t ./backups/restropro-*.sql.gz | head -1)
fi

# 2. fresh, empty target
docker compose exec db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  -e "DROP DATABASE IF EXISTS restropro_restore_drill;
      CREATE DATABASE restropro_restore_drill CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"

# 3. load it
gzip -dc "$latest" | docker compose exec -T db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  restropro_restore_drill

# 4. reconcile the money path
for db in restropro restropro_restore_drill; do
  echo "== $db =="
  docker compose exec db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -s -e "
    SELECT COUNT(*) FROM orders;
    SELECT COUNT(*) FROM invoices;
    SELECT SUM(total) FROM invoices;
    SELECT COUNT(*) FROM payments;
    SELECT SUM(amount) FROM payments;" "$db"
done
# the two outputs must be identical; then drop the drill copy
docker compose exec db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  -e "DROP DATABASE restropro_restore_drill"
```

A full drill on this project's reference database (2026-11-05) loaded 317
tables and matched the source to the paisa:

```
restropro_fresh:        5 orders / 4 invoices / total 2499.00 / 4 payments 2499.00
restropro_restore_drill: 5 orders / 4 invoices / total 2499.00 / 4 payments 2499.00
```

**PITR replay**

Binlogs are written into the `db_data` volume, next to the data directory. On
the Docker host they live under `/var/lib/docker/volumes/restropro_db_data/_data/mysql-bin.*`
(Windows: `C:\ProgramData\docker\volumes\restropro_db_data\_data\mysql-bin.*`).
Replay them with `mysqlbinlog` installed on the host or a sidecar:

```bash
# promote the newest dump into a fresh database first, then:
mysqlbinlog --start-datetime='2026-11-05 00:00:00' --stop-datetime='2026-11-05 14:00:00' \
  /var/lib/docker/volumes/restropro_db_data/_data/mysql-bin.000007 \
  | docker compose exec -T db mysql -uroot -p"$MYSQL_ROOT_PASSWORD" restropro_restore_drill
```

Binlogs alone are not a backup: they replay changes, they cannot recreate a
missing table that predates the oldest retained binlog.


## Rotating a secret

- **JWT_SECRET** — replacing it invalidates every access and refresh token.
  Staff sign in again; nothing in the database needs to change. Rotate it if a
  token may have leaked.
- **ENCRYPTION_KEY** — do **not** replace it blindly: existing encrypted
  columns were written with the old key. Decrypt with the old key and re-encrypt
  with the new one as a planned migration.
- **CREDENTIAL_ENCRYPTION_KEY** — same rule as `ENCRYPTION_KEY`; re-encrypt the
  stored gateway credentials during the switch.

## Why the check is strict

- A known JWT secret lets anyone mint an access token for any tenant.
- A zero encryption key makes every encrypted identifier reversible.
- A short or repeated secret is brute-forceable offline.

The preflight, the boot check and the CI regression test
(`test/security/deployment_secrets.test.js`) all use the same rule, so they
cannot drift apart.

## 7. Wave 1–3 security hardening — required upgrade steps

Apply before declaring the Wave 1–3 fixes live. The code boots without them,
but refresh rotation, single-use 2FA, tenant-scoped resets and the durable
gift-card lockout only fully activate once both migrations are applied.

1. **Migrations (required).**
   ```bash
   cd backend
   npm run migrate:status
   npm run migrate   # applies 2026_11_07_001_auth_hardening.sql,
                     # 2026_11_07_002_giftcard_attempts.sql
   npm run migrate:check
   ```
   `2026_11_07_001_auth_hardening.sql` creates `refresh_token_tombstones` and
   `two_factor_challenges`, adds `reset_password_tokens.tenant_id` (+ index)
   and `two_factor_recovery_codes.expires_at` (+ index).
   `2026_11_07_002_giftcard_attempts.sql` adds `gift_cards.failed_pin_attempts`,
   `gift_cards.pin_locked_until` (+ index). Both are guarded (`IF NOT EXISTS` /
   information-schema checks), so re-running them is a no-op.
2. **Key distinctness (breaking).** Set `ENCRYPTION_KEY` and
   `CREDENTIAL_ENCRYPTION_KEY` to **different** 64-hex values. Preflight now
   refuses reuse (case-insensitive) — a deployment that reused one value in
   both domains will fail `npm run preflight` until the second key is
   rotated and the gateway credentials re-encrypted (§ Rotating a secret).
3. **Refresh rotation strictness (breaking).** Each refresh supersedes the
   previous token; replaying a rotated token revokes all sessions for that
   user. Expect a one-time forced re-sign-in for clients holding a
   pre-upgrade refresh token after the migration is applied.
4. **2FA fail-closed.** A 2FA status lookup error now denies sign-in
   (previously it could skip). Legacy unenrolled secrets are rejected once
   the challenge columns exist; affected users re-enroll.
5. **Pool 20.** The MySQL pool now defaults to `DB_POOL_SIZE=20` with a
   bounded `DB_POOL_QUEUE_LIMIT`. Confirm `max_connections` headroom (plus
   the `migrate` / `parity` connections) on the managed MySQL before
   deploy; override with `DB_POOL_SIZE` if your instance is small.
6. **CI gates.** The quality job now also runs `frontend/scripts/route-parity-check.cjs`
   (FEATURE_ROUTES ↔ `App.jsx` parity, B1/B2 single-source) and
   `backend/scripts/check-job-registry.js` (every scheduler `.register(`
   inventoried in `backend/src/jobs/index.js`). Both must pass.
7. **Reload on deploy.** Existing offline/PWA clients keep working, but the
   IndexedDB eviction and XSS fixes only apply to a fresh frontend build
   (`npm run build` + redeploy) and subsequent logout/login.

## 8. Multi-instance Redis (ops profile) + e2e verification

The API also ships an opt-in Redis backend for running **2+ replicas**.
`REDIS_URL` enables all three shared paths: the tenant rate limiter
(`INCR` + `PEXPIRE`, shared quota), `events.service` Redis pub/sub, and
the Socket.IO Redis adapter (`io.to(tenantId)` broadcast across
instances). `REDIS_URL` is **empty by default** — the stack boots
single-process (in-memory limiter/bus/adapter) without any Redis.

**Step 1 — start Redis (ops profile).** The `redis` service
(`redis:7-alpine`, `--appendonly yes`, loopback-only
`127.0.0.1:${REDIS_PORT:-6379}:6379`, healthchecked with `redis-cli ping`)
is profile-gated exactly like `backup`:

```bash
docker compose --profile ops up -d redis
docker compose exec redis redis-cli ping   # => PONG
```

**Step 2 — point every replica at it.** Set the **same** value on every
backend replica (never per-replica values, or the shared quota/bus breaks):

```bash
# in .env (Compose) or backend/.env (non-Docker)
REDIS_URL=redis://redis:6379
docker compose up --build -d
```

If `REDIS_URL` is set but Redis is unreachable (or the `redis` /
`@socket.io/redis-adapter` packages are missing), the API logs a warning
(`[redis] ... falling back to single-process adapter`) and boots
single-process after a 5 s connect timeout — a dead Redis can never hang
or crash boot. Data on `redis_data` volume is the appendonly log, not a
backup; the MySQL dumps in § 6 remain the recovery source.

**E2E verification (5/5).** The Playwright suite (`frontend/e2e/`,
chromium) drives the real UI against the stub backend + Vite dev server:
`smoke.spec.ts` (3 tests: sign-in, POS cash checkout + token print, one
more flow) and `guest-offline.spec.ts` (2 tests: guest QR + offline):

```bash
cd frontend
npm run test:e2e        # 5 passed
```

CI runs the same suite on pull requests without manual intervention (the
`e2e` job: `npx playwright install --with-deps chromium` then
`npm run test:e2e`, with HTML/trace artifacts uploaded on failure). The
production build that ships alongside it has its main chunk at ≈ 577 kB,
with `charts`/`sheets` as separate lazy chunks, and the quality job still
gates on `npm run route:check` parity (`frontend/scripts/route-parity-check.cjs`)
and the backend job registry (`backend/scripts/check-job-registry.js`).

## 9. Final upgrade (pre-Wave 1 → Wave 8) — required steps

Do this end-to-end before declaring the Wave 1–8 fixes live. Steps 1–2 are
required on every deployment; step 3 is required only for 2+ replica
deployments. No new migrations ship in Waves 4–8.

1. **Migrations `2026_11_07_001` / `2026_11_07_002` (required).**
   ```bash
   cd backend
   npm run migrate:status
   npm run migrate   # applies 2026_11_07_001_auth_hardening.sql (refresh
                     # tombstones, 2FA challenges, reset tenant_id,
                     # recovery-code expires_at) and
                     # 2026_11_07_002_giftcard_attempts.sql (gift-card
                     # failed_pin_attempts, pin_locked_until)
   npm run migrate:check   # 43 migrations, ordered
   ```
   Both are guarded (`IF NOT EXISTS` / information-schema checks), so
   re-running is a no-op. Until they are applied the API still boots, but
   refresh rotation, single-use 2FA, tenant-scoped resets and the durable
   gift-card lockout only fully activate afterwards. See § 7.
2. **Keys + pool (breaking, Wave 1–3).** `ENCRYPTION_KEY` and
   `CREDENTIAL_ENCRYPTION_KEY` must be different 64-hex values (preflight
   refuses reuse); the MySQL pool defaults to `DB_POOL_SIZE=20` with a
   bounded `DB_POOL_QUEUE_LIMIT=50` — confirm `max_connections` headroom
   (`DB_POOL_SIZE × replicas` + `migrate`/`parity` connections). See § 7.
3. **`REDIS_URL` (opt-in, Waves 4–6).** Single-replica deployments set
   nothing (`REDIS_URL` empty → in-memory limiter/bus/adapter, exactly as
   before). Multi-replica deployments must set the **same** value on
   every replica and start the ops profile:
   ```bash
   docker compose --profile ops up -d redis
   docker compose exec redis redis-cli ping   # => PONG
   # in .env (Compose) or backend/.env (non-Docker):
   REDIS_URL=redis://redis:6379
   docker compose up --build -d
   ```
   If `REDIS_URL` is set but Redis is unreachable, the API logs a warning
   and falls back to per-process behaviour after a 5 s connect timeout —
   it never hangs or crashes boot. See § 8.
4. **Behaviour changes to expect (no config needed).** KOT double-fire
   replays with `replayed: true` (200) instead of duplicating tickets;
   `completed` print jobs are terminal and retries need a reason +
   `orders.reprint` / `kitchen.print.manage` permission (budget capped at
   10 attempts); ESC/GS control bytes in any user string are stripped
   before printing. See README.md § *Kitchen / print / split hardening
   (Wave 7–8, breaking)* and PROBLEMS.md § Q.
5. **Verify (final battery, 2026-11-09).**
   ```bash
   cd backend
   npm run lint            # 786 files, OK
   npm test                # 2206 tests (2205 pass / 0 fail / 1 skipped)
   npm run test:security   # 119/119
   node --test test/kitchen/kot_fire_idempotency.test.js
   node --test test/kitchen/print_security.test.js
   node --test test/platform/wave8_pure.test.js
   npm run migrate:check

   cd ../frontend
   npm run route:check     # 117/117 (209 paths)
   npm run test:e2e        # 5/5
   npm run build
   ```
   Then `curl -fsS http://localhost:3000/health` (liveness) and
   `curl -fsS http://localhost:3000/ready` (DB + migrations + scheduler)
   must both succeed before routing traffic (§ 5).
