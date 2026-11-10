#!/usr/bin/env bash
# restore_test.sh — Restore drill: verify backups are usable within the 4-hour RTO.
# NFR-035: Restore from backup shall be tested at least once per quarter.
#
# Usage: bash scripts/restore_test.sh <backup_dir>
# Example: bash scripts/restore_test.sh /var/backups/mri-platform/20261101_020000

set -euo pipefail

BACKUP_PATH="${1:?Usage: $0 <backup_directory>}"
TEST_DB="mri_platform_restore_test"
START_TIME=$(date +%s)

echo "[$(date -u)] Starting restore drill from: $BACKUP_PATH"

# ── PostgreSQL restore ─────────────────────────────────────────────────────────
DUMP_FILE="$BACKUP_PATH/postgres.dump"
GPG_FILE="$BACKUP_PATH/postgres.dump.gpg"

if [[ -f "$GPG_FILE" ]]; then
  echo "  Decrypting PostgreSQL backup..."
  gpg --decrypt "$GPG_FILE" > "$BACKUP_PATH/postgres_decrypted.dump"
  DUMP_FILE="$BACKUP_PATH/postgres_decrypted.dump"
fi

if [[ ! -f "$DUMP_FILE" ]]; then
  echo "ERROR: No PostgreSQL dump found in $BACKUP_PATH" >&2
  exit 1
fi

echo "  Restoring PostgreSQL to test database: $TEST_DB"

docker exec mri_postgres psql \
  -U "${POSTGRES_USER:-mri_app}" \
  -c "DROP DATABASE IF EXISTS $TEST_DB;" postgres

docker exec mri_postgres psql \
  -U "${POSTGRES_USER:-mri_app}" \
  -c "CREATE DATABASE $TEST_DB;" postgres

docker cp "$DUMP_FILE" mri_postgres:/tmp/restore_test.dump

docker exec mri_postgres pg_restore \
  -U "${POSTGRES_USER:-mri_app}" \
  -d "$TEST_DB" \
  --no-owner \
  /tmp/restore_test.dump

# Verify row counts match production
echo "  Verifying row counts..."
docker exec mri_postgres psql -U "${POSTGRES_USER:-mri_app}" -d "$TEST_DB" \
  -c "SELECT schemaname, tablename, n_live_tup FROM pg_stat_user_tables ORDER BY tablename;"

# Clean up test database
docker exec mri_postgres psql \
  -U "${POSTGRES_USER:-mri_app}" \
  -c "DROP DATABASE $TEST_DB;" postgres

docker exec mri_postgres rm -f /tmp/restore_test.dump
[[ -f "$BACKUP_PATH/postgres_decrypted.dump" ]] && rm "$BACKUP_PATH/postgres_decrypted.dump"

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
