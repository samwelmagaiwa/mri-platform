#!/usr/bin/env bash
# backup.sh — Daily backup of PostgreSQL and Orthanc storage
# NFR-034: Daily automated backups kept for at least 30 days, encrypted at rest.
#
# Usage: bash scripts/backup.sh
# Schedule: add to cron, e.g. 0 2 * * * /path/to/scripts/backup.sh

set -euo pipefail

# Load BACKUP_DIR / BACKUP_RETENTION_DAYS / BACKUP_GPG_KEY_ID / POSTGRES_* from the
# project .env so cron (which has an empty environment) uses the same settings.
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$REPO_ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$REPO_ROOT/.env"
  set +a
fi

BACKUP_DIR="${BACKUP_DIR:-/var/backups/mri-platform}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_PATH="$BACKUP_DIR/$TIMESTAMP"

mkdir -p "$BACKUP_PATH"

echo "[$(date -u)] Starting backup to $BACKUP_PATH"

# ── PostgreSQL: application database + Orthanc index ──────────────────────────
# Both are needed for a restore: without the Orthanc index the image files on disk
# are invisible to Orthanc (docs/runbook.md §7).
dump_database() {
  local db="$1" out="$2"
  echo "  Backing up PostgreSQL database $db..."
  docker exec mri_postgres pg_dump     -U "${POSTGRES_USER:-mri_app}"     -d "$db"     --no-password     -F custom     -f "/tmp/$out"
  docker cp "mri_postgres:/tmp/$out" "$BACKUP_PATH/$out"
  docker exec mri_postgres rm "/tmp/$out"

  # Encrypt the dump (requires GPG key configured)
  if command -v gpg &>/dev/null && [[ -n "${BACKUP_GPG_KEY_ID:-}" ]]; then
    gpg --recipient "$BACKUP_GPG_KEY_ID" --encrypt "$BACKUP_PATH/$out"
    rm "$BACKUP_PATH/$out"
    echo "  Encrypted: $out.gpg"
  else
    echo "  WARNING: $out not encrypted (no GPG key configured)"
  fi
}

dump_database "${POSTGRES_DB:-mri_platform}" postgres.dump
dump_database "${ORTHANC_DB_NAME:-orthanc}" orthanc_index.dump

# ── Orthanc DICOM storage ──────────────────────────────────────────────────────
echo "  Backing up Orthanc storage..."
docker run --rm \
  --volumes-from mri_orthanc \
  -v "$BACKUP_PATH:/backup" \
  alpine \
  tar czf /backup/orthanc_storage.tar.gz /var/lib/orthanc/db

echo "  Orthanc backup: orthanc_storage.tar.gz"

# ── Prune old backups ──────────────────────────────────────────────────────────
echo "  Pruning backups older than $RETENTION_DAYS days..."
find "$BACKUP_DIR" -maxdepth 1 -type d -mtime "+$RETENTION_DAYS" -exec rm -rf {} +

echo "[$(date -u)] Backup complete: $BACKUP_PATH"
