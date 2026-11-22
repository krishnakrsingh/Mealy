# Structural Tenant Isolation — Design (P034-01)

**Status:** Design proposal only. No code changes in this document.
**Addresses:** P034-01 (Critical) — "Isolation is a comment, not a layer: one shared pool, predicate-by-convention."
**Scope:** the single shared MySQL pool used by the backend (`backend/src/config/mysql.db.js`, `backend/src/db/pool.js`) and the gates that currently compensate for it.

---

## 1. One-line summary

Move the `tenant_id` predicate from a *convention that developers must remember* into a **structural property of the query layer**: tenant-owned reads/writes go through a tagged-template builder that injects the predicate from the request's tenant context (or throws), so a forgotten predicate becomes impossible rather than merely detectable.

---

## 2. Current design (what we have today)

### 2.1 The pool and the "boundary that adds nothing"

`backend/src/db/pool.js` is a thin wrapper over `mysql2/promise`:

- `query(sql, params)` (`pool.js:57-67`) acquires a connection from `getMySqlPromiseConnection()`, runs `conn.query(sql, params)`, releases in `finally`. It **adds no tenant logic** — the SQL string is passed through verbatim.
- `queryOne` (`74-77`) delegates to `query` and takes the first row.
- `getConnection()` (`89-106`) hands out a single pinned connection for advisory locks / multi-step work.
- `withTransaction(fn)` (`116-135`) acquires a connection, `beginTransaction()`, calls `fn(conn)`, commit/rollback, release.
- `lockRows(conn, sql, params)` (`143-146`) appends `FOR UPDATE`.
- Helpers `inClause`, `setClause`, `insertClause` (`153-188`) build safe fragments but are silent on tenancy.
- Test seams: `setPool()/getPool()` and `RESTROPRO_DB_STUB` (`25-49`). A stubbed pool **bypasses the real connection entirely**, so anything implemented only at the mysql2 connection layer will not run in those tests.

The only tenant statement in this file is a rule in a comment:

> `RULES enforced here: ... 2. Every tenant-scoped query MUST filter on tenant_id.` (`pool.js:7-9`)

### 2.2 The context and the guard in `mysql.db.js`

- `buildPoolConfig()` (`69-130`) builds one lazy pool from `CONFIG.DATABASE_URL`: `connectionLimit` default 20, `queueLimit` 50, `maxIdle`/`idleTimeout`, `multipleStatements: false`, explicit TLS modes. There is **one** pool for all tenants. `getPool()` (`139-145`) is lazy so importing the module needs no live DB.
- `AsyncLocalStorage` context (`tenantStorage`, `168`) with `runWithTenantContext(tenantId, fn)` (`175-179`) and `getTenantContext()` (`185-190`) binds a tenant to the async execution context — a request-scoped value, not a security boundary by itself.
- `tenantGuardMode()` (`225-231`) is **opt-in**: unset `DB_TENANT_GUARD` returns `"off"`; production defaults to `"off"` with a boot-time warning (`assertTenantGuardEnabled`, `239-247`, plus the console warning at `320-325`).
- `assertTenantScope(sql)` (`262-283`) is the only runtime backstop. It returns early when the guard is off or no tenant is bound, then does a **regex word check** — `/\btenant_id\b/i.test(text)` — and considers that proof of scoping. It never inspects the bound value or the predicate's position, so `SELECT tenant_id ...`, a SQL comment, a `UNION` branch, or `WHERE tenant_id = 999` while bound to tenant 5 all pass (P034-03).
- `wrapConnectionWithTenantGuard()` (`292-306`) is a Proxy that calls `assertTenantScope(args[0])` for `query`/`execute`. `getMySqlPromiseConnection()` (`335-352`) returns the raw connection unless the guard is enabled.
- Crucially, the file documents *why there is no DB-level layer*: "MySQL has no row-level security, and views cannot read session variables (`ER_VIEW_SELECT_VARIABLE`), so there is deliberately no 'RLS views' layer" (`mysql.db.js:159-160`). That statement is correct and constrains the options below.

### 2.3 The static gates that compensate

- `backend/scripts/scan-tenant-scoping.js` + `backend/test/security/_tenant_scan.js`: `scanTenantScoping()` lists SQL statements touching a tenant-owned table (tables derived from migrations via `_schema.js`) that cannot be *proven* to filter on `tenant_id`. Proof is textual: token in a WHERE/ON/HAVING predicate or INSERT column list, a WHERE-builder whose definition contains `tenant_id`, or an entry in `ALLOWED_GLOBAL_STATEMENTS` keyed by `file:line` with a written reason.
- `backend/test/platform/cross_tenant_isolation.test.js`: a stubbed-pool test that proves a query with `tenant_id = ?` returns one tenant's rows and a query without it leaks both — a negative control for the convention.
- `backend/test/platform/rls.test.js`: asserts `AsyncLocalStorage` propagation and bans RLS views.

### 2.4 The gap (why this doc exists)

Isolation rests entirely on a comment plus a regex that is off in production and blind by construction. Context is bound at only **two** call sites — `auth.middleware.js:170` and `customer_account.service.js:1041` — so all public kiosk, QR-menu, guest, webhook and platform flows run with `getTenantContext() === null`, where the guard returns early (P034-04). One forgotten predicate (the shipped P034-05 template re-read) is a full cross-tenant read/write. With ~526 JS files, "remember the predicate" is not a boundary.

---

## 3. Goals / non-goals

**Goals**
1. Make omission of the tenant predicate *structurally impossible* for tenant-owned queries: no query reaches a tenant table without a predicate derived from the authenticated context.
2. Fail closed: no context on a tenant route, or a malformed query descriptor, must throw — never fall back to an unscoped query.
3. Preserve legitimate cross-tenant work (superadmin reporting, scheduler sweeps, migrations, tenant-agnostic capability lookups) via **explicit** escape hatches, not an implicit allowlist file.
4. Work with the existing test seams (`setPool`, `RESTROPRO_DB_STUB`, `setConnectionFactory`) so tests do not silently bypass the boundary.
5. Migrate incrementally on the existing single MySQL pool without a big-bang rewrite or an engine switch.

**Non-goals**
- Per-tenant physical isolation / blast-radius reduction (that is Option B, a later phase).
- Changing the database engine (that is Option C).
- Fixing the individual P034-02…P034-20 findings — those are tracked separately; this doc only designs the structural replacement for P034-01.

---

## 4. Options considered

### Option A — Query-layer predicate injection via tagged templates (recommended)

Introduce a tagged-template SQL layer (`sql\`...\``) that returns a **query descriptor** `{ text, values, scope }` instead of a raw string. A tenant-scoped tag (`tenantSql`) obtains the tenant from `getTenantContext()` and injects `tenant_id = ?` (with the bound value) as a *value-carrying fragment*, not by editing a string with a regex. `pool.query()` / `withTransaction()` accept descriptors; the connection wrapper validates the descriptor against the context at execution time.

- **Isolation strength:** high at the application layer. The predicate's *presence and value* come from the library and the context, so a developer cannot "forget" it; they can only misuse the explicit platform escape hatch.
- **Migration cost:** low–medium. `pool.js` gains a descriptor-aware entry point; existing string queries keep working during a transition; call sites convert table-by-table.
- **Cross-tenant queries:** supported via an explicit `platformQuery()` capability that must be named and reviewed; no reliance on a remote `file:line` allowlist.
- **Ops:** no schema change, no extra connections, works with the current single 20-connection pool.
- **Limits:** it is still an application-layer boundary — a raw `conn.query("...")` inside a transaction, a stored procedure, or a direct DB client bypasses it. That residual is addressed by the Phase-3 static gate (raw SQL on protected tables is forbidden) rather than by the DB.

### Option B — Per-tenant schema (or per-tenant connection/pool)

Select a schema or a separate pool from `getTenantContext()`: `PoolCollection` keyed by tenant, each with its own `DATABASE_URL`/schema, chosen at context binding; platform-wide queries use a dedicated pool.

- **Isolation strength:** strongest — true blast-radius and backup isolation, no cross-tenant table scans possible inside a tenant pool. Matches the long-term IDEA P034-20 ("whale tenants to schema-per-tenant").
- **Migration cost:** very high. `buildPoolConfig()` currently creates **one** pool from one `CONFIG.DATABASE_URL` and `getPool()` caches it (`mysql.db.js:69-145`). Fan-out means per-tenant credentials, per-tenant migration execution, N× connection limits (the careful 20/50/10 tuning would multiply), and rewriting every superadmin/cross-tenant/scheduler query to route to a platform pool or `UNION` across schemas.
- **Cross-tenant queries:** painful — the very queries that are easiest today (platform counters, `superadmin.service.js`) become cross-schema joins.
- **Ops:** heavier (schema provisioning, per-tenant backups, connection budget), and MySQL "schemas" are effectively databases, so cross-schema FK/transaction semantics differ from Postgres.
- **Verdict:** not the answer to P034-01 on its own. Keep as a later phase for high-value tenants once the descriptor layer can carry tenant identity cleanly.

### Option C — Postgres RLS-style enforcement (engine change)

Switch MySQL → PostgreSQL and enforce with row-level security: `SET LOCAL app.tenant_id = <ctx>` at transaction start and policies `USING (tenant_id = current_setting('app.tenant_id')::int)` on every tenant table. The DB becomes the boundary; even a raw `psql` query is scoped.

- **Isolation strength:** highest — enforcement is in the engine, below the application.
- **Migration cost:** prohibitive for this task. The codebase is built on `mysql2/promise`, MySQL SQL dialect, MySQL migrations, `GET_LOCK` advisory locks (`pool.js:80-86`), and MySQL-specific DDL. It also directly contradicts the current, *correct* note at `mysql.db.js:159-160` that MySQL has no RLS.
- **Verdict:** a strategic, multi-quarter direction, not a fix for this finding. Revisit only if the engine itself is being replaced.

### Option D — DB views / session variables (explicitly rejected)

The obvious "poor man's RLS" — `SET @tenant_id = ?` on connect and views defined as `SELECT ... WHERE tenant_id = @tenant_id` — does **not** work in MySQL: a view's `SELECT` cannot read a session variable (`ER_VIEW_SELECT_VARIABLE`). The existing code already documents this and deliberately has no view layer (`mysql.db.js:159-160`). Rejected.

### Trade-off matrix

| | A: tagged-template injection | B: per-tenant schema/pool | C: Postgres RLS | D: session-var views |
|---|---|---|---|---|
| Enforcement point | App query layer | App routing + DB segregation | Database engine | n/a (unsupported) |
| Omission impossible? | Yes (builder injects) | Yes (wrong pool = no rows) | Yes | No |
| Covers raw SQL / other clients | No (needs static gate) | Partially | Yes | No |
| Cross-tenant queries | Explicit escape hatch | Hard | Easy (BYPASSRLS role) | Easy |
| Migration cost | Low–medium | Very high | Very high | N/A |
| Works with current pool | Yes | No | No | No |
| Recommended now? | **Yes** | Later (whales) | Strategic only | No |

---

## 5. Recommended design (Option A, detailed)

### 5.1 Query descriptors, not strings

Define a small SQL module (new file, e.g. `backend/src/db/sql.js`) exposing:

- `sql\`...\`` — tagged template. Interpolations become `?` placeholders with their values collected into `values`. Identifiers use a distinct `sql.ident()` helper that whitelists `[A-Za-z_][A-Za-z0-9_]*` (reusing the validation already in `setClause`/`insertClause`, `pool.js:165-188`). Output: an immutable descriptor `{ text, values, scope: "none" }`.
- `tenant\`...\``-style fragment or a `tenant()` fragment factory: produces `{ text: "tenant_id = ?", values: [getTenantContext()] }` and **throws** `TenantContextMissingError` when `getTenantContext()` is `null`. It marks the descriptor `scope: "tenant"` and records the bound tenant id.
- `sql.join(fragments, separator)` for composing predicate fragments (`AND`, `,`), so the tenant fragment composes with the rest of the WHERE clause.

Design rule: the tenant value is always a bound parameter, never interpolated into text. The descriptor records `scope` and `tenantId` as data; the wrapper (5.3) checks them.

Example (illustrative only — this doc changes no code):

```js
const { sql, tenant } = require("../db/sql");

// Tenant-owned read: predicate is a fragment the library supplies.
const rows = await db.query(sql`
  SELECT id, name FROM customers
  WHERE ${tenant()} AND name LIKE ${name}
`);

// Tenant-owned write: tenant fragment goes in both the UPDATE and the re-read.
const updated = await db.query(sql`
  UPDATE staff_contract_templates SET body = ${body}
  WHERE id = ${id} AND ${tenant()}
`);
if (updated.affectedRows !== 1) throw new Error("not found in tenant");
```

`tenant()` is what makes P034-05-class bugs impossible: the re-read must include `${tenant()}` or it never executes as a tenant-scoped query.

### 5.2 Descriptor-aware `pool.js`

Extend the existing API without breaking callers during migration:

- `query(sqlOrDescriptor, params?)`: if given a descriptor, use its `text`/`values`; if given a legacy string, keep today's behaviour **only while that table is not yet protected** (see Phase 2/3). The descriptor's `scope` is passed to the connection wrapper.
- `queryOne`, `getConnection`, `lockRows`, `withTransaction` accept descriptors the same way. Crucially `withTransaction` keeps using `AsyncLocalStorage`, so context survives every `await` inside `fn(conn)` — tenant context bound in `auth.middleware.js:170` remains visible to descriptor creation inside the transaction callback.
- The test seams must be descriptor-aware: `setPool()`/`RESTROPRO_DB_STUB` overrides receive `{ text, values, scope }` (or the builder unwraps before handing to legacy stubs). Otherwise the cross-tenant stub tests would bypass the new boundary — exactly the flaw the current guard has at the connection layer.

### 5.3 Runtime validation replaces the regex guard

Replace `assertTenantScope()`'s `/\btenant_id\b/` word test (`mysql.db.js:262-283`) with descriptor validation in `wrapConnectionWithTenantGuard()` (`292-306`):

1. If no tenant is bound (`getTenantContext() === null`) and the descriptor is marked tenant-scoped → throw (`TenantContextMissingError`). This closes the P034-04 blind spot: a public route that resolves a tenant but forgets to bind context now fails loudly.
2. If a tenant is bound and the descriptor is tenant-scoped → assert the descriptor's recorded `tenantId === getTenantContext()` (catches a `tenant()` built under one context but executed under another, e.g. a stashed descriptor reused across requests).
3. If a tenant is bound but the statement targets a **protected tenant table** and the descriptor is *not* tenant-scoped → throw. Protected tables come from the migration-derived registry already used by `_schema.js` (`loadTenantTables()`), so this stays in sync automatically.
4. `platformQuery()` emits a descriptor with `scope: "platform"` plus a mandatory `reason` string; the wrapper allows it regardless of context, and logs it for audit. This converts the silent `file:line` allowlist into explicit, co-located, reviewable declarations.

`tenantGuardMode()` / `assertTenantGuardEnabled()` (`mysql.db.js:225-247`) are kept initially for backwards compatibility but become **mandatory validation**, not an optional assertion: the dangerous "off in production" default must be removed so validation cannot be disabled. A boot-time check refuses to start with validation off (extend the existing `assertTenantGuardEnabled`).

### 5.4 Context binding is a prerequisite

Injection is only as trustworthy as the context it reads. Before relying on it, context must be bound at the moment a tenant is resolved on every tenant route, not just the two current call sites:

- Keep `auth.middleware.js:170` (`runWithTenantContext(decoded.tenant_id || null, ...)`).
- Bind at public-code resolution (kiosk code, QR token, outlet code, guest session, aggregator/print-agent token) per P034-04/Diff 2 — i.e. wrap `next()` in `runWithTenantContext(resolvedTenantId, ...)` in the router once the capability is resolved.
- Add a fail-closed route guard (P034-17 IDEA): a tenant route reached with no context returns 500 unless the route is explicitly marked platform-level. This is what makes rule 1 in 5.3 fire in production rather than silently.

---

## 6. Phased migration path

Each phase is independently shippable and verifiable. Phases 0–1 are prerequisites; phases 2–3 are the actual replacement of the current gates; phase 4 is optional.

**Phase 0 — Make the context trustworthy (no new API yet).**
Default the tenant guard to strict outside production, document `DB_TENANT_GUARD`, add the preflight refusal to boot in production with it off, make the guard value-aware, and bind context at public-code resolution. This is the audit's Diff 1 + Diff 2. Without it, injection would inject `null`.

**Phase 1 — Introduce descriptors and descriptor validation, dual-run.**
Add `sql.js` and the `tenant()` fragment. Make `pool.js` accept descriptors. Replace the regex in `assertTenantScope` with descriptor validation (5.3). New code must use the builder; legacy string queries still work. Add the `TenantContextMissingError` and the protected-table registry check. Ship with validation ON in all environments; no behaviour change for already-scoped queries because their text is unchanged.

**Phase 2 — Convert call sites table by table, then protect the table.**
Starting with the highest-risk tables (`customers`, `orders`, `staff_contract_templates` — the P034-05 bug, then every tenant table in `loadTenantTables()`), convert every query to descriptors. After a table's call sites are all converted, flip its registry entry to `protected: true` so raw string SQL against it throws at runtime. This lets the boundary tighten incrementally without a freeze. Add a cross-tenant fixture test per converted table (replay a query as tenant A with tenant B's id → no rows).

**Phase 3 — Replace the static gates with the smaller invariant.**
Once all tenant tables are protected:

- `scan-tenant-scoping.js` / `_tenant_scan.js` stop trying to *prove* `tenant_id` in text. Their whole rule becomes: **no raw SQL string literal on a protected table outside the builder**, and **no `scope:"platform"` without a `reason`**. This is a small, syntactic check that cannot produce false confidence from a `SELECT tenant_id ...` or a comment.
- Delete the large `ALLOWED_GLOBAL_STATEMENTS` `file:line` map; every former entry becomes an explicit `platformQuery(reason)` call at the statement itself (e.g. `checkEmailExistsDB`, superadmin counters, scheduler sweeps, capability lookups), so the justification lives with the code and moves when the code moves.
- Keep `cross_tenant_isolation.test.js` as a negative control and add injection assertions: descriptor `text` contains `tenant_id = ?` and `values` contains the context tenant; `tenant()` throws with no context; a raw query on a protected table throws.
- Keep `rls.test.js`'s ban on view-based isolation; extend it to assert the new fail-closed rules.

**Phase 4 (optional, later) — Physical isolation.**
With descriptors carrying tenant identity, selectively route whale tenants to per-tenant schemas/pools (Option B) or, if the engine is ever replaced, adopt Postgres RLS (Option C). The app-layer boundary remains as defence in depth.

---

## 7. How this replaces predicate-by-convention + scanner gates

| Today | After this design |
|---|---|
| `pool.js:7-9` comment "MUST filter on tenant_id"; `query()` adds nothing (`57-67`) | Predicate injected by `tenant()` from `getTenantContext()`; omission throws before execution |
| `mysql.db.js:262-283` regex word check (`/\btenant_id\b/`), trivially fooled | Descriptor validation: checks presence, `scope`, and that the recorded tenant equals the bound context; no text guessing |
| Guard `off` by default in production (`225-231`, `320-325`) | Validation mandatory in every environment; boot refuses to disable it |
| Context bound at only 2 call sites; public flows blind (`P034-04`) | Context bound at capability resolution + fail-closed route guard; missing context on tenant route = 500 |
| Cross-tenant exceptions in a `file:line` allowlist (`_tenant_scan.js`) | Explicit `platformQuery(reason)` at each statement; auditable, co-located, moves with the code |
| Scanner tries to *prove* a predicate in SQL text | Scanner only forbids raw SQL on protected tables and un-justified platform queries — a much smaller, sound invariant |
| `cross_tenant_isolation.test.js` negative control for "forgot the predicate" | Negative control retained, plus positive assertions that injection happens and fails closed |

The result: the security property is no longer "every developer remembered on every one of ~526 files." It becomes "the query library refuses to run a tenant query without a context-derived predicate, and a small static gate refuses raw SQL on tenant tables." Compliance is the default path; misuse requires an explicit, named, reviewable escape hatch.

---

## 8. Testing strategy

- **Builder unit tests:** tagged-template parameterization; `sql.ident()` rejects bad identifiers; `tenant()` throws with null context; descriptor is immutable.
- **Wrapper validation tests:** tenant-scoped descriptor with matching context passes; mismatched/stashed descriptor throws; raw SQL on a protected table throws; `platformQuery(reason)` passes and logs; validation cannot be disabled.
- **Stub-seam tests:** descriptors survive `setPool()` / `RESTROPRO_DB_STUB` / `setConnectionFactory` so tests exercise the boundary rather than bypass it.
- **Regression tests:** reproduce P034-05 (update scoped, re-read unscoped) and assert it now fails; two-tenant fixture per converted table.
- **Static gate tests:** scanner fails on a raw string query against a protected table and on a `platformQuery()` with no reason; passes on compliant builder usage.
- **CI:** keep the existing `scan:tenant` job and the cross-tenant suite as blocking; add the builder/validation suites.

---

## 9. Risks and residual limitations

- **Raw SQL in transactions:** `withTransaction(fn)` gives `fn` a raw `conn`; a developer could call `conn.query("...")` directly. Mitigated by Phase 2/3 (protected-table raw SQL is a static-gate failure) and by documenting that transaction callbacks must use the builder with the passed connection.
- **Test stubs that answer on SQL text:** the current `cross_tenant_isolation.test.js` stub keys on `tenant_id = ?` in the text. The builder preserves that text, so the test remains valid; the descriptor must still be handed to the stub intact for `scope` checks.
- **Legitimate cross-tenant work:** scheduler sweeps, migrations, `discoverSchemaTables()`/purge, and superadmin reporting genuinely span tenants. Each must be converted to an explicit `platformQuery(reason)`; this is a deliberate review step, not an obstacle to hide.
- **Performance:** descriptors and descriptor validation add a small per-query cost; the wrapper already proxies `query`/`execute`, so the marginal cost is a few comparisons. No extra connections or round-trips.
- **Migration discipline:** `protected: true` must be flipped only after a table's call sites are fully converted, or the app will throw on legitimate legacy queries. Gate each flip behind the per-table cross-tenant test.

---

## 10. Open decisions for the implementing agent

1. **Builder API shape** — `tenant()` fragment vs. a dedicated `tenantSelect(table, ...)` helper: the fragment is more flexible for complex joins; a helper is harder to misuse. Recommend shipping both, with the helper built on the fragment.
2. **Where the protected-table registry lives** — reuse `_schema.js` `loadTenantTables()` at runtime (always current) vs. a generated static list (faster, can drift). Recommend runtime load with a startup cache.
3. **Fate of `DB_TENANT_GUARD`** — keep the env var as a strict/warn toggle for compatibility, or remove it entirely and make validation unconditional. Recommend keeping it but making the only safe values `strict`/`warn`, with `off` rejected in production.
4. **Timing of Phase 4** — per-tenant schemas (Option B) vs. engine change (Option C) is a product/ops decision outside this finding; this doc recommends deferring both until Phases 0–3 are stable.

---

## 11. References

- `backend/src/db/pool.js` — `query` (57-67), `queryOne` (74-77), `getConnection` (89-106), `withTransaction` (116-135), `lockRows` (143-146), helpers (153-188), test seams (25-49), rule comment (7-9).
- `backend/src/config/mysql.db.js` — pool config (69-130), lazy pool (139-145), tenant context (147-190), guard (192-247), `assertTenantScope` (249-283), connection wrapper (285-306), test seam (308-352). View/RLS limitation note (159-160).
- `backend/scripts/scan-tenant-scoping.js` and `backend/test/security/_tenant_scan.js` (current static gate, `ALLOWED_GLOBAL_STATEMENTS` at 35+).
- `backend/test/platform/cross_tenant_isolation.test.js` (negative control), `backend/test/platform/rls.test.js` (ALS propagation + view ban).
- Context call sites: `backend/src/middlewares/auth.middleware.js:170`, `backend/src/services/customer_account.service.js:1041`.
- Audit findings: `HUNDRED_PERSPECTIVES_AUDIT.md` P034-01 through P034-20 (esp. P034-04, P034-05, Diff 1/Diff 2 at ~6750-6812).
