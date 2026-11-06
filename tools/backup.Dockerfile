# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# RestroPro backup runner. Based on mysql:8.4 so mysqldump matches the
# server, plus gnupg — the stock mysql image ships no gpg, and
# tools/backup.sh fails loudly when BACKUP_GPG_RECIPIENT is set without
# gpg (see the `command -v gpg` guard in backup.sh).
# ---------------------------------------------------------------------------
FROM mysql:8.4

RUN apt-get update \
    && apt-get install -y --no-install-recommends gnupg \
    && rm -rf /var/lib/apt/lists/*
