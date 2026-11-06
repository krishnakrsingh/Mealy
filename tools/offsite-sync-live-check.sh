#!/bin/sh
# Live contract run of tools/offsite-sync.sh against an rclone STUB that
# emulates --include filtering: it logs the file names a real copy would
# transfer, so the run proves WHAT WOULD LEAVE THE MACHINE, not just argv.
# Must run with Git Bash (MSYS).

set -u
SCRIPT=/c/Users/krish/Downloads/Pos-System/tools/offsite-sync.sh
ROOT=/c/Users/krish/AppData/Local/Temp/opencode/offsite-live
rm -rf "$ROOT"
mkdir -p "$ROOT/bin" "$ROOT/dumps" "$ROOT/dumps2"

# --- stub rclone: emulate copy-with-include and delete, log actions -------
cat > "$ROOT/bin/rclone" <<EOF
#!/bin/sh
action=\$1; shift
saw_include=''
prev=''
for a in "\$@"; do
  [ "\$prev" = "--include" ] && saw_include="\$a"
  prev="\$a"
done
case "\$action" in
  copy)
    src=\$1
    for f in "\$src"/* "\$src"/.*; do
      [ -f "\$f" ] || continue
      case "\$(basename "\$f")" in
        \$saw_include) echo "COPY \$f" >> "$ROOT/rclone-log" ;;
      esac
    done
    echo "COPY src=\$src \$@" >> "$ROOT/rclone-argv-log" ;;
  delete) echo "DELETE \$@" >> "$ROOT/rclone-argv-log" ;;
esac
exit 0
EOF
chmod +x "$ROOT/bin/rclone"

# --- fixtures: one plaintext dump, plaintext + encrypted copy -------------
echo fake-plaintext > "$ROOT/dumps/restropro-20261106T000000Z.sql.gz"
gpg -c --batch --passphrase x \
  -o "$ROOT/dumps/restropro-20261106T000000Z.sql.gz.gpg" \
  "$ROOT/dumps/restropro-20261106T000000Z.sql.gz" 2>/dev/null \
  || echo fake-gpg > "$ROOT/dumps/restropro-20261106T000000Z.sql.gz.gpg"

sh_fail=0
note() { printf '%s\n' "$*"; }
expect() {
  if [ "$2" -eq 0 ]; then note "  ok: $1"; else note "  FAIL: $1"; sh_fail=1; fi
}

# --- case 1: configured run -----------------------------------------------
BACKUP_DIR="$ROOT/dumps" BACKUP_RCLONE_REMOTE=offsite:test \
  BACKUP_RETAIN_DAYS=14 BACKUP_SYNC_INTERVAL_SECONDS=1 \
  PATH="$ROOT/bin:$PATH" sh "$SCRIPT" > "$ROOT/case1.out" 2>&1 &
pid=$!
sleep 2.5
kill "$pid" 2>/dev/null
sleep 0.2
note "case 1: configured run"
grep -q "copy complete" "$ROOT/case1.out" && expect "a copy pass completed" 0 || expect "a copy pass completed" 1
grep -q "^COPY .*\.gpg$" "$ROOT/rclone-log" && expect "encrypted dump .gpg is transferred" 0 || expect "encrypted dump .gpg is transferred" 1
grep -q "^COPY .*sql\.gz$" "$ROOT/rclone-log" && expect "plaintext .sql.gz is NEVER transferred" 1 || expect "plaintext .sql.gz is NEVER transferred" 0
grep "^COPY" "$ROOT/rclone-log" | grep -v -q "\.gpg$" && expect "nothing but .gpg artefacts transferred" 1 || expect "nothing but .gpg artefacts transferred" 0
grep -F -q -- "--min-age 14d" "$ROOT/rclone-argv-log" && expect "remote prune bounded by BACKUP_RETAIN_DAYS=14d" 0 || expect "remote prune bounded by BACKUP_RETAIN_DAYS=14d" 1

# --- case 2: unconfigured --------------------------------------------------
: > "$ROOT/rclone-argv-log"
BACKUP_DIR="$ROOT/dumps2" BACKUP_RCLONE_REMOTE= \
  BACKUP_SYNC_INTERVAL_SECONDS=1 PATH="$ROOT/bin:$PATH" sh "$SCRIPT" > "$ROOT/case2.out" 2>&1 &
pid=$!
sleep 1.5
kill "$pid" 2>/dev/null
sleep 0.2
note "case 2: unconfigured"
grep -q "BACKUP_RCLONE_REMOTE is not set" "$ROOT/case2.out" && expect "prints the configuration guidance" 0 || expect "prints the configuration guidance" 1
[ ! -s "$ROOT/rclone-argv-log" ] && expect "zero rclone calls while unconfigured" 0 || expect "zero rclone calls while unconfigured" 1

# --- case 3: malformed remote ----------------------------------------------
: > "$ROOT/rclone-argv-log"
BACKUP_DIR="$ROOT/dumps2" BACKUP_RCLONE_REMOTE=offsite_no_colon \
  BACKUP_SYNC_INTERVAL_SECONDS=1 PATH="$ROOT/bin:$PATH" sh "$SCRIPT" > "$ROOT/case3.out" 2>&1 &
pid=$!
sleep 1.5
kill "$pid" 2>/dev/null
sleep 0.2
note "case 3: malformed remote"
grep -q "must be a remote:path" "$ROOT/case3.out" && expect "rejects a remote without a colon" 0 || expect "rejects a remote without a colon" 1
[ ! -s "$ROOT/rclone-argv-log" ] && expect "zero rclone calls with a malformed remote" 0 || expect "zero rclone calls with a malformed remote" 1

rm -rf "$ROOT"
if [ "$sh_fail" -eq 0 ]; then
  note "OFFSITE LIVE CONTRACT PASSED"
  exit 0
fi
note "OFFSITE LIVE CONTRACT FAILED"
exit 1
