#!/bin/sh
# ============================================================================
# Offsite sync for the encrypted dumps produced by tools/backup.sh.
#
# Runs *inside* an rclone/rclone container (alpine; sh + rclone):
#   docker compose --profile ops up -d offsite-sync
#
# Invariant: plaintext never leaves the machine. The copy includes ONLY
# '*.gpg' artefacts, so even a misconfigured remote cannot leak a dump —
# if BACKUP_GPG_RECIPIENT is not set on the backup sidecar there is nothing
# to sync and this warns instead.
#
# Credentials are NOT stored in a file by default: rclone reads its config
# from RCLONE_CONFIG_* environment variables, passed in via
# ./backup-offsite.env (git-ignored). Remote retention mirrors the local
# one (BACKUP_RETAIN_DAYS) so the offsite copy cannot outgrow its target.
#
# Environment:
#   BACKUP_DIR                  local dumps to upload (default /backups)
#   BACKUP_RCLONE_REMOTE        destination, e.g. offsite:restropro-backups
#                               (required; "offsite" is the env-config remote)
#   BACKUP_RETAIN_DAYS          prune remote artefacts older than this (14)
#   BACKUP_SYNC_INTERVAL_SECONDS   sleep between sync passes (default 3600)
# ============================================================================
set -eu

: "${BACKUP_DIR:=/backups}"
: "${BACKUP_RCLONE_REMOTE:=}"
: "${BACKUP_RETAIN_DAYS:=14}"
: "${BACKUP_SYNC_INTERVAL_SECONDS:=3600}"

if [ -z "$BACKUP_RCLONE_REMOTE" ]; then
  echo "[offsite] BACKUP_RCLONE_REMOTE is not set."
  echo "[offsite] Configure ./backup-offsite.env (RCLONE_CONFIG_* variables), then:"
  echo "[offsite]   docker compose --profile ops up -d offsite-sync"
  # stay idle instead of crash-looping; the compose service stays visible
  while :; do sleep "$BACKUP_SYNC_INTERVAL_SECONDS"; done
fi

case "$BACKUP_RCLONE_REMOTE" in
  *:*) ;;
  *)
    echo "[offsite] ERROR: BACKUP_RCLONE_REMOTE must be a remote:path (got: ${BACKUP_RCLONE_REMOTE})" >&2
    # stay idle instead of crash-looping
    while :; do sleep "$BACKUP_SYNC_INTERVAL_SECONDS"; done
    ;;
esac

echo "[offsite] syncing ${BACKUP_DIR}/*.gpg -> ${BACKUP_RCLONE_REMOTE} every ${BACKUP_SYNC_INTERVAL_SECONDS}s"

while :; do
  if ! ls "$BACKUP_DIR"/*.gpg >/dev/null 2>&1; then
    echo "[offsite] WARN: no encrypted dumps in ${BACKUP_DIR} yet; set BACKUP_GPG_RECIPIENT on the backup sidecar so dumps are encrypted before sync" >&2
  fi

  if rclone copy "$BACKUP_DIR" "$BACKUP_RCLONE_REMOTE" --include '*.gpg' --transfers 2; then
    echo "[offsite] copy complete at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  else
    echo "[offsite] ERROR: rclone copy failed; credentials/network will be retried next tick" >&2
  fi

  # remote retention mirrors the local one; failures never break the loop
  if ! rclone delete "$BACKUP_RCLONE_REMOTE" --include '*.gpg' --min-age "${BACKUP_RETAIN_DAYS}d"; then
    echo "[offsite] ERROR: remote prune failed; will retry next tick" >&2
  fi

  sleep "$BACKUP_SYNC_INTERVAL_SECONDS"
done
