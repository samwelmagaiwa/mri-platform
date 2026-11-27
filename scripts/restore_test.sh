#!/usr/bin/env bash
# restore_test.sh — Restore drill: verify backups are usable within the 4-hour RTO.
# NFR-035: Restore from backup shall be tested at least once per quarter.
#
# Usage: bash scripts/restore_test.sh <backup_dir>
# Example: bash scripts/restore_test.sh /var/backups/mri-platform/20261101_020000

set -euo pipefail

# Same settings as backup.sh (POSTGRES_USER etc.), also when run from cron.
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$REPO_ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$REPO_ROOT/.env"
  set +a
fi

BACKUP_PATH="${1:?Usage: $0 <backup_directory>}"
START_TIME=$(date +%s)

echo "[$(date -u)] Starting restore drill from: $BACKUP_PATH"

# ── PostgreSQL restore (application database + Orthanc index) ────────────────
# restore_dump <dump name> <test database> <verification SQL>
restore_dump() {
  local name="$1" test_db="$2" verify_sql="$3"
  local dump_file="$BACKUP_PATH/$name"
  local gpg_file="$BACKUP_PATH/$name.gpg"
  local decrypted="$BACKUP_PATH/${name%.dump}_decrypted.dump"

  if [[ -f "$gpg_file" ]]; then
    echo "  Decrypting $name..."
    gpg --decrypt "$gpg_file" > "$decrypted"
    dump_file="$decrypted"
  fi
  if [[ ! -f "$dump_file" ]]; then
    echo "ERROR: $name not found in $BACKUP_PATH" >&2
    exit 1
  fi

  echo "  Restoring $name to test database: $test_db"
  docker exec mri_postgres psql -U "${POSTGRES_USER:-mri_app}"     -c "DROP DATABASE IF EXISTS $test_db;" postgres
  docker exec mri_postgres psql -U "${POSTGRES_USER:-mri_app}"     -c "CREATE DATABASE $test_db;" postgres
  docker cp "$dump_file" mri_postgres:/tmp/restore_test.dump
  docker exec mri_postgres pg_restore     -U "${POSTGRES_USER:-mri_app}"     -d "$test_db"     --no-owner     /tmp/restore_test.dump

  echo "  Verifying $test_db..."
  docker exec mri_postgres psql -U "${POSTGRES_USER:-mri_app}" -d "$test_db" -c "$verify_sql"

  docker exec mri_postgres psql -U "${POSTGRES_USER:-mri_app}"     -c "DROP DATABASE $test_db;" postgres
  docker exec mri_postgres rm -f /tmp/restore_test.dump
  [[ -f "$decrypted" ]] && rm "$decrypted"
  return 0
}

restore_dump postgres.dump mri_platform_restore_test   "ANALYZE; SELECT relname AS table_name, n_live_tup AS rows FROM pg_stat_user_tables WHERE n_live_tup > 0 ORDER BY relname;"

# Orthanc index: resource counts per level (0 patient, 1 study, 2 series, 3 instance)
# should match the live Orthanc's /statistics at backup time.
if [[ -f "$BACKUP_PATH/orthanc_index.dump" || -f "$BACKUP_PATH/orthanc_index.dump.gpg" ]]; then
  restore_dump orthanc_index.dump orthanc_restore_test     "SELECT resourcetype, count(*) FROM resources GROUP BY resourcetype ORDER BY resourcetype;"
else
  echo "  WARNING: no orthanc_index.dump in this backup (taken before the PostgreSQL index)."
fi

# ── Elapsed time check (RTO = 4 hours) ────────────────────────────────────────
END_TIME=$(date +%s)
ELAPSED=$(( END_TIME - START_TIME ))
RTO_SECONDS=$(( 4 * 3600 ))

echo ""
echo "[$(date -u)] Restore drill complete."
echo "  Elapsed: ${ELAPSED}s / RTO: ${RTO_SECONDS}s (4 hours)"

if (( ELAPSED > RTO_SECONDS )); then
  echo "  WARNING: Restore exceeded 4-hour RTO target!"
  exit 1
else
  echo "  OK: Within RTO target."
fi
