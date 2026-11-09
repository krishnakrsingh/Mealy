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
 * Each migration file must be idempotent-ish: it is applied inside a transaction
 * where MySQL allows it. DDL in MySQL implicitly commits, so migrations that mix
 * DDL and DML should not rely on rollback.
 */

const fs = require("fs");
const path = require("path");

/*
 * `src/config/index.js` snapshots `process.env` at require time, so `.env` has
 * to be loaded before anything under `src/` is required. Without this,
 * `npm run migrate` only works when DATABASE_URL is already exported.
 */
try {
  require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
} catch (_) {}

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
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

async function ensureMigrationTable() {
  const conn = await getConnection();
  try {
    await conn.query(CREATE_TABLE);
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

  const justApplied = [];
  for (const file of pending) {
    const fullPath = path.join(MIGRATIONS_DIR, file);
    const sql = fs.readFileSync(fullPath, "utf8");
    const statements = splitStatements(sql);
    const conn = await getConnection();
    try {
      log(`Applying ${file} (${statements.length} statements)...`);
      for (const statement of statements) {
        await conn.query(statement);
      }
      await conn.query("INSERT INTO schema_migrations (filename) VALUES (?)", [file]);
      justApplied.push(file);
    } catch (error) {
      log.error?.(`FAILED applying ${file}: ${error.message}`);
      throw error;
    } finally {
      conn.release();
    }
  }
  return { applied: justApplied, pending: [] };
}

async function status() {
  await ensureMigrationTable();
  const files = await listMigrationFiles();
  const applied = new Set(await appliedMigrations());
  return {
    applied: files.filter((f) => applied.has(f)),
    pending: files.filter((f) => !applied.has(f)),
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
  MIGRATIONS_DIR,
};
