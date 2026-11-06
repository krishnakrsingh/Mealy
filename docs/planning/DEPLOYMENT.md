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
