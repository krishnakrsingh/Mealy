# Contributing to Mealy

## Local Setup

```bash
cp .env.example .env
cp backend/.env.example backend/.env
npm --prefix backend ci
npm --prefix frontend ci
```

Generate distinct secrets for `JWT_SECRET`, `ENCRYPTION_KEY`, and `CREDENTIAL_ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run the single squashed schema migration and seed demo data:

```bash
npm --prefix backend run migrate
npm --prefix backend run seed:dev
npm --prefix backend run seed:roles
```

## Before Opening a PR

Run the same checks enforced in CI:

```bash
# Backend
npm --prefix backend run lint
npm --prefix backend run migrate:check
npm --prefix backend run scan:sql
npm --prefix backend run scan:tenant
npm --prefix backend run scan:errors
npm --prefix backend run scan:inventory
node backend/scripts/check-job-registry.js
npm --prefix backend run test:security
npm --prefix backend test

# Frontend
npm --prefix frontend run i18n:check
npm --prefix frontend run api:check
npm --prefix frontend run route:check
npm --prefix frontend run cart:check
npm --prefix frontend run offline:check
npm --prefix frontend run guest:check
npm --prefix frontend run build
```

## Conventions

- Keep monetary calculations in integer minor units using `backend/src/utils/money.js`.
- Route all frontend HTTP requests through `frontend/src/helpers/ApiClient.js`.
- Every new route in `backend/src/routes/` must validate input, enforce `authorize([...])`, and never grant mutating access via `*_VIEW` scopes alone.
- Keep all 7 locale catalogues in sync (`npm --prefix frontend run i18n:check`).
