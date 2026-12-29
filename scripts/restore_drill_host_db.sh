#!/usr/bin/env bash
# restore_drill_host_db.sh — prove a dump from backup_host_db.sh restores (NFR-035).
#
# Restores into a throwaway PostgreSQL container that has no network and keeps its data in
# memory, prints the row count of every table, and removes the container. No real database
# is read or written.
#
# For the image index, also check that every file it names is in the copy of the images:
#
#   sudo RESTORE_IMAGES_DIR=<...>/copies/images bash restore_drill_host_db.sh <index dump>
#
# Usage:    sudo bash restore_drill_host_db.sh <dump file>
# Settings: RESTORE_IMAGE  PostgreSQL image, not older than the pg_dump that wrote the file   (default postgres:16)
#           RESTORE_ROLE   role that owns the tables                     (default mri_platform)
#           RESTORE_MEMORY memory limit for the container                (default 1g)
#           RESTORE_IMAGES_DIR copy of the image files to check against  (default none)

set -euo pipefail
export LC_ALL=C

IMAGE="${RESTORE_IMAGE:-postgres:16}"
ROLE="${RESTORE_ROLE:-mri_platform}"
MEMORY="${RESTORE_MEMORY:-1g}"
IMAGES="${RESTORE_IMAGES_DIR:-}"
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
[[ -z "$IMAGES" || -d "$IMAGES" ]] || fail "there is no folder $IMAGES"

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
# The image index belongs to another role than the platform's; its owner does not matter for the check.
owners=()
if [[ -n "$IMAGES" ]]; then owners=(--no-owner --no-acl); fi
pg pg_restore --dbname=drill --exit-on-error "${owners[@]}" <"$DUMP" || fail "the dump did not restore (if pg_restore rejected the file version, set RESTORE_IMAGE to the PostgreSQL version of pg_dump)"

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

# ── Every image file the restored index names must be in the copy ───────────
if [[ -n "$IMAGES" ]]; then
  named="$(pg psql --dbname=drill --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 \
    --command='SELECT uuid FROM attachedfiles' </dev/null)" || fail "this dump is not an image index"
  total=0
  missing=0
  while IFS= read -r uuid; do
    [[ -n "$uuid" ]] || continue
    total=$((total + 1))
    file="$IMAGES/${uuid:0:2}/${uuid:2:2}/$uuid"
    [[ -f "$file" || -f "$file.gpg" ]] || missing=$((missing + 1))
  done <<<"$named"
  (( missing == 0 )) || fail "$missing of $total image files named by the index are not in $IMAGES"
  echo "images ok: all $total files named by the index are in the copy"
fi
