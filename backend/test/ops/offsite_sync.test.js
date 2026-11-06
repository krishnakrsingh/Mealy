/**
 * OPS-07 (partial) / offsite backup — the sync sidecar must never leak
 * plaintext dumps.
 *
 * Backup files contain the entire business: customer PII and all revenue
 * history. The offsite sync (tools/offsite-sync.sh, compose service
 * `offsite-sync`) is therefore pinned by contract:
 *
 *   1. it uploads ONLY '*.gpg' artefacts — a misconfigured remote cannot
 *      upload a plaintext *.sql.gz dump even by accident,
 *   2. remote retention is bounded, mirroring the local BACKUP_RETAIN_DAYS,
 *   3. unconfigured → the service stays idle (no rclone calls, no loops),
 *   4. the compose wiring mounts the script read-only and passes the env in,
 *   5. the credentials file is git-ignored (never committed).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const BACKEND_ROOT = path.resolve(__dirname, "..", "..");
const REPO_ROOT = path.resolve(BACKEND_ROOT, "..");

const script = () => fs.readFileSync(path.join(REPO_ROOT, "tools", "offsite-sync.sh"), "utf8");
const compose = () => fs.readFileSync(path.join(REPO_ROOT, "docker-compose.yml"), "utf8");
const gitignore = () => fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");

test("the sync uploads only encrypted artefacts", () => {
  const src = script();
  const copy = src.match(/rclone copy [^\n]+/);
  assert.ok(copy, "the script must run rclone copy");
  assert.match(copy[0], /--include '\*\.gpg'/, "copy must filter to *.gpg");
  assert.doesNotMatch(copy[0], /sql\.gz/, "no plaintext dump pattern may be synced");
});

test("remote retention mirrors the local BACKUP_RETAIN_DAYS", () => {
  const src = script();
  assert.match(src, /rclone delete [^\n]+--min-age "\$\{BACKUP_RETAIN_DAYS\}d"/);
  assert.doesNotMatch(src, /rclone delete [^\n]+--min-age "\d+d"/, "retention must not be hard-coded");
});

test("unconfigured service stays idle and never calls rclone", () => {
  const src = script();
  /* the first rclone usage appears only after the both guards */
  const guardIndex = src.indexOf("must be a remote:path");
  const unconfiguredGuard = src.indexOf("BACKUP_RCLONE_REMOTE is not set");
  const firstRclone = src.indexOf("rclone copy");
  assert.ok(unconfiguredGuard >= 0, "there is an explicit unconfigured guard");
  assert.ok(guardIndex > unconfiguredGuard);
  assert.ok(firstRclone > guardIndex, "no rclone path runs before both guards");
});

test("compose wires offsite-sync under the ops profile with read-only mounts", () => {
  const src = compose();
  const block = src.match(/  offsite-sync:[\s\S]*?(?=\n  [a-z]|\n[a-z])/);
  assert.ok(block, "the offsite-sync service is defined");
  assert.match(block[0], /profiles: \["ops"\]/, "offsite-sync is opt-in like the backup sidecar");
  assert.match(block[0], /BACKUP_RCLONE_REMOTE: \$\{BACKUP_RCLONE_REMOTE:-\}/, "the remote env is passed through");
  assert.match(block[0], /\.\/backups:\/backups:ro/, "the dump directory is mounted read-only");
  assert.match(block[0], /\.\/tools\/offsite-sync\.sh:\/offsite-sync\.sh:ro/, "the script is mounted read-only");
});

test("the credentials file is git-ignored and ships as an example", () => {
  assert.match(gitignore(), /^backup-offsite\.env$/m, "backup-offsite.env must be git-ignored");
  assert.ok(fs.existsSync(path.join(REPO_ROOT, "backup-offsite.env.example")), "operator example exists");
  assert.ok(!fs.existsSync(path.join(REPO_ROOT, "backup-offsite.env")), "no real credentials are committed");
});
