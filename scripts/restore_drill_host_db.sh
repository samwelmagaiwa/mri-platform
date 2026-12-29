#!/usr/bin/env bash
# restore_drill_host_db.sh — prove a dump from backup_host_db.sh restores (NFR-035).
#
# Restores into a throwaway PostgreSQL container that has no network and keeps its data in
# memory, prints the row count of every table, and removes the container. No real database
# is read or written.
#
# Usage:    sudo bash restore_drill_host_db.sh <dump file>
# Settings: RESTORE_IMAGE  PostgreSQL image, not older than the server   (default postgres:16)
#           RESTORE_ROLE   role that owns the tables                     (default mri_platform)
#           RESTORE_MEMORY memory limit for the container                (default 1g)

set -euo pipefail
export LC_ALL=C

IMAGE="${RESTORE_IMAGE:-postgres:16}"
ROLE="${RESTORE_ROLE:-mri_platform}"
MEMORY="${RESTORE_MEMORY:-1g}"
DUMP="${1:-}"
CONTAINER="mri-restore-drill-$$"

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

[[ -n "$DUMP" ]] || fail "usage: $0 <dump file>"
[[ "$DUMP" != *.gpg ]] || fail "decrypt the dump first, on the machine that holds the private key"
[[ -f "$DUMP" && -r "$DUMP" && -s "$DUMP" ]] || fail "cannot read a dump at $DUMP"
[[ "$ROLE" =~ ^[A-Za-z0-9_]+$ ]] || fail "RESTORE_ROLE may only contain letters, digits and _"

cleanup() {
  docker rm -f -v "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

started=$SECONDS
docker run -d --name "$CONTAINER" --network none --memory "$MEMORY" \
  --tmpfs /pgdata -e PGDATA=/pgdata/db -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$IMAGE" >/dev/null || fail "cannot start a $IMAGE container"

# TCP only answers once initialisation is over; the temporary setup server is socket-only.
ready=""
for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" pg_isready -q -h 127.0.0.1 -U postgres; then ready=yes; break; fi
  sleep 1
done
[[ -n "$ready" ]] || fail "PostgreSQL in the container did not start"

pg() {
  local program="$1"
  shift
  docker exec -i "$CONTAINER" "$program" -h 127.0.0.1 -U postgres "$@"
}

if [[ "$ROLE" != postgres ]]; then pg createuser "$ROLE" </dev/null; fi
pg createdb drill </dev/null
pg pg_restore --dbname=drill --exit-on-error <"$DUMP" || fail "the dump did not restore"

counts="$(pg psql --dbname=drill --no-psqlrc --quiet --tuples-only --no-align \
  --field-separator=' ' --set=ON_ERROR_STOP=1 <<'SQL'
SELECT format('SELECT %L, count(*) FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables
WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
ORDER BY schemaname, tablename
\gexec
SQL
)" || fail "cannot count the restored rows"

[[ -n "$counts" ]] || fail "the restored database has no tables"
echo "$counts"
awk '{ rows += $2 } END { printf "restore ok: %d tables, %d rows", NR, rows }' <<<"$counts"
echo " in $((SECONDS - started))s"
