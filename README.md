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
| `.github/workflows/ci.yml` | CI (read-only token, SHA-pinned actions) |

Active engineering tasks and agent ownership live in
[PROBLEMS.md](PROBLEMS.md) — start there before picking up a fix.
