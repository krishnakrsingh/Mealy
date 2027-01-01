# Security Policy

## Reporting a Vulnerability

If you discover a security issue in Mealy, please report it privately by opening a GitHub Security Advisory on the repository or emailing `security@mealy.app` rather than filing a public issue. Include reproduction steps and affected routes/components.

## Built-In Security Guarantees

Every pull request is gated by automated static and runtime checks:

| Layer | Enforcement |
| :--- | :--- |
| **Tenant Isolation** | `npm --prefix backend run scan:tenant` verifies every tenant-owned SQL statement filters by `tenant_id` (308 tables audited). |
| **SQL Safety** | `npm --prefix backend run scan:sql` blocks unsafe string interpolation in queries. |
| **Auth & Session Hardening** | Typed JWT audiences (`mealy:access`, `mealy:refresh`, `mealy:2fa`), HttpOnly refresh cookie rotation with replay revocation, `token_version` invalidation, and TOTP 2FA lockout. |
| **CSRF Protection** | Double-submit cookie/header verification on all mutating cookie-authenticated requests. |
| **Credential Encryption** | AES-256-GCM with distinct `ENCRYPTION_KEY` and `CREDENTIAL_ENCRYPTION_KEY` plus tenant+gateway AAD binding (enforced by `preflight.js`). |
| **RBAC & Write Guards** | 117 canonical permissions with backend/frontend/DB parity check and automated route write-guard tests forbidding `*_VIEW` permissions on mutating routes. |
| **Money Precision** | Integer minor-unit (paisa/cents) arithmetic via `backend/src/utils/money.js` and `scan:errors` controller invariant. |
| **Secret Hygiene** | `preflight.js` refuses placeholder/weak keys in production; no `.env` files are committed. |
