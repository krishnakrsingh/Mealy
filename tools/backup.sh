#!/bin/sh
# ============================================================================
# Nightly logical backup for the RestroPro MySQL instance.
#
# Runs *inside* a mysql:8.4 container (the client tools match the server):
#   docker compose --profile ops up -d backup
#
# The dump is the only honest thing you can restore from a bare volume. It is
# written atomically (.partial then rename), gzip compressed, kept for
# BACKUP_RETAIN_DAYS days, and optionally GPG-encrypted when
# BACKUP_GPG_RECIPIENT is set. Point ./backups at synced, encrypted offsite
# storage — this script does not upload anywhere by itself.
#
# Environment:
#   MYSQL_HOST / MYSQL_PORT     where the server is (default db:3306)
#   MYSQL_USER                  login used for the dump (default root)
#   MYSQL_PASSWORD              password (required)
#   MYSQL_DATABASE              database to back up (required)
#   BACKUP_DIR                  where dumps land (default /backups)
#   BACKUP_RETAIN_DAYS          days to keep them (default 14)
#   BACKUP_INTERVAL_SECONDS     sleep between dumps (default 86400)
#   BACKUP_GPG_RECIPIENT        GPG key id/recipient; enables encryption
# ============================================================================
set -e

: "${MYSQL_HOST:=db}"
: "${MYSQL_PORT:=3306}"
: "${MYSQL_USER:=root}"
: "${MYSQL_DATABASE:?MYSQL_DATABASE is required}"
: "${MYSQL_PASSWORD:?MYSQL_PASSWORD is required}"
: "${BACKUP_DIR:=/backups}"
: "${BACKUP_RETAIN_DAYS:=14}"
: "${BACKUP_INTERVAL_SECONDS:=86400}"
: "${BACKUP_GPG_RECIPIENT:=}"

mkdir -p "$BACKUP_DIR"

while :; do
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  out="${BACKUP_DIR}/${MYSQL_DATABASE}-${stamp}.sql.gz"
  tmp="${out}.partial"

  echo "[backup] dumping ${MYSQL_DATABASE} -> ${out}"

  mysqldump \
    --host="$MYSQL_HOST" \
    --port="$MYSQL_PORT" \
    --user="$MYSQL_USER" \
    --password="$MYSQL_PASSWORD" \
    --single-transaction \
    --quick \
    --routines \
    --triggers \
    --events \
    --default-character-set=utf8mb4 \
    "$MYSQL_DATABASE" | gzip > "$tmp"

  if ! gzip -t "$tmp"; then
    echo "[backup] ERROR: the dump failed gzip integrity check; discarding" >&2
    rm -f "$tmp"
    sleep "${BACKUP_INTERVAL_SECONDS}"
    continue
  fi

  mv "$tmp" "$out"

  if [ -n "$BACKUP_GPG_RECIPIENT" ]; then
    # Fail loudly (exit 1) instead of silently leaving plaintext dumps on
    # disk. The compose `backup` service builds tools/backup.Dockerfile
    # (mysql:8.4 + gnupg), so gpg is present there; this guard only fires
    # if someone overrides the image with a gpg-less one.
    if ! command -v gpg >/dev/null 2>&1; then
      echo "[backup] BACKUP_GPG_RECIPIENT is set but GPG is not installed in the image; failing loudly" >&2
      rm -f "$out"
      exit 1
    fi
    gpg --batch --yes --encrypt --recipient "$BACKUP_GPG_RECIPIENT" --output "${out}.gpg" "$out"
    rm -f "$out"
    out="${out}.gpg"
  fi

  # prune old dumps; the find pattern never touches the *.partial files
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name '*.sql.gz' -o -name '*.gpg' \) \
    -mtime "+${BACKUP_RETAIN_DAYS}" -delete

  echo "[backup] complete: ${out} (size $(du -h "$out" | cut -f1))"

  sleep "${BACKUP_INTERVAL_SECONDS}"
done
