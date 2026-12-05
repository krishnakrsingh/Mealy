/**
 * Migration runner.
 *
 * Applies every `.sql` file in `backend/migrations/` in filename order, exactly once.
 * Applied migrations are recorded in the `schema_migrations` table.
 *
 * Usage:
 *   node src/db/migrate.js            # apply pending migrations
 *   node src/db/migrate.js --status   # show applied / pending
 *   node src/db/migrate.js --dry-run  # print pending without applying
 *
 * Concurrency, failure and version safety:
 *   - A session-bound MySQL named lock serialises runners; a second concurrent
 *     process skips instead of applying the same pending set.
 *   - Each file is tracked in `schema_migration_state` as running/done/failed.
 *     The runner refuses to start while any file is left running or failed, so
 *     a partial migration is never silently recorded as unapplied.
 *   - DML-only files are applied inside a transaction and rolled back on error.
 *   - DDL-bearing files are deliberately NOT transactional: MySQL implicitly
 *     commits DDL, so a transaction there would give false safety. A mid-file
 *     failure on such a file CAN leave a partially-applied schema; that state is
 *     recorded as `failed` and blocks further runs until an operator resolves
 *     it. Keep DDL files small and idempotent — never rely on rollback for DDL.
 *   - Every applied file carries a SHA-256 checksum of its contents in
 *     `schema_migrations.checksum`. The runner recomputes and compares it on
 *     every run, so an edit to an already-applied file blocks the run instead of
 *     silently continuing against a schema that no longer matches the file.
 *     Rows written before checksums existed are baselined on first run.
 *   - Every executed statement is recorded in `schema_migration_statements`;
 *     for DML-only files those records are part of the same transaction.
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

/*
 * `src/config/index.js` snapshots `process.env` at require time, so `.env` has
 * to be loaded before anything under `src/` is required. Without this,
 * `npm run migrate` only works when DATABASE_URL is already exported.
 */
try {
  require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
} catch (error) {
  /*
   * `logger` is required lazily here: every module under `src/` must be loaded
   * only after `.env` has been applied. Surface the failure instead of silently
   * swallowing it, otherwise a broken dotenv setup shows up later as a confusing
   * "DATABASE_URL is undefined" error. Do not rethrow — env vars may be supplied
   * directly by the environment (e.g. CI/production) with no `.env` file present.
   */
  try {
    require("../utils/logger").error("Failed to load .env via dotenv", { error: error.message });
  } catch (_) {
    // If even the logger cannot load, do not let the failure disappear silently.
    process.stderr.write(`[migrate] failed to load .env via dotenv: ${error.message}\n`);
  }
}

const logger = require("../utils/logger");

/**
 * The MySQL connection factory is required lazily so that this module can be
 * imported (for the order validator and the unit tests) without opening a
 * database pool.
 * @returns {Promise<import('mysql2/promise').PoolConnection>}
 */
async function getConnection() {
  const { getMySqlPromiseConnection } = require("../config/mysql.db");
  return getMySqlPromiseConnection();
}

const MIGRATIONS_DIR = path.join(__dirname, "..", "..", "migrations");

const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL UNIQUE,
  checksum CHAR(64) NULL DEFAULT NULL,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/* Per-file lifecycle state. `running`/`failed` are sentinel values that block
 * every subsequent run until an operator investigates (fail closed). */
const CREATE_STATE_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migration_state (
  id INT AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL UNIQUE,
  state ENUM('running','done','failed') NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/* Per-statement ledger. Each statement a migration executes is recorded here;
 * for DML-only files the rows are written inside the same transaction, so a
 * rolled-back file leaves no ledger entries behind. */
const CREATE_STATEMENTS_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migration_statements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(255) NOT NULL,
  statement_index INT NOT NULL,
  statement_hash CHAR(64) NOT NULL,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_migration_statement (filename, statement_index)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/* Advisory locks are global in MySQL (max 64 chars) and session-bound: GET_LOCK
 * and RELEASE_LOCK must run on the SAME connection held for the whole run. */
const MIGRATION_LOCK = "restropro_migrate";
const MIGRATION_SCHEMA_LOCK = "restropro_schema_migrations";

/* Statements that implicitly commit in MySQL — their file cannot be rolled back. */
const DDL_RE = /\b(ALTER|CREATE|DROP|RENAME|TRUNCATE)\b/i;

async function ensureMigrationTable() {
  const conn = await getConnection();
  try {
    await conn.query(CREATE_TABLE);
    await conn.query(CREATE_STATE_TABLE);
    await conn.query(CREATE_STATEMENTS_TABLE);
    /* The checksum column is required by the runner itself, so bootstrap it
     * additively here as well as in the ledger migration (idempotent guard).
     * CREATE TABLE IF NOT EXISTS above covers fresh DBs; this converges old ones. */
    const [rows] = await conn.query(
      `SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'schema_migrations'
         AND COLUMN_NAME = 'checksum'`
    );
    const exists = rows && rows[0] ? Number(rows[0].cnt) > 0 : false;
    if (!exists) {
      await conn.query(
        "ALTER TABLE `schema_migrations` ADD COLUMN `checksum` CHAR(64) NULL DEFAULT NULL AFTER `filename`"
      );
    }
  } finally {
    conn.release();
  }
}

async function listMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".sql"))
    .sort();
}

/**
 * Synchronous variant of `listMigrationFiles` — used by the order validator
 * and by the test suite, neither of which may touch the database.
 * @returns {string[]}
 */
function listMigrationFilesSync() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.toLowerCase().endsWith(".sql"))
    .sort();
}

/**
 * Validate that no migration file sorts before one that has already been
 * applied.
 *
 * Migrations are applied in filename order and recorded in `schema_migrations`.
 * When a new file is added that sorts *before* an already-applied migration,
 * the new migration would run after the ones it was supposed to precede — the
 * schema would end up in a state the author never intended, and the run is
 * usually not reversible.
 *
 * @param {string[]} applied filenames already recorded in `schema_migrations`
 * @param {string[]} [files] the migration files on disk (defaults to the
 *   migrations directory)
 * @returns {{ok: boolean, violations: Array<{file:string, reason:string}>, applied: string[], files: string[]}}
 */
function validateMigrationOrder(applied = [], files = null) {
  const all = files && files.length ? [...files].sort() : listMigrationFilesSync();
  const appliedSet = new Set(applied);

  // Index of the newest applied migration.
  let lastAppliedIndex = -1;
  all.forEach((file, index) => {
    if (appliedSet.has(file)) lastAppliedIndex = index;
  });

  const violations = [];
  for (let i = 0; i <= lastAppliedIndex; i += 1) {
    const file = all[i];
    if (appliedSet.has(file)) continue;
    violations.push({
      file,
      reason: `sorts before the already-applied migration "${all[lastAppliedIndex]}"`,
    });
  }

  return {
    ok: violations.length === 0,
    violations,
    applied: all.filter((f) => appliedSet.has(f)),
    files: all,
  };
}

/**
 * Applied migrations the current binary no longer knows about. A non-empty
 * result means the database is ahead of this build (e.g. a rollback deployed an
 * older binary) — a schema-version drift that must block migration/boot.
 * @param {string[]} files filenames on disk for this binary
 * @param {string[]} applied filenames recorded in `schema_migrations`
 * @returns {string[]}
 */
function detectSchemaDrift(files, applied) {
  const onDisk = new Set(files);
  return [...new Set(applied)].filter((f) => !onDisk.has(f)).sort();
}

async function appliedMigrations() {
  const conn = await getConnection();
  try {
    const [rows] = await conn.query("SELECT filename FROM schema_migrations ORDER BY filename");
    return rows.map((r) => r.filename);
  } finally {
    conn.release();
  }
}

/**
 * SHA-256 of a migration file's raw bytes. Passing the already-read buffer
 * avoids a second disk read in the apply path; `raw = null` reads it here.
 * @param {string} file
 * @param {Buffer|null} [raw]
 * @returns {string} 64-char hex digest
 */
function computeChecksum(file, raw = null) {
  const content = raw === null ? fs.readFileSync(path.join(MIGRATIONS_DIR, file)) : raw;
  return crypto.createHash("sha256").update(content).digest("hex");
}

/**
 * Recorded checksums, keyed by filename. A NULL/missing checksum denotes a row
 * written before checksums existed and is treated as "unverified", not "changed".
 * @param {object|null} [conn] optional connection (reused under the migration lock)
 */
async function appliedChecksums(conn = null) {
  const own = !conn;
  const c = conn || await getConnection();
  try {
    const [rows] = await c.query("SELECT filename, checksum FROM schema_migrations");
    return new Map(rows.map((r) => [r.filename, r.checksum || null]));
  } finally {
    if (own) c.release();
  }
}

/**
 * Compare every applied file's current content against its recorded checksum.
 * `mismatches` are hard failures; `unverified` are legacy rows to baseline.
 * @returns {{mismatches: string[], unverified: string[]}}
 */
function inspectChecksums(files, applied, checksums) {
  const appliedSet = new Set(applied);
  const mismatches = [];
  const unverified = [];
  for (const file of files) {
    if (!appliedSet.has(file)) continue;
    const stored = checksums.get(file);
    if (stored == null) unverified.push(file);
    else if (stored !== computeChecksum(file)) mismatches.push(file);
  }
  return { mismatches, unverified };
}

/**
 * Split a SQL file into individual statements.
 *
 * SQL files are authored by us, but they are not one-statement-per-line:
 * guarded DDL routinely packs `PREPARE ...; EXECUTE ...; DEALLOCATE ...`
 * onto a single line, and the MySQL driver runs with
 * `multipleStatements=false`. Splitting only on end-of-line semicolons
 * therefore sends several statements as one and the server rejects them.
 *
 * This scanner is quote- and comment-aware, so semicolons inside string
 * literals, identifiers, `--` comments, `#` comments and block comments do
 * not split. There are no stored procedures/triggers in the migration set,
 * so compound `BEGIN ... END` bodies do not need special treatment.
 *
 * @param {string} sql
 * @returns {string[]}
 */
function splitStatements(sql) {
  const statements = [];
  let current = "";
  let quote = null; // "'" | '"' | "`"
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        current += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (quote) {
      current += ch;
      // Backslash escapes apply to string literals, not to `identifiers`.
      if (ch === "\\" && quote !== "`") {
        if (next !== undefined) {
          current += next;
          i += 1;
        }
        continue;
      }
      if (ch === quote) {
        // A doubled quote is an escaped quote, not the end of the literal.
        if (next === quote) {
          current += next;
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }

    // `--` starts a comment only when followed by whitespace/end of input.
    if (ch === "-" && next === "-" && (sql[i + 2] === undefined || /\s/.test(sql[i + 2]))) {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "#") {
      inLineComment = true;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";") {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

const defaultLog = Object.assign((msg) => logger.info(msg), {
  error: (msg) => logger.error(msg),
});

/**
 * Execute one migration file's statements on a dedicated connection.
 * DML-only files run inside a transaction and roll back on error. DDL-bearing
 * files are intentionally NOT wrapped: MySQL implicitly commits DDL, so a
 * transaction there would only imply safety that does not exist (see header).
 */
async function applyFileStatements(file, statements, log) {
  const hasDdl = statements.some((s) => DDL_RE.test(s));
  log(`Applying ${file} (${statements.length} statements${hasDdl ? ", DDL/non-transactional" : ", transactional"})...`);
  const conn = await getConnection();
  let inTransaction = false;
  try {
    if (!hasDdl && typeof conn.beginTransaction === "function") {
      await conn.beginTransaction();
      inTransaction = true;
    }
    for (let i = 0; i < statements.length; i += 1) {
      const statement = statements[i];
      await conn.query(statement);
      /* Per-statement ledger. On the same connection so DML files commit or roll
       * back their ledger rows together with the statements they describe. */
      await conn.query(
        `INSERT INTO schema_migration_statements (filename, statement_index, statement_hash)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE statement_hash = VALUES(statement_hash)`,
        [file, i, crypto.createHash("sha256").update(statement).digest("hex")]
      );
    }
    if (inTransaction) await conn.commit();
  } catch (error) {
    if (inTransaction) {
      try {
        await conn.rollback();
      } catch (_) {
        // Preserve the original failure; a failed rollback is secondary.
      }
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function applyPending({ dryRun = false, log = defaultLog } = {}) {
  await ensureMigrationTable();
  const files = await listMigrationFiles();
  const applied = new Set(await appliedMigrations());
  const pending = files.filter((f) => !applied.has(f));

  // Refuse to run when a pending migration sorts before an applied one.
  const orderCheck = validateMigrationOrder([...applied], files);
  if (!orderCheck.ok) {
    const message =
      "Migration order violation — these files sort before an already-applied migration:\n" +
      orderCheck.violations.map((v) => `  - ${v.file} (${v.reason})`).join("\n");
    log.error?.(message);
    throw new Error("MIGRATION_ORDER_VIOLATION");
  }

  if (dryRun) {
    log("Pending migrations:");
    pending.forEach((f) => log(`  - ${f}`));
    if (!pending.length) log("  (none)");
    return { applied: [], pending };
  }

  /* Serialise runners. The lock is session-bound, so it is acquired and
   * released on the SAME dedicated connection held for the whole run — exactly
   * how jobs/scheduler.js coordinates its instances. */
  const lockConn = await getConnection();
  let lockAcquired = false;
  let schemaLockAcquired = false;
  try {
    // mysql2 resolves to [rows, fields]; take the row, not the rows array.
    // Destructuring the tuple directly made `acquired` always undefined,
    // so a fresh database never applied any migration.
    const [migrateLockRows] = await lockConn.query("SELECT GET_LOCK(?, ?) AS acquired", [
      MIGRATION_LOCK,
      0,
    ]);
    const migrateLock = migrateLockRows[0];
    if (!migrateLock || Number(migrateLock.acquired) !== 1) {
      log("Another migration process holds the lock; skipping this run.");
      return { applied: [], pending, skipped: true, reason: "locked-elsewhere" };
    }
    lockAcquired = true;

    const [schemaLockRows] = await lockConn.query("SELECT GET_LOCK(?, ?) AS acquired", [
      MIGRATION_SCHEMA_LOCK,
      30,
    ]);
    const schemaLock = schemaLockRows[0];
    if (!schemaLock || Number(schemaLock.acquired) !== 1) {
      throw new Error("Could not acquire schema migration lock");
    }
    schemaLockAcquired = true;

    /* Re-read under the lock: another process may have applied files between
       our first read and lock acquisition. */
    const appliedUnderLock = new Set(await appliedMigrations());
    const pendingUnderLock = files.filter((f) => !appliedUnderLock.has(f));
    const orderUnderLock = validateMigrationOrder([...appliedUnderLock], files);
    if (!orderUnderLock.ok) {
      log.error?.(
        "Migration order violation under lock: " +
          orderUnderLock.violations.map((v) => v.file).join(", ")
      );
      throw new Error("MIGRATION_ORDER_VIOLATION");
    }

    // Fail closed: never start on top of an interrupted or failed migration.
    const [unfinished] = await lockConn.query(
      "SELECT filename, state FROM schema_migration_state WHERE state IN ('running','failed') LIMIT 1"
    );
    if (unfinished && unfinished.length) {
      const row = unfinished[0];
      log.error?.(
        `Refusing to run: "${row.filename}" is '${row.state}' in schema_migration_state.`
      );
      throw new Error("MIGRATION_INCOMPLETE_STATE");
    }

    // Fail closed on schema-version drift (DB ahead of this binary).
    const drift = detectSchemaDrift(files, appliedUnderLock);
    if (drift.length) {
      log.error?.(
        `Refusing to run: database has migrations unknown to this binary: ${drift.join(", ")}`
      );
      throw new Error("SCHEMA_VERSION_DRIFT");
    }

    /* Content integrity: a file edited after it was applied is a schema drift
     * the runner must not silently run on top of. A NULL checksum means the row
     * predates checksums (or came from older tooling) — baseline it, once. */
    const checksums = await appliedChecksums(lockConn);
    const { mismatches, unverified } = inspectChecksums(files, appliedUnderLock, checksums);
    if (mismatches.length) {
      log.error?.(
        `Refusing to run: applied migration(s) changed on disk (checksum mismatch): ${mismatches.join(", ")}`
      );
      throw new Error("MIGRATION_CHECKSUM_MISMATCH");
    }
    for (const file of unverified) {
      await lockConn.query(
        "UPDATE schema_migrations SET checksum = ? WHERE filename = ? AND checksum IS NULL",
        [computeChecksum(file), file]
      );
    }

    const markState = (file, state) =>
      lockConn.query(
        `INSERT INTO schema_migration_state (filename, state) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE state = VALUES(state)`,
        [file, state]
      );

    const justApplied = [];
    for (const file of pendingUnderLock) {
      const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, file));
      const checksum = computeChecksum(file, raw);
      const statements = splitStatements(raw.toString("utf8"));

      await markState(file, "running");
      try {
        await applyFileStatements(file, statements, log);
        await lockConn.query("INSERT INTO schema_migrations (filename) VALUES (?)", [file]);
        await lockConn.query("UPDATE schema_migrations SET checksum = ? WHERE filename = ?", [
          checksum,
          file,
        ]);
        await markState(file, "done");
        justApplied.push(file);
      } catch (error) {
        await markState(file, "failed");
        log.error?.(`FAILED applying ${file}: ${error.message}`);
        throw error;
      }
    }
    return { applied: justApplied, pending: [] };
  } finally {
    try {
      if (schemaLockAcquired) {
        await lockConn.query("SELECT RELEASE_LOCK(?)", [MIGRATION_SCHEMA_LOCK]);
      }
      if (lockAcquired) {
        await lockConn.query("SELECT RELEASE_LOCK(?)", [MIGRATION_LOCK]);
      }
    } catch (error) {
      log.error?.(`Failed to release migration lock: ${error.message}`);
    } finally {
      lockConn.release();
    }
  }
}

async function status() {
  await ensureMigrationTable();
  const files = await listMigrationFiles();
  const applied = await appliedMigrations();
  const appliedSet = new Set(applied);

  /* Checksum drift is informational and additive: existing /ready consumers
     only look at `pending`. A NULL checksum is not a mismatch (legacy row). */
  let checksumDrift = [];
  try {
    const checksums = await appliedChecksums();
    checksumDrift = inspectChecksums(files, applied, checksums).mismatches;
  } catch (_) {
    // Column absent on a legacy DB that has not run the ledger migration yet.
  }

  return {
    applied: files.filter((f) => appliedSet.has(f)),
    pending: files.filter((f) => !appliedSet.has(f)),
    /* Non-empty means the DB has migrations this binary does not know about;
       callers (e.g. /ready) can fail on it rather than booting against a newer
       schema. Kept additive so existing consumers of applied/pending are safe. */
    drift: detectSchemaDrift(files, applied),
    checksumDrift,
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const wantStatus = args.includes("--status");
  const wantValidate = args.includes("--validate-order");
  const run = async () => {
    if (wantValidate) {
      const applied = await appliedMigrations();
      const result = validateMigrationOrder(applied);
      if (!result.ok) {
        logger.error("Migration order validation FAILED:");
        result.violations.forEach((v) => logger.error(`  - ${v.file}: ${v.reason}`));
        process.exit(1);
      }
      logger.info(`Migration order OK (${result.applied.length} applied, ${result.files.length} on disk).`);
      process.exit(0);
    }
    if (wantStatus) {
      const s = await status();
      logger.info("Applied:");
      s.applied.forEach((f) => logger.info(`  ✓ ${f}`));
      logger.info("Pending:");
      s.pending.forEach((f) => logger.info(`  · ${f}`));
      process.exit(0);
    }
    const result = await applyPending({ dryRun });
    logger.info(
      result.applied.length
        ? `Applied ${result.applied.length} migration(s).`
        : "No pending migrations."
    );
    process.exit(0);
  };
  run().catch((error) => {
    logger.error("Migration failed:", { message: error.message });
    process.exit(1);
  });
}

module.exports = {
  applyPending,
  status,
  listMigrationFiles,
  listMigrationFilesSync,
  splitStatements,
  validateMigrationOrder,
  detectSchemaDrift,
  computeChecksum,
  inspectChecksums,
  MIGRATIONS_DIR,
};
