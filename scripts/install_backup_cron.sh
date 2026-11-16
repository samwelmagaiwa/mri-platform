#!/usr/bin/env bash
# install_backup_cron.sh — schedule scripts/backup.sh daily on the Linux host (NFR-034).
#
# Idempotent: re-running replaces the existing entry instead of adding a duplicate.
# Usage:  bash scripts/install_backup_cron.sh            # daily at 02:00
#         BACKUP_CRON="30 1 * * *" bash scripts/install_backup_cron.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCHEDULE="${BACKUP_CRON:-0 2 * * *}"
LOG_FILE="${BACKUP_LOG:-/var/log/mri-platform-backup.log}"
MARKER="# mri-platform-backup"
ENTRY="$SCHEDULE /usr/bin/env bash $REPO_ROOT/scripts/backup.sh >> $LOG_FILE 2>&1 $MARKER"

if ! command -v crontab >/dev/null 2>&1; then
  echo "ERROR: crontab not found. On Windows hosts use Task Scheduler instead (see docs/runbook.md)." >&2
  exit 1
fi

if ! touch "$LOG_FILE" 2>/dev/null; then
  echo "ERROR: cannot write $LOG_FILE — run as a user that can, or set BACKUP_LOG." >&2
  exit 1
fi

{ crontab -l 2>/dev/null | grep -v -F "$MARKER" || true; echo "$ENTRY"; } | crontab -

echo "Backup scheduled: $SCHEDULE"
echo "Log file:         $LOG_FILE"
crontab -l | grep -F "$MARKER"
